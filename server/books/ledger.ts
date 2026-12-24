import { audit, changed, fail, fileUpload, json, now, storedFile, today, uuid, validDate } from '../app/common.ts';
import type { Env } from '../app/worker.ts';
import { archiveRow, insert, isPaymentEntry, readReason, rowById, unchanged, update, type Entry } from './rows.ts';

const linked = (db: Env['DB'], table: 'payments' | 'assets', entryId: string) =>
  db
    .prepare(`SELECT id FROM ${table} WHERE entry_id=?` + (table === 'assets' ? ' AND archived=0' : ''))
    .bind(entryId)
    .first();
const upload = (form: FormData, env: Env) => fileUpload(form.get('file') as File | null, env);
/** Speichert die Zeilen; klappt das nicht, verschwindet auch der gerade abgelegte Beleg wieder. */
async function withFile<T>(env: Env, file: { key: string } | null, save: () => Promise<T>) {
  try {
    return await save();
  } catch (e) {
    if (file) await env.BUCKET.delete(file.key);
    throw e;
  }
}

async function saveEntry(request: Request, env: Env) {
  const db = env.DB,
    form = await request.formData();
  const text = (name: string, fallback = '') => String(form.get(name) || fallback);
  const id = text('id', uuid()),
    date = text('date'),
    description = text('description').trim(),
    type = text('type') as Entry['type'];
  const amount = Math.round(Number(form.get('amount')) * 100),
    category = text('category'),
    note = text('note'),
    reason = text('reason').trim();
  const classification = text('classification', 'operating') as Entry['classification'];
  const turnover = form.has('turnover') ? Number(form.get('turnover')) : Number(type === 'income' && classification === 'operating');
  const valid =
    validDate(date) &&
    date <= today() &&
    description &&
    description.length <= 150 &&
    ['income', 'expense'].includes(type) &&
    Number.isSafeInteger(amount) &&
    amount > 0 &&
    amount <= 999999900 &&
    category &&
    category.length <= 80 &&
    note.length <= 1000 &&
    ['operating', 'asset', 'private'].includes(classification) &&
    [0, 1].includes(turnover);
  if (!valid) fail('Bitte Datum, Betrag, Beschreibung und Zuordnung prüfen.');

  let old: Entry | null = null;
  if (form.get('id')) {
    old = await rowById<Entry>(db, 'entries', id);
    if (!old || old.archived) fail('Buchung nicht gefunden.', 404);
    if (isPaymentEntry(id)) fail('Rechnungszahlungen bitte unter Rechnungen korrigieren.', 409);
    const moved = date !== old.date || amount !== old.amount || classification !== old.classification;
    if ((moved || type !== old.type || turnover !== old.turnover) && (await linked(db, 'payments', id)))
      fail('Diese Einnahme ist einer Rechnung zugeordnet. Betrag, Datum und Zuordnung bleiben erhalten.', 409);
    if (!reason) fail('Bitte einen Grund für die Korrektur angeben.');
    if (form.has('version') && Number(form.get('version')) !== old.version)
      fail('Die Buchung wurde inzwischen geändert. Bitte neu laden.', 409);
    if (moved && (await linked(db, 'assets', id)))
      fail('Diese Anschaffung bitte im Anlagenverzeichnis korrigieren. Belege und Notizen kannst du hier ergänzen.');
  }
  const file = await upload(form, env);
  const row: Entry = {
    id,
    date,
    description,
    type,
    amount,
    category,
    note,
    file_key: file?.key || old?.file_key || null,
    file_name: file?.name || old?.file_name || null,
    created: old?.created || now(),
    version: (old?.version || 0) + 1,
    archived: 0,
    classification,
    turnover,
  };
  await withFile(env, file, async () => {
    if (!old) return void (await db.batch([insert(db, 'entries', row), audit(db, 'entry', id, 'create', null, row)]));
    const { id: _, created, archived, ...values } = row;
    const result = await db.batch([
      audit(db, 'entry', id, 'correct', old, row, reason, unchanged('entries'), [id, old.version]),
      update(db, 'entries', row, Object.keys(values) as (keyof Entry)[], old.version),
    ]);
    if (!changed(result[1])) fail('Die Buchung wurde gleichzeitig geändert. Bitte neu laden.', 409);
  });
  return json(row);
}

async function voidEntry(request: Request, db: Env['DB'], id: string) {
  const old = await rowById<Entry>(db, 'entries', id);
  if (!old) fail('Buchung nicht gefunden.', 404);
  if (old.archived) return json({ ok: true });
  if (isPaymentEntry(id) || (await linked(db, 'payments', id))) fail('Rechnungszahlungen bitte unter Rechnungen korrigieren.', 409);
  const reason = await readReason(request, 'Bitte einen Stornogrund angeben.');
  if (await linked(db, 'assets', id)) fail('Diese Buchung gehört zu einer Anlage. Bitte zuerst die Anlage archivieren.', 409);
  if (!(await archiveRow(db, 'entries', 'entry', 'void', old, reason))) fail('Buchung inzwischen geändert. Bitte neu laden.', 409);
  return json({ ok: true });
}

async function saveDocument(request: Request, env: Env) {
  const form = await request.formData(),
    file = await upload(form, env);
  if (!file) fail('Bitte einen Beleg auswählen.');
  const kind = String(form.get('kind') || 'Beleg');
  if (!['Beleg', 'E-Rechnung', 'Kontoauszug', 'Vertrag'].includes(kind)) fail('Bitte eine gültige Belegart wählen.');
  const row = { id: uuid(), name: file.name, kind, file_key: file.key, content_type: file.contentType, created: now() };
  await withFile(env, file, () => env.DB.batch([insert(env.DB, 'documents', row), audit(env.DB, 'document', row.id, 'upload', null, row)]));
  return json(row);
}

const field = (side: string, name: string) => `NULLIF(json_extract(${side}_json,'$.${name}'),'')`;
const subject = [...['description', 'name', 'number', 'invoiceNumber'].map(name => field('after', name)), field('before', 'number')];
const auditList = `SELECT id,entity,entity_id,action,reason,created,before_json IS NOT NULL AS has_before,after_json IS NOT NULL AS has_after,
  COALESCE(${subject}) AS subject FROM audit_events ORDER BY created DESC, id DESC LIMIT ?`;

/** Buchungen, Belege und Änderungsprotokoll. */
export async function ledgerRoute(request: Request, env: Env) {
  const url = new URL(request.url),
    pathname = decodeURIComponent(url.pathname),
    db = env.DB;
  const [, , area, id = '', side] = pathname.split('/'),
    last = pathname.split('/').pop()!,
    route = request.method + ' ' + area;
  const list = async (sql: string, ...values: unknown[]) =>
    json(
      (
        await db
          .prepare(sql)
          .bind(...values)
          .all()
      ).results,
    );

  if (pathname === '/api/' + area) {
    if (route === 'GET entries') return list('SELECT * FROM entries WHERE archived = 0 ORDER BY date DESC, created DESC');
    if (route === 'POST entries') return saveEntry(request, env);
    if (route === 'GET documents') return list('SELECT * FROM documents ORDER BY created DESC');
    if (route === 'POST documents') return saveDocument(request, env);
    // Protokoll: Liste ohne Vorher/Nachher (die Stände sind teils groß), mit ?limit= nur die neuesten.
    // Die vollständigen Stände eines Eintrags kommen beim Aufklappen über /api/audit/<id>.
    if (route === 'GET audit') {
      const limit = Number(url.searchParams.get('limit') ?? -1);
      if (!Number.isInteger(limit) || limit < -1 || limit === 0) fail('Ungültige Anzahl.');
      return list(auditList, limit);
    }
    return null;
  }
  if (route === 'DELETE entries') return voidEntry(request, db, last);
  if (route === 'GET file') {
    const row = await rowById<Entry>(db, 'entries', last);
    if (!row?.file_key) fail('Beleg nicht gefunden.', 404);
    return row.file_key.startsWith('invoice:') ? null : storedFile(env, row.file_key, row.file_name!);
  }
  if (route === 'GET documents') {
    const row = await rowById(db, 'documents', last);
    if (!row) fail('Beleg nicht gefunden.', 404);
    return storedFile(env, row.file_key, row.name, row.content_type);
  }
  if (route === 'GET audit' && id && side === undefined) {
    const row = await rowById(db, 'audit_events', id);
    if (!row) fail('Protokolleintrag nicht gefunden.', 404);
    return json(row);
  }
  if (route === 'GET audit-file') {
    if (side !== 'before' && side !== 'after') fail('Ungültiger Belegstand.');
    const state = (await rowById(db, 'audit_events', id))?.[side + '_json'];
    if (!state) fail('Belegstand nicht gefunden.', 404);
    const row = JSON.parse(state);
    if (!row.file_key || row.file_key.startsWith('invoice:')) fail('Originalbeleg nicht gefunden.', 404);
    return storedFile(env, row.file_key, row.file_name || row.name, row.content_type);
  }
  return null;
}
