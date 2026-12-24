// Gemeinsames für Kunden, Verträge und Stripe: Aufrufe der eigenen Rechnungs-Wege von innen und kleine Hilfen.
import type { DatabaseSync } from 'node:sqlite';
import { fail } from '../app/common.ts';
import type { Db, FileStore, Row, Store } from '../store/storage.ts';

export interface Worker { fetch(request: Request, env: { DB: Db; BUCKET: FileStore }): Promise<Response> }

export const eur = (cents: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
export const postRequest = (origin: string, route: string, body: unknown) => {
  const form = body instanceof FormData;
  const headers = { Origin: origin, ...(form ? {} : { 'Content-Type': 'application/json' }) };
  return new Request(origin + route, { method: 'POST', headers, body: form ? body : JSON.stringify(body) });
};
/** Antwort eines eigenen Weges; seine Fehlermeldung wird weitergereicht. */
export async function answer(response: Response, message: string): Promise<Row> {
  const value: any = await response.json();
  if (!response.ok) fail(value.error || message);
  return value;
}
/** Alle ausgestellten Rechnungen samt Restbetrag, ohne Stornorechnungen. */
export async function issuedInvoices(worker: Worker, store: Store, origin: string, message: string): Promise<Row[]> {
  const response = await worker.fetch(new Request(origin + '/api/invoices'), { DB: store.DB, BUCKET: store.BUCKET });
  if (!response.ok) fail(message);
  return ((await response.json()) as Row[]).filter(row => row.number && row.kind !== 'cancellation');
}
/** Eingegangene Zahlungen einer Rechnung abzüglich Rückzahlungen. */
export const bookedPayments = (store: Store, invoiceId: string) =>
  Number(
    store.sqlite
      .prepare("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount ELSE amount END),0) n FROM payments WHERE invoice_id=?")
      .get(invoiceId)!.n,
  );
/** Ohne await, damit zwischen BEGIN und COMMIT nichts anderes auf derselben Verbindung läuft. */
export function transaction(db: DatabaseSync, work: () => void) {
  db.exec('BEGIN');
  try {
    work();
    db.exec('COMMIT');
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}
