// Rechnungen im Test: ausstellen, bezahlen, Versand vorbereiten und senden. Baut auf klarbuch() auf.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { berlinDate } from '../../server/store/storage.ts';

export const day = berlinDate();
export const sender = {
  sender: 'Erika Muster', address: 'Teststraße 1\n60311 Frankfurt', taxId: '12/345/67890', iban: 'DE89370400440532013000', email: 'recht@example.org',
};
export const item = (description, price, unit = 'Pauschale') => ({ description, quantity: 1, unit, price });
export const pageCount = pdf => (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
/** Für locator.evaluate: zwei Klicks so schnell hintereinander, dass die Oberfläche dazwischen nicht reagieren kann. */
export const twice = button => { button.click(); button.click(); };
/** Mit KLARBUCH_PDF_OUT=<ordner> bleiben die erzeugten Rechnungen zum Ansehen liegen. */
export function keepPdf(name, pdf) {
  if (process.env.KLARBUCH_PDF_OUT) fs.writeFileSync(path.join(process.env.KLARBUCH_PDF_OUT, name + '.pdf'), pdf);
}
/** book() liefert die gerade laufende App, auch nach einem Neustart im Test. */
export function invoicing(book) {
  const api = (url, body, options) => book().api('/api/' + url, body, options);
  const local = (url, body, options) => api('local/' + url, body, options);
  const draft = (data, kind) => api('invoices', { data, kind });
  const preview = (id, body) => local(`invoices/${id}/delivery/preview`, body);
  /** resend erlaubt den zweiten Versand derselben Rechnung. */
  const deliver = (id, token, resend = true) => local(`invoices/${id}/delivery/send`, { token, confirm: true, resend });
  return {
    api, local, draft, preview, deliver,
    issue: async (data, kind) => api(`invoices/${(await draft(data, kind)).id}/issue`, {}),
    pay: (id, amount, idempotencyKey = randomUUID()) => api(`invoices/${id}/pay`, { date: day, amount, idempotencyKey }),
    issuedPdf: id => path.join(book().store.state, 'issued', id + '.pdf'),
  };
}
