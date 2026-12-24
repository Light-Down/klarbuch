// Die Wege unter /api, die nur Datenbank und Dateien brauchen: Buchungen, Rechnungen, Anlagen, Berichte.
import { json, checkOrigin, errorInfo } from './common.ts';
import { ledgerRoute } from '../books/ledger.ts';
import { invoicesRoute } from '../invoices/invoices.ts';
import { assetsRoute } from '../books/assets.ts';
import { reportsRoute } from '../books/reports.ts';
import { correctPaymentRoute } from '../books/payments-correction.ts';
import type { Db, FileStore } from '../store/storage.ts';

export interface Env { DB: Db; BUCKET: FileStore }
type Handler = (request: Request, env: Env) => Promise<Response | null | undefined>;
const handlers: Handler[] = [correctPaymentRoute, invoicesRoute, ledgerRoute, assetsRoute, reportsRoute];
const unreachable = 'Daten momentan nicht erreichbar. Deine Eingaben bleiben erhalten. Bitte erneut versuchen.';

async function fetch(request: Request, env: Env) {
  try {
    if (!checkOrigin(request)) return json({ error: 'Die Anfrage wurde nicht akzeptiert.' }, 403);
    for (const handler of handlers) {
      const response = await handler(request, env);
      if (response) return response;
    }
    return json({ error: 'Nicht gefunden.' }, 404);
  } catch (e) {
    const { message = '', status } = errorInfo(e);
    console.error('Klarbuch request error', message);
    if (/operation_guard_ok|CHECK constraint failed/.test(message))
      return json({ error: 'Die Daten wurden gleichzeitig geändert. Bitte neu laden.' }, 409);
    return json({ error: status ? message : unreachable }, status || 503);
  }
}
export type Worker = { fetch: typeof fetch };
export default { fetch };
