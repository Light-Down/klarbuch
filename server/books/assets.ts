import { audit, fail, json, now, today, uuid, validDate } from '../app/common.ts';
import type { Env } from '../app/worker.ts';
import { archiveRow, insert, isPaymentEntry, readReason, unchanged, update, type Asset, type Entry } from './rows.ts';

/** Abschreibung im Jahr in Cent, monatsgenau ab Anschaffung und nur für den geschäftlichen Anteil. */
export function depreciation(asset: Asset, year: number) {
  const bought = Number(asset.date.slice(0, 4));
  if (asset.archived || asset.method === 'pending' || year < bought) return 0;
  const base = Math.round((asset.cost * asset.business_percent) / 100);
  if (asset.method === 'immediate') return year === bought ? base : 0;
  const months = asset.years * 12,
    start = bought * 12 + Number(asset.date.slice(5, 7)) - 1;
  // Bis Jahresende aufgelaufen minus Vorjahr: So ergibt die Summe aller Jahre trotz Rundung genau die Kosten.
  const until = (month: number) => Math.round((base * Math.min(months, Math.max(0, month - start))) / months);
  return until((year + 1) * 12) - until(year * 12);
}

const activeRow = <T>(db: Env['DB'], table: string, id: string) =>
  db.prepare(`SELECT * FROM ${table} WHERE id=? AND archived=0`).bind(id).first<T>();
const whole = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

async function saveAsset(request: Request, db: Env['DB']) {
  const d = await request.json(),
    id: string = d.id || uuid(),
    old = d.id ? await activeRow<Asset>(db, 'assets', id) : null;
  if (d.id && !old) fail('Anlage nicht gefunden.', 404);
  const note = d.note || '',
    name = typeof d.name === 'string' ? d.name.trim() : '';
  const valid =
    name &&
    d.name.length <= 150 &&
    validDate(d.date) &&
    d.date <= today() &&
    whole(d.cost, 1, 999999900) &&
    whole(d.business_percent, 1, 100) &&
    whole(d.years, 1, 30) &&
    ['linear', 'immediate', 'pending'].includes(d.method) &&
    typeof note === 'string' &&
    note.length <= 1000;
  if (!valid) fail('Bitte Anschaffungsdatum, Kosten, Nutzungsanteil und Nutzungsdauer prüfen.');
  if (old && (typeof d.reason !== 'string' || !d.reason.trim())) fail('Bitte einen Korrekturgrund angeben.');
  if (old && d.version !== old.version) fail('Anlage inzwischen geändert. Bitte neu laden.', 409);

  // Zu jeder Anlage gehört genau eine Ausgabe: eine gewählte vorhandene oder eine neu angelegte.
  const entryId: string = old?.entry_id || d.entry_id || uuid(),
    linked = await activeRow<Entry>(db, 'entries', entryId);
  if (d.entry_id && !linked) fail('Die gewählte Anschaffungsbuchung fehlt.');
  if (linked && (linked.type !== 'expense' || isPaymentEntry(linked.id)))
    fail('Bitte eine normale Ausgabenbuchung als Anschaffung wählen.');
  if (!old && linked && (linked.amount !== d.cost || linked.date !== d.date))
    fail('Datum und Kosten müssen zur gewählten Anschaffungsbuchung passen.');
  if (await db.prepare('SELECT id FROM assets WHERE entry_id=? AND archived=0 AND id<>?').bind(entryId, id).first())
    fail('Diese Ausgabe ist schon einer Anlage zugeordnet.');

  const row: Asset = {
    id,
    name,
    date: d.date,
    cost: d.cost,
    business_percent: d.business_percent,
    years: d.years,
    method: d.method,
    entry_id: entryId,
    note,
    version: (old?.version || 0) + 1,
    archived: 0,
    created: old?.created || now(),
  };
  const fresh = {
    id: entryId,
    type: 'expense' as const,
    category: 'Ausrüstung',
    note: 'Anschaffung aus dem Anlagenverzeichnis',
    file_key: null,
    file_name: null,
    created: now(),
    archived: 0,
    turnover: 0,
  };
  const entry: Entry = {
    ...(linked || fresh),
    date: d.date,
    description: 'Anschaffung · ' + name,
    amount: d.cost,
    classification: 'asset',
    version: (linked?.version || 0) + 1,
  };
  // Der Wächter prüft als Erstes in derselben Transaktion, dass sich seit dem Lesen nichts geändert hat; sonst bricht alles ab.
  const guard = uuid(),
    guards = ['NOT EXISTS (SELECT 1 FROM assets WHERE entry_id=? AND archived=0 AND id<>?)'],
    values: unknown[] = [entryId, id];
  for (const [table, before] of [
    ['assets', old],
    ['entries', linked],
  ] as const)
    if (before) {
      guards.push(unchanged(table));
      values.push(before.id, before.version);
    }
  await db.batch([
    db.prepare(`INSERT INTO operation_guards (id,ok) SELECT ?,CASE WHEN ${guards.join(' AND ')} THEN 1 ELSE 0 END`).bind(guard, ...values),
    old
      ? update(db, 'assets', row, ['name', 'date', 'cost', 'business_percent', 'years', 'method', 'note', 'version'], old.version)
      : insert(db, 'assets', row),
    audit(db, 'asset', id, old ? 'correct' : 'create', old, row, old ? d.reason : ''),
    linked
      ? update(db, 'entries', entry, ['date', 'description', 'amount', 'classification', 'version'], linked.version)
      : insert(db, 'entries', entry),
    linked
      ? audit(db, 'entry', entryId, 'asset_assignment', linked, entry, d.reason || 'Zuordnung einer Anschaffung')
      : audit(db, 'entry', entryId, 'create', null, entry),
    db.prepare('DELETE FROM operation_guards WHERE id=?').bind(guard),
  ]);
  return json(row);
}

export async function assetsRoute(request: Request, env: Env) {
  const pathname = decodeURIComponent(new URL(request.url).pathname),
    db = env.DB;
  if (pathname === '/api/assets' && request.method === 'GET')
    return json((await db.prepare('SELECT * FROM assets WHERE archived=0 ORDER BY date DESC').all()).results);
  if (pathname === '/api/assets' && request.method === 'POST') return saveAsset(request, db);
  if (!pathname.startsWith('/api/assets/') || request.method !== 'DELETE') return null;
  const old = await activeRow<Asset>(db, 'assets', pathname.split('/').pop()!);
  if (!old) fail('Anlage nicht gefunden.', 404);
  const reason = await readReason(request, 'Bitte einen Archivierungsgrund angeben.');
  if (!(await archiveRow(db, 'assets', 'asset', 'archive', old, reason))) fail('Anlage inzwischen verändert. Bitte neu laden.', 409);
  return json({ ok: true });
}
