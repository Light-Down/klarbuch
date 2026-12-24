// QR-Code zum Überweisen: auf neuen Rechnungen aller Designs, nie auf alten, bezahlten, stornierten oder nachgetragenen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { invoiceHtml } from '../server/invoices/html.ts';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';
import { day, invoicing, item, keepPdf, pageCount, sender } from './fixtures/rechnungen.mjs';

const transportFactory = () => { throw Error('kein Versand in diesem Test'); };
const book = klarbuch({ name: 'paycode', deliveryOptions: { vault: memoryVault(), transportFactory } });
const { api, local, draft, pay, issuedPdf } = invoicing(() => book), codes = html => html.match(/<svg class="qr"/g)?.length ?? 0;
try {
  await api('sender', sender);
  for (const design of ['', 'classic', 'matchmaker-v1', 'true-love-v1', 'olenberg-media-v1']) {
    const brand = { name: 'Marke ' + design, from: 'a@example.org', invoiceDesign: design, smtp: { host: '', port: 587, user: '' } };
    const profileId = design ? (await local('invoice-profiles', brand)).profile.id : undefined;
    const base = {
      ...sender, customer: 'Kundin', customerAddress: 'Weg 2\n60311 Frankfurt', date: day, serviceDate: day, dueDate: day,
      intro: 'Hallo', note: 'Danke', profileId, items: [1, 2, 3].map(n => item('Leistung ' + n, 10000)),
    };
    let advance;
    for (const kind of ['standard', 'advance', 'final']) {
      const name = design + ' ' + kind;
      const open = await draft(kind === 'final' ? { ...base, items: [...base.items, item('Extra', 5000)], advanceIds: [advance.id] } : base, kind);
      assert.equal(codes(invoiceHtml(open)), 1, name + ' Entwurf');
      const row = await api('invoices/' + open.id + '/issue', {}), data = JSON.parse(row.data);
      const codesWith = (changes, dataChanges) => codes(invoiceHtml({ ...row, ...changes, data: JSON.stringify({ ...data, ...dataChanges }) }));
      await book.services.reconcile();
      assert.equal(codesWith(), 1, name);
      const pdf = fs.readFileSync(issuedPdf(row.id));
      if (kind !== 'final' || design.endsWith('-v1')) assert.equal(pageCount(pdf), 1, name + ' passt auf eine Seite');
      keepPdf('code-' + (design || 'ohne') + '-' + kind, pdf);
      for (const status of ['paid', 'partial', 'cancelled']) assert.equal(codesWith({ status }), 0, name + ' ' + status);
      assert.equal(codesWith({ kind: 'cancellation' }), 0);
      assert.equal(codesWith({}, { iban: '' }), 0);
      assert.equal(codesWith({}, { historical: { reconstructedAt: day, paymentDate: day, reference: 'x', evidence: 'y' } }), 0);
      if (design !== 'olenberg-media-v1') assert.equal(codesWith({}, { payCode: undefined }), 0, name + ' alte Rechnung bleibt unverändert');
      if (kind === 'advance') await pay((advance = row).id, row.total);
    }
  }
  console.log('PASS: QR-Code zum Überweisen auf neuen Rechnungen aller Designs, nicht auf alten, bezahlten, stornierten oder nachgetragenen');
} finally { book.close(); }
