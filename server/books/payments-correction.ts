import { audit, changed, fail, json } from '../app/common.ts';
import type { Env } from '../app/worker.ts';
import { decorateInvoice } from '../invoices/invoices.ts';
import type { Row } from '../store/storage.ts';
import { readReason, rowById, type Entry } from './rows.ts';

/** Zahlung und ihre Buchung; alte Rechnungen haben nur die Buchung „invpay:<Rechnung>“. */
async function findPayment(db: Env['DB'], id: string): Promise<{ payment: Row | null; entry: Entry | null }> {
  const invoiceId = id.startsWith('legacy:') ? id.slice(7) : null;
  const stored = invoiceId ? null : await rowById(db, 'payments', id);
  const entryId = invoiceId ? 'invpay:' + invoiceId : stored?.entry_id;
  const entry = await db
    .prepare('SELECT * FROM entries WHERE id=? AND archived=0')
    .bind(entryId ?? null)
    .first<Entry>();
  if (!invoiceId || !entry) return { payment: stored, entry };
  const payment = { id, invoice_id: invoiceId, date: entry.date, amount: entry.amount, kind: 'receipt', entry_id: entry.id, legacy: true };
  return { payment, entry };
}

export async function correctPaymentRoute(request: Request, env: Env) {
  const pathname = decodeURIComponent(new URL(request.url).pathname),
    db = env.DB;
  if (!pathname.startsWith('/api/payments/') || request.method !== 'POST') return null;
  const id = pathname.split('/')[3]!,
    reason = await readReason(request, 'Bitte einen Grund für die Zahlungskorrektur angeben.');
  const { payment, entry } = await findPayment(db, id);
  if (!payment || !entry || !['receipt', 'refund'].includes(payment.kind)) fail('Zahlung nicht gefunden oder bereits korrigiert.', 404);
  const row = (await rowById(db, 'invoices', payment.invoice_id))!;
  const settled =
    row.kind === 'advance' &&
    (await db
      .prepare(
        "SELECT i.id FROM invoices i,json_each(i.data,'$.advanceIds') a WHERE i.number IS NOT NULL AND i.kind='final' AND i.status<>'cancelled' AND a.value=?",
      )
      .bind(row.id)
      .first());
  if (settled) fail('Anzahlung bereits verrechnet. Bitte zuerst die Schlussrechnung stornieren.');
  const paid = (await decorateInvoice(db, row)).paid_amount - (payment.kind === 'refund' ? -payment.amount : payment.amount);
  if (paid < 0) fail('Bitte zuerst die zugehörige Rückzahlung korrigieren.');

  const status = row.status === 'cancelled' ? 'cancelled' : paid >= row.total ? 'paid' : paid > 0 ? 'partial' : 'open';
  const condition =
    'EXISTS (SELECT 1 FROM invoices WHERE id=? AND version=?) AND EXISTS (SELECT 1 FROM entries WHERE id=? AND version=? AND archived=0)';
  const values = [row.id, row.version, entry.id, entry.version],
    voided = 'void_' + payment.kind;
  const log = (entity: string, key: string, action: string, before: object, after: object) =>
    audit(db, entity, key, action, before, { ...before, ...after }, reason, condition, values);
  const result = await db.batch([
    log('payment', id, 'void_error', payment, { kind: voided }),
    log('entry', entry.id, 'void_payment_error', entry, { archived: 1, version: entry.version + 1 }),
    log('invoice', row.id, 'payment_correction', row, { status, version: row.version + 1 }),
    db.prepare('UPDATE payments SET kind=? WHERE id=? AND ' + condition).bind(voided, id, ...values), // trifft bei alten Zahlungen nichts
    db.prepare('UPDATE entries SET archived=1,version=version+1 WHERE id=? AND ' + condition).bind(entry.id, ...values),
    db.prepare('UPDATE invoices SET status=?,version=version+1 WHERE id=? AND version=?').bind(status, row.id, row.version),
  ]);
  if (!changed(result.at(-1))) fail('Rechnung inzwischen geändert. Bitte neu laden.', 409);
  return json(await decorateInvoice(db, await rowById(db, 'invoices', row.id)));
}
