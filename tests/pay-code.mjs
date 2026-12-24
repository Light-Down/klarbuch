// QR-Code zum Überweisen: auf neuen Rechnungen aller Designs, nie auf alten, bezahlten, stornierten oder nachgetragenen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { createStore, berlinDate } from '../server/store/storage.ts';
import { createServices } from '../server/app/services.ts';
import { invoiceHtml } from '../server/invoices/html.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-paycode-')), origin = 'http://127.0.0.1:8789', day = berlinDate(), store = createStore(root, path.join(temp, 'test'));
const services = createServices({ root, store, worker, archiveRoot: path.join(temp, 'archive'), driveRoot: path.join(temp, 'drive'), environment: { id: 'test', testing: true }, origin, deliveryOptions: { vault: { get: async () => null, set: async () => {} }, transportFactory: () => { throw Error('kein Versand in diesem Test'); } } });
const read = async response => { const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value; };
const request = (url, body) => new Request(origin + url, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
const local = async (url, body) => read(await services.route(request('/api/local/' + url, body)));
const api = async (url, body) => read(await worker.fetch(await services.prepareRequest(request('/api/' + url, body)), { DB: store.DB, BUCKET: store.BUCKET }));
const pages = bytes => (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, has = html => /<svg class="qr"/.test(html);
const sender = { sender: 'Erika Muster', address: 'Teststraße 1\n60311 Frankfurt', taxId: '12/345/67890', iban: 'DE89370400440532013000', email: 'recht@example.org' };
try {
  await api('sender', sender);
  for (const design of ['', 'classic', 'matchmaker-v1', 'true-love-v1', 'olenberg-media-v1']) {
    const profile = design && (await local('invoice-profiles', { name: 'Marke ' + design, from: 'a@example.org', invoiceDesign: design, smtp: { host: '', port: 587, user: '' } })).profile;
    const base = { ...sender, customer: 'Kundin', customerAddress: 'Weg 2\n60311 Frankfurt', date: day, serviceDate: day, dueDate: day, intro: 'Hallo', note: 'Danke', ...(profile && { profileId: profile.id }) };
    const items = [1, 2, 3].map(n => ({ description: 'Leistung ' + n, quantity: 1, unit: 'Pauschale', price: 10000 }));
    let advance;
    for (const kind of ['standard', 'advance', 'final']) {
      const draft = await api('invoices', { kind, data: { ...base, items, ...(kind === 'final' && { items: [...items, { description: 'Extra', quantity: 1, unit: 'Pauschale', price: 5000 }], advanceIds: [advance.id] }) } });
      assert.ok(has(invoiceHtml(draft)), design + ' Entwurf ' + kind);
      const row = await api('invoices/' + draft.id + '/issue', {}), html = invoiceHtml(row); await services.reconcile();
      assert.ok(has(html), design + ' ' + kind); assert.equal(html.match(/<svg class="qr"/g).length, 1);
      const bytes = fs.readFileSync(path.join(store.state, 'issued', row.id + '.pdf')); if (kind !== 'final' || design.endsWith('-v1')) assert.equal(pages(bytes), 1, design + ' ' + kind + ' passt auf eine Seite');
      if (process.env.KLARBUCH_PDF_OUT) fs.writeFileSync(path.join(process.env.KLARBUCH_PDF_OUT, 'code-' + (design || 'ohne') + '-' + kind + '.pdf'), bytes);
      for (const status of ['paid', 'partial', 'cancelled']) assert.ok(!has(invoiceHtml({ ...row, status })), design + ' ' + status);
      const data = JSON.parse(row.data);
      assert.ok(!has(invoiceHtml({ ...row, kind: 'cancellation' }))); assert.ok(!has(invoiceHtml({ ...row, data: JSON.stringify({ ...data, iban: '' }) })));
      assert.ok(!has(invoiceHtml({ ...row, data: JSON.stringify({ ...data, historical: { reconstructedAt: day, paymentDate: day, reference: 'x', evidence: 'y' } }) })));
      if (design !== 'olenberg-media-v1') assert.ok(!has(invoiceHtml({ ...row, data: JSON.stringify({ ...data, payCode: undefined }) })), design + ' alte Rechnung bleibt unverändert');
      if (kind === 'advance') { advance = row; await api('invoices/' + row.id + '/pay', { date: day, amount: row.total, idempotencyKey: 'qr-anzahlung-' + (design || 'ohne') }); }
    }
  }
  console.log('PASS: QR-Code zum Überweisen auf neuen Rechnungen aller Designs, nicht auf alten, bezahlten, stornierten oder nachgetragenen');
} finally { services.stop(); store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
