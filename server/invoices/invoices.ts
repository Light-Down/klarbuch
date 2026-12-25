// Rechnungen in der Datenbank: Entwürfe, Ausstellen, Zahlungen, Storno und Ersatz.
import { audit, changed, errorInfo, fail, json, now, today, uuid, validDate } from '../app/common.ts';
import type { Db, Row } from '../store/storage.ts';
import { taxSummary } from '../tax/controls.ts';
import { credited, dataOf, type InvoiceData } from './format.ts';
import { invoiceHtml, validateInvoice } from './html.ts';
import { insertSql } from './persist.ts';
import { maxParts, moveTo, planParts } from './plan.ts';

const getInvoice = (db: Db, id: string | undefined) => db.prepare('SELECT * FROM invoices WHERE id=?').bind(id).first();
const insert = (db: Db, table: string, row: Row, condition = '', values: unknown[] = []) =>
  db.prepare(insertSql(table, row, condition)).bind(...Object.values(row), ...values);
/** Gültige Schlussrechnungen, die Anzahlungen verrechnen. Der Platzhalter nimmt eine Rechnung davon aus. */
const FINALS = "SELECT i.id FROM invoices i, json_each(i.data,'$.advanceIds') a"
  + " WHERE i.id<>? AND i.number IS NOT NULL AND i.kind='final' AND i.status<>'cancelled' AND a.value";
const usedInFinal = (db: Db, advanceId: string, except = '') => db.prepare(FINALS + '=?').bind(except, advanceId).first();

export async function paymentRows(db: Db, id: string): Promise<Row[]> {
  const actual = await db.prepare("SELECT * FROM payments WHERE invoice_id=? AND kind IN ('receipt','refund') ORDER BY created").bind(id).all();
  const legacy = await db.prepare('SELECT * FROM entries WHERE id=? AND archived=0').bind('invpay:' + id).first();
  if (!legacy) return actual.results;
  const { date, amount, id: entry_id, created } = legacy;
  return [{ id: 'legacy:' + id, invoice_id: id, date, amount, kind: 'receipt', entry_id, created, legacy: true }, ...actual.results];
}
/** Rechnung samt Zahlungen, bezahltem und offenem Betrag. Ein Storno zeigt die Zahlungen des Originals. */
export async function decorateInvoice(db: Db, stored: Row | null) {
  const row = stored ?? fail('Rechnung nicht gefunden.', 404);
  const payments = await paymentRows(db, row.parent_id && row.kind === 'cancellation' ? row.parent_id : row.id);
  const direct = payments.reduce((sum, p) => sum + (p.kind === 'refund' ? -p.amount : p.amount), 0), paid = direct + credited(dataOf(row));
  return { ...row, payments, paid_amount: paid, direct_paid: direct, remaining: Math.max(0, row.total - paid) } as Row & { payments: Row[] };
}
const decorated = async (db: Db, id: string) => json(await decorateInvoice(db, await getInvoice(db, id)));

/** Trägt die gewählten Anzahlungen mit Nummer und Betrag ein und gibt ihre Summe zurück. */
async function addAdvances(db: Db, data: InvoiceData, kind: string, id: string) {
  data.advanceIds = kind === 'final' ? [...new Set(data.advanceIds || [])] : [];
  data.advances = [];
  if (data.advanceIds.length > 30) fail('Maximal 30 Anzahlungsrechnungen wählen.');
  for (const advanceId of data.advanceIds) {
    const row = await getInvoice(db, advanceId);
    if (!row || row.kind !== 'advance' || !row.number || row.status === 'cancelled') fail('Eine gewählte Anzahlungsrechnung ist nicht gültig.');
    const advance = dataOf(row);
    if ((await decorateInvoice(db, row)).direct_paid !== row.total) fail('Nur vollständig bezahlte Anzahlungsrechnungen können verrechnet werden.');
    if (advance.customer.trim() !== data.customer.trim() || advance.customerAddress.trim() !== data.customerAddress.trim())
      fail('Anzahlungsrechnung und Schlussrechnung müssen denselben Empfänger und dieselbe Anschrift haben.');
    if (await usedInFinal(db, advanceId, id)) fail('Diese Anzahlung wurde schon in einer anderen Schlussrechnung verrechnet.');
    data.advances.push({ id: advanceId, number: row.number, total: row.total, date: advance.date });
  }
  return credited(data);
}
function checked(data: InvoiceData, final = false) {
  try { return validateInvoice(data, final); }
  catch (e) { return fail(errorInfo(e).message!); }
}
/** Nächste freie Nummer. Die Zahl kommt aus dem gemeinsamen Zähler, davor steht die Geräte-Kennung (F = Fuji, M = Mac). */
async function nextNumber(db: Db, prefix: string, date: string) {
  const node = String(process.env.KLARBUCH_NODE || '').toUpperCase(), tag = /^[A-Z]$/.test(node) ? node : '';
  for (;;) {
    const next = await db.prepare('INSERT INTO invoice_sequence DEFAULT VALUES RETURNING seq').first();
    const number = prefix + '-' + date.slice(0, 4) + '-' + tag + String(next!.seq).padStart(4, '0');
    if (!await db.prepare('SELECT id FROM invoices WHERE number=?').bind(number).first()) return number;
  }
}

async function senderRoute(request: Request, db: Db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key='sender'").first(), old = row && JSON.parse(row.value);
  if (request.method === 'GET') return json(old ?? {});
  const data: Row = await request.json();
  for (const key of ['sender', 'address', 'taxId', 'iban', 'email'])
    if (typeof (data[key] || '') !== 'string' || (data[key] || '').length > 500) fail('Bitte Absenderdaten prüfen.');
  await db.batch([
    db.prepare("INSERT INTO settings (key,value) VALUES ('sender',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(data)),
    audit(db, 'settings', 'sender', 'update', old, data),
  ]);
  return json({ ok: true });
}

async function saveDraft(request: Request, db: Db) {
  const { id: givenId, data, kind = 'standard', version }: { id?: string; data: InvoiceData; kind?: string; version?: number } = await request.json();
  if (data?.historical) fail('Historische Nachträge bitte über den eigenen Nachtragungsablauf erfassen.');
  if (!['standard', 'advance', 'final'].includes(kind)) fail('Bitte eine gültige Rechnungsart wählen.');
  const total = checked(data);
  if (![data.date, data.serviceDate, data.dueDate].every(validDate)) fail('Bitte Daten zwischen 2020 und dem Folgejahr wählen.');
  const id = givenId || uuid(), old = givenId ? await getInvoice(db, givenId) : null;
  if (givenId && !old) fail('Rechnung nicht gefunden.', 404);
  if (old && dataOf(old).draftDeletedAt) fail('Dieser Entwurf liegt im Papierkorb. Bitte zuerst wiederherstellen.', 409);
  if (old?.number) fail('Ausgestellte Rechnungen können nicht überschrieben werden. Bitte Storno / Korrektur verwenden.', 409);
  if (old && version !== undefined && version !== old.version) fail('Der Entwurf wurde inzwischen verändert. Bitte neu laden.', 409);
  if (await addAdvances(db, data, kind, id) > total) fail('Die verrechneten Anzahlungen übersteigen den Rechnungsbetrag.');
  const row = {
    id, data: JSON.stringify(data), total, status: 'draft', created: old?.created || now(), kind, version: (old?.version || 0) + 1,
    parent_id: old?.parent_id || null, number: null, paid_date: null,
  };
  if (!old) await db.batch([insert(db, 'invoices', row), audit(db, 'invoice', id, 'create_draft', null, row)]);
  else {
    const same = 'id=? AND version=? AND number IS NULL', values = [id, old.version];
    const result = await db.batch([
      audit(db, 'invoice', id, 'edit_draft', old, row, '', `EXISTS (SELECT 1 FROM invoices WHERE ${same})`, values),
      db.prepare('UPDATE invoices SET data=?,total=?,kind=?,version=version+1 WHERE ' + same).bind(row.data, total, kind, ...values),
    ]);
    if (!changed(result[1])) fail('Entwurf inzwischen verändert. Bitte neu laden.', 409);
  }
  return decorated(db, id);
}

/** Legt alle Teilrechnungen eines Zahlungsplans auf einmal als Entwürfe an: ganz oder gar nicht. */
async function savePlan(request: Request, db: Db) {
  const { id: planId, data, count }: { id: string; data: InvoiceData; count: number } = await request.json();
  if (typeof planId !== 'string' || !/^[-a-zA-Z0-9]{10,80}$/.test(planId)) fail('Bitte das Formular neu öffnen.');
  if (!Number.isInteger(count) || count < 2 || count > maxParts) fail(`Bitte 2 bis ${maxParts} Teilrechnungen wählen.`);
  if (data?.historical) fail('Historische Nachträge bitte über den eigenen Nachtragungsablauf erfassen.');
  if (checked(data) < count) fail('Der Betrag ist zu klein für so viele Teilrechnungen.');
  if (await db.prepare("SELECT id FROM invoices WHERE json_extract(data,'$.plan.id')=?").bind(planId).first())
    fail('Dieser Zahlungsplan ist schon gespeichert. Du findest die Teilrechnungen unter „Geplant“.', 409);
  const { advanceBasis, sourceAdvanceId, ...order } = data, created = now();
  const rows = planParts(order, count, planId).map(part => {
    const content = { ...part, advanceIds: [], advances: [] } as InvoiceData, total = checked(content);
    if (![content.date, content.serviceDate, content.dueDate].every(validDate)) fail('Alle Teilrechnungen müssen bis Ende des Folgejahres fällig sein.');
    return { id: uuid(), data: JSON.stringify(content), total, status: 'draft', created, kind: 'standard', version: 1, parent_id: null, number: null, paid_date: null };
  });
  await db.batch(rows.flatMap(row => [insert(db, 'invoices', row), audit(db, 'invoice', row.id, 'create_draft', null, row)]));
  return json(await Promise.all(rows.map(row => decorateInvoice(db, row))));
}

async function issue(db: Db, row: Row, data: InvoiceData) {
  if (data.date > today()) fail('Eine Rechnung mit künftigem Datum kann noch nicht ausgestellt werden.');
  if (row.number) return json(await decorateInvoice(db, row));
  // Eine liegen gebliebene Teilrechnung bekommt das heutige Datum, damit der Kunde die volle Frist hat.
  if (data.plan && data.date < today()) data = moveTo(data, today());
  const tax = await taxSummary(db, Number(data.date.slice(0, 4)));
  if (['ineligible', 'exceeded'].includes(tax.status))
    fail('Die erfassten Kleinunternehmergrenzen sind überschritten. Bitte steuerlich klären. '
      + 'Rechnungen mit regulärer Umsatzsteuer werden hier noch nicht unterstützt.');
  checked(data, true);
  const advances = await addAdvances(db, data, row.kind, row.id);
  if (advances > row.total) fail('Anzahlungen übersteigen den Rechnungsbetrag.');
  data.payCode = true;
  const number = await nextNumber(db, 'RE', data.date), ids = JSON.stringify(data.advanceIds);
  // Beim Schreiben gilt noch: Der Entwurf ist unverändert, jede Anzahlung bezahlt und nirgends sonst verrechnet.
  const condition = `EXISTS (SELECT 1 FROM invoices WHERE id=? AND version=? AND number IS NULL)
    AND NOT EXISTS (${FINALS} IN (SELECT value FROM json_each(?)))
    AND NOT EXISTS (SELECT 1 FROM invoices a, json_each(?) refs
      WHERE a.id=refs.value AND (a.status<>'paid' OR a.kind<>'advance' OR a.number IS NULL))`;
  const values = [row.id, row.version, row.id, ids, ids];
  const after: Row = { ...row, data: JSON.stringify(data), number, status: row.total === advances ? 'paid' : 'open', version: row.version + 1 };
  const result = await db.batch([
    audit(db, 'invoice', row.id, 'issue', row, after, '', condition, values),
    db.prepare('UPDATE invoices SET number=?,status=?,data=?,version=version+1 WHERE ' + condition + ' AND id=?')
      .bind(number, after.status, after.data, ...values, row.id),
  ]);
  if (!changed(result[1])) fail('Entwurf oder Anzahlung inzwischen verändert. Bitte neu laden.', 409);
  return decorated(db, row.id);
}

async function pay(request: Request, db: Db, row: Row, data: InvoiceData, refund: boolean) {
  if (!row.number || row.kind === 'cancellation') fail('Bitte eine ausgestellte Rechnung wählen.');
  const body: Row = await request.json(), invoice = await decorateInvoice(db, row), kind = refund ? 'refund' : 'receipt', { date, idempotencyKey: pid } = body;
  if (!validDate(date) || date > today()) fail('Bitte das tatsächliche Zahlungsdatum bis heute angeben.');
  const amount = body.amount === undefined ? (refund ? invoice.direct_paid : invoice.remaining) : body.amount;
  if (!Number.isSafeInteger(amount) || amount <= 0) fail('Bitte einen positiven Zahlungsbetrag angeben.');
  if (typeof pid !== 'string' || !/^[a-zA-Z0-9-]{10,80}$/.test(pid)) fail('Bitte das Zahlungsformular neu öffnen.');
  const existing = await db.prepare('SELECT * FROM payments WHERE id=?').bind(pid).first();
  if (existing) {
    if (existing.invoice_id !== row.id || existing.date !== date || existing.amount !== amount || existing.kind !== kind)
      fail('Zahlungskennung bereits anders verwendet.', 409);
    return json(invoice);
  }
  if (!refund && row.status === 'cancelled') fail('Für stornierte Rechnungen keine neue Zahlung erfassen.');
  if (!refund && amount > invoice.remaining) fail('Die Zahlung übersteigt den offenen Restbetrag.');
  if (refund && row.kind === 'advance' && await usedInFinal(db, row.id))
    fail('Anzahlung bereits verrechnet. Bitte zuerst die Schlussrechnung stornieren.');
  if (refund && amount > invoice.direct_paid) fail('Die Rückzahlung übersteigt die erhaltenen Zahlungen.');
  const created = now(), entryId = 'payment:' + pid, paid = invoice.paid_amount + (refund ? -amount : amount);
  const payment = { id: pid, invoice_id: row.id, date, amount, kind, entry_id: entryId, created };
  const entry = {
    id: entryId, date, description: (refund ? 'Rückzahlung ' : 'Zahlung ') + row.number + ' · ' + data.customer,
    type: refund ? 'expense' : 'income', amount, category: refund ? 'Rückzahlungen' : 'Dienstleistungen',
    note: (row.kind === 'advance' ? 'Anzahlung aus ' : 'Rechnungszahlung ') + row.number, file_key: 'invoice:' + row.id,
    file_name: row.number + '.html', created, classification: 'operating', turnover: 1, version: 1, archived: 0,
  };
  const status = row.status === 'cancelled' ? 'cancelled' : paid >= row.total ? 'paid' : paid > 0 ? 'partial' : 'open';
  const condition = 'EXISTS (SELECT 1 FROM invoices WHERE id=? AND version=?)', values = [row.id, row.version];
  const log = (entity: string, id: string, action: string, before: Row | null, after: Row) =>
    audit(db, entity, id, action, before, after, '', condition, values);
  const result = await db.batch([
    insert(db, 'payments', payment, condition, values),
    insert(db, 'entries', entry, condition, values),
    log('payment', pid, kind, null, payment),
    log('entry', entryId, 'create', null, entry),
    log('invoice', row.id, refund ? 'refund' : 'payment', row, { ...row, status, paid_date: date, version: row.version + 1 }),
    db.prepare('UPDATE invoices SET status=?,paid_date=?,version=version+1 WHERE id=? AND version=?').bind(status, date, ...values),
  ]);
  if (!changed(result.at(-1))) fail('Die Rechnung wurde gleichzeitig geändert. Bitte neu laden.', 409);
  return decorated(db, row.id);
}

async function cancel(request: Request, db: Db, row: Row, data: InvoiceData) {
  if (!row.number || row.kind === 'cancellation') fail('Nur ausgestellte Rechnungen können storniert werden.');
  if (row.status === 'cancelled') {
    const cancellation = await db.prepare("SELECT * FROM invoices WHERE parent_id=? AND kind='cancellation'").bind(row.id).first();
    return json({ original: await decorateInvoice(db, row), cancellation });
  }
  const { reason, date }: Row = await request.json();
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500 || !validDate(date) || date > today() || date < data.date)
    fail('Bitte Stornogrund und gültiges Stornodatum ab Rechnungsdatum bis heute angeben.');
  if (await usedInFinal(db, row.id)) fail('Diese Anzahlung gehört zu einer Schlussrechnung. Bitte zuerst die Schlussrechnung stornieren.');
  const id = uuid(), number = await nextNumber(db, 'ST', date);
  const copy = { ...data, date, dueDate: date, originalNumber: row.number, correctionReason: reason.trim(), advances: [], advanceIds: [] };
  const cancellation = {
    id, number, data: JSON.stringify(copy), total: -row.total, status: 'issued', paid_date: null, created: now(), kind: 'cancellation',
    parent_id: row.id, version: 1,
  };
  const same = "id=? AND version=? AND status<>'cancelled'", condition = `EXISTS (SELECT 1 FROM invoices WHERE ${same})`, values = [row.id, row.version];
  const result = await db.batch([
    insert(db, 'invoices', cancellation, condition, values),
    audit(db, 'invoice', id, 'cancel_document', null, cancellation, reason, condition, values),
    audit(db, 'invoice', row.id, 'cancel', row, { ...row, status: 'cancelled', version: row.version + 1 }, reason, condition, values),
    db.prepare("UPDATE invoices SET status='cancelled',version=version+1 WHERE " + same).bind(...values),
  ]);
  if (!changed(result.at(-1))) fail('Rechnung inzwischen verändert. Bitte neu laden.', 409);
  return json({ original: await decorateInvoice(db, await getInvoice(db, row.id)), cancellation });
}

async function replacement(db: Db, row: Row, old: InvoiceData) {
  if (row.status !== 'cancelled' || row.kind === 'cancellation') fail('Bitte zuerst die ursprüngliche Rechnung stornieren.');
  const existing = await db.prepare("SELECT * FROM invoices WHERE parent_id=? AND kind<>'cancellation' ORDER BY created DESC").bind(row.id).first();
  if (existing) return json(await decorateInvoice(db, existing));
  const id = uuid(), { total } = row, data = {
    ...old, date: today(), dueDate: today(), originalNumber: row.number,
    correctionReason: 'Ersatzrechnung für die stornierte Rechnung', advances: [], advanceIds: [],
  };
  await db.batch([
    insert(db, 'invoices', { id, data: JSON.stringify(data), total, status: 'draft', created: now(), kind: row.kind, parent_id: row.id, version: 1 }),
    audit(db, 'invoice', id, 'replacement_draft', null, { id, data, total, parent_id: row.id }),
  ]);
  return decorated(db, id);
}

export async function invoicesRoute(request: Request, { DB: db }: { DB: Db }): Promise<Response | null> {
  const path = decodeURIComponent(new URL(request.url).pathname), [, area, name, id, action] = path.split('/');
  const get = request.method === 'GET', post = request.method === 'POST';
  if (path === '/api/sender' && (get || post)) return senderRoute(request, db);
  if (path === '/api/invoices' && post) return saveDraft(request, db);
  if (path === '/api/invoices/plan' && post) return savePlan(request, db);
  if (path === '/api/invoices' && get) {
    const all = await db.prepare('SELECT * FROM invoices ORDER BY created DESC').all();
    return json(await Promise.all(all.results.map(row => decorateInvoice(db, row))));
  }
  if (path.startsWith('/api/invoices/') && post) {
    const row = await getInvoice(db, id) ?? fail('Rechnung nicht gefunden.', 404), data = dataOf(row);
    if (data.historical)
      fail('Nachgetragene Rekonstruktionen werden nicht neu ausgestellt oder automatisch versendet. '
        + 'Bitte eine fehlerhafte Zahlung über den Zahlungsverlauf korrigieren.', 409);
    if (data.draftDeletedAt) fail('Dieser Entwurf liegt im Papierkorb. Bitte zuerst wiederherstellen.', 409);
    if (action === 'issue') return issue(db, row, data);
    if (action === 'pay' || action === 'refund') return pay(request, db, row, data, action === 'refund');
    if (action === 'cancel') return cancel(request, db, row, data);
    if (action === 'replacement') return replacement(db, row, data);
  }
  let shown = area === 'invoice' ? name : undefined;
  if (path.startsWith('/api/file/') && get) {
    const entry = await db.prepare('SELECT * FROM entries WHERE id=?').bind(path.split('/').pop()).first();
    if (!entry?.file_key?.startsWith('invoice:')) return null;
    shown = entry.file_key.slice('invoice:'.length);
  }
  if (shown === undefined) return null;
  const row = await getInvoice(db, shown) ?? fail('Rechnung nicht gefunden.', 404);
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  return new Response(invoiceHtml(row), { headers });
}
