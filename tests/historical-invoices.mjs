// Nachgetragene Rechnungen: Rekonstruktion mit Zahlung, ohne eigene Nummer, ohne doppelte Einnahme, mit Sicherung.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createHistorical } from '../server/invoices/historical.ts';
import { sha } from '../server/store/storage.ts';
import { formData, invoiceData, klarbuch, request } from './fixtures/klarbuch.mjs';
import { day, invoicing, item } from './fixtures/rechnungen.mjs';

const book = klarbuch({ name: 'historical' }), { store, services, origin } = book, { api, local, issuedPdf } = invoicing(() => book);
const year = day.slice(0, 4), url = origin + '/api/local/historical-invoices', data = invoiceData({ items: [item('Fotografie', 12000)] });
const input = {
  data, number: 'WORD-2026-001', paymentDate: day, reference: 'Foto 001', evidence: 'Bankauszug und Auftrag; Original verloren',
  newIncomeConfirmed: true, kleinunternehmer: true, confirmed: true, idempotencyKey: randomUUID(),
};
const take = (changes, key = randomUUID()) => local('historical-invoices', { ...input, idempotencyKey: key, ...changes });
const count = table => store.read()[table].length, withItem = (...values) => ({ ...data, items: [item(...values)] });
try {
  services.structure(year);
  const { html } = await take({ preview: true });
  for (const text of [/REKONSTRUKTION/, /Foto 001/, /vollständig bezahlt/]) assert.match(html, text);
  assert.doesNotMatch(html, /<p>Bitte überweise/);
  assert.equal(count('invoices'), 0, 'Vorschau speichert nichts');

  const row = await take({}, input.idempotencyKey), pdf = fs.readFileSync(issuedPdf(row.id));
  assert.deepEqual([row.status, row.remaining, row.direct_paid], ['paid', 0, 12000]);
  assert.deepEqual(['entries', 'payments', 'invoice_sequence'].map(count), [1, 1, 0]);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const copy = path.join(book.archiveRoot, year, 'Rechnungen', day + '_WORD-2026-001_Rekonstruktion_' + row.id + '.pdf');
  assert.equal(sha(pdf), sha(fs.readFileSync(copy)));

  assert.equal((await take({}, input.idempotencyKey)).id, row.id, 'gleiche Anfrage, gleiche Rechnung');
  assert.equal(count('entries'), 1);
  await assert.rejects(() => take({ number: 'Changed' }, input.idempotencyKey), /anderen Angaben/);
  await assert.rejects(() => take({}), /Rechnungsnummer/);
  await assert.rejects(() => take({ number: 'OTHER' }), /gleichem Datum/);

  // Eine schon gebuchte Einnahme zuordnen statt neu zu buchen.
  const entryId = randomUUID();
  store.sqlite.prepare(`INSERT INTO entries SELECT ?,date,description,type,amount,category,note,NULL,NULL,created,version,archived,
    classification,turnover FROM entries WHERE id=?`).run(entryId, store.read().entries[0].id);
  const linked = await take({ number: 'WORD-2026-002', entryId, newIncomeConfirmed: false });
  assert.equal(linked.payments[0].entry_id, entryId);
  assert.equal(count('entries'), 2);
  await assert.rejects(() => take({ number: 'WORD-2026-003', entryId }), /unzugeordnet/);

  const historical = options => createHistorical({ store, tempRoot: book.temp, reconcile: async () => {}, environment: { testing: true }, ...options });
  for (const place of [services, historical({ environment: { testing: false } })])
    await assert.rejects(() => place.route(new Request(url, { method: 'POST', body: JSON.stringify(input) })), /akzeptiert/, 'ohne Herkunft');
  assert.equal((await book.send('/api/invoices/' + row.id + '/issue', {})).status, 409, 'nicht noch einmal ausstellen');
  const broken = historical({ render: async () => { throw Error('PDF fehlgeschlagen'); } });
  const failing = { ...input, number: 'WORD-FAIL', entryId: '', data: withItem('Andere Leistung', 22000), idempotencyKey: randomUUID() };
  await assert.rejects(() => broken.route(request(url, failing)), /PDF fehlgeschlagen/);
  assert.equal(count('invoices'), 2);

  const backup = await services.backup('historical test');
  assert.equal(store.read().settings.filter(x => x.key.startsWith('historical/request/')).length, 2);
  const { token } = await local('restore/preview', formData({}, new File([fs.readFileSync(backup.path)], 'backup.zip')));
  await local('restore/confirm', { token });
  assert.equal((await take({}, input.idempotencyKey)).id, row.id);
  assert.equal(count('entries'), 2);

  // Eine nachgetragene Nummer aus der eigenen Reihe wird beim nächsten Ausstellen übersprungen.
  await take({ number: 'RE-' + year + '-0001', data: withItem('Archiv', 33000) });
  assert.equal(count('invoice_sequence'), 0);
  const draft = await api('invoices', { data });
  assert.equal((await api('invoices/' + draft.id + '/issue', {})).number, 'RE-' + year + '-0002');
  assert.equal((await local('export', { kind: 'csv', period: year })).reconstructions.length, 3);
  console.log('PASS: reconstructed branded-compatible PDF, bank reference, paid receipt, no sequence, existing income linkage, duplicate/idempotency/origin/main guards, immutable archived PDF and backup.');
} finally { book.close(); }
