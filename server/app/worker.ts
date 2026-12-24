// @ts-nocheck
// Die Wege unter /api, die nur Datenbank und Dateien brauchen: Buchungen, Rechnungen, Anlagen, Berichte.
import { json, checkOrigin } from './common.ts';
import { ledgerRoute } from '../books/ledger.ts';
import { invoicesRoute } from '../invoices/invoices.ts';
import { assetsRoute } from '../books/assets.ts';
import { reportsRoute } from '../books/reports.ts';
import { correctPaymentRoute } from '../books/payments-correction.ts';

const handlers = [correctPaymentRoute, invoicesRoute, ledgerRoute, assetsRoute, reportsRoute];

export default {
  async fetch(request, env) {
    try {
      if (!checkOrigin(request)) return json({ error: 'Die Anfrage wurde nicht akzeptiert.' }, 403);
      if (!env.DB) return json({ error: 'Datenbank momentan nicht verfügbar.' }, 503);
      for (const handler of handlers) { const response = await handler(request, env); if (response) return response; }
      return json({ error: 'Nicht gefunden.' }, 404);
    } catch (e) {
      console.error('Klarbuch request error', e.message);
      const guard = /operation_guard_ok|CHECK constraint failed/.test(e.message);
      return json({ error: guard ? 'Die Daten wurden gleichzeitig geändert. Bitte neu laden.' : e.status ? e.message : 'Daten momentan nicht erreichbar. Deine Eingaben bleiben erhalten. Bitte erneut versuchen.' }, guard ? 409 : e.status || 503);
    }
  }
};
