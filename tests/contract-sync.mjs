// Vertragsabgleich mit der Website: Entwürfe, Prüfsummen der PDFs, Wiederholung nach einem Abbruch.
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { createContractSync } from '../server/crm/contract-sync.ts';
import { validateDatabase } from '../server/store/storage.ts';
import { klarbuch } from './fixtures/klarbuch.mjs';
import { contract, website } from './fixtures/vertraege.mjs';

const { api, close, db, origin, settings, store } = klarbuch({ name: 'contract-sync', origin: 'http://127.0.0.1:8787' }), from = 'inhaber@matchmaker-frankfurt.de';
settings.set('sender', { sender: 'Test Sender', address: 'Teststraße 1', taxId: 'TEST', iban: '', email: from });
settings.set('delivery/profile/test', { id: 'test', name: 'Matchmaker Frankfurt', from, invoiceDesign: 'matchmaker-v1', color: '#ff0044', invoiceClosing: 'Viele Grüße' });
const site = website(), make = (id, values) => contract(id, { package: { price_cents: 59900, appointment_date: '2026-11-20', deposit_required: false }, ...values });
site.contracts.push(make('a'), contract('b', { package: { price_cents: 59900 } }));
let backups = 0;
const client = extra => createContractSync({ store, worker, environment: { testing: false }, origin, backup: async () => void backups++, ...site.options, ...extra });
const counts = () => Object.fromEntries(['invoices', 'payments', 'entries', 'documents', 'invoice_sequence'].map(table => [table, db.prepare('SELECT count(*) n FROM ' + table).get().n]));
try {
  let sync = client().sync;
  assert.equal((await sync()).imported, 2);
  const rows = db.prepare('SELECT * FROM invoices ORDER BY kind').all(), before = counts();
  assert.deepEqual(rows.map(row => [row.kind, row.total, row.number, row.status]), [['advance', 17970, null, 'draft'], ['final', 59900, null, 'draft']]);
  assert.deepEqual(before, { invoices: 2, payments: 0, entries: 0, documents: 2, invoice_sequence: 0 });
  validateDatabase(db, path.join(store.state, 'files'));
  await sync();
  assert.deepEqual(counts(), before);
  assert.equal(backups, 1);
  // Ist der Merker weg, werden vorhandene Rechnungen wiedergefunden und nie nummeriert.
  db.prepare("DELETE FROM settings WHERE key LIKE 'contract-sync/%'").run();
  sync = client().sync;
  assert.equal((await sync()).imported, 2);
  assert.deepEqual(counts(), before);
  // Ein von Hand angelegter Entwurf mit derselben Vertragsnummer wird erkannt und nicht verändert.
  const known = make('c'), { sourceContractId, advanceBasis, ...data } = JSON.parse(rows[0].data);
  const manual = await api('/api/invoices', {
    kind: 'final',
    data: {
      ...data, sourceContractNumber: known.reference, customer: known.customer.name, customerEmail: known.customer.email, serviceDate: known.package.appointment_date,
      items: [{ description: 'Manuell geprüft', quantity: 1, unit: 'Paket', price: 59900 }],
    },
  });
  site.contracts.push(known);
  assert.equal((await sync()).imported, 1);
  assert.equal(db.prepare('SELECT data FROM invoices WHERE id=?').get(manual.id).data, manual.data);
  assert.equal(counts().invoices, 3);
  // Ohne Netz oder mit beschädigtem PDF bleibt der Merker vor dem Vertrag stehen.
  site.contracts.push(make('d'));
  const cursor = settings.get('contract-sync/cursor');
  for (const problem of ['offline', 'badHash']) {
    site[problem] = true;
    assert.equal((await sync()).ok, false, problem);
    site[problem] = false;
  }
  assert.deepEqual(settings.get('contract-sync/cursor'), cursor);
  assert.equal((await sync()).imported, 1);
  site.sourceId = 'wrong-source';
  assert.equal((await sync()).ok, false);
  site.sourceId = site.config.sourceId;
  // Testverträge und Widerrufenes werden übergangen, Testumgebungen fragen gar nicht erst.
  site.contracts.push({ ...make('e'), sandbox: true, package: {} }, make('f', { withdrawn: true }));
  assert.equal((await sync()).imported, 0);
  assert.equal(counts().invoices, 4);
  const asked = site.requests;
  assert.equal((await client({ environment: { testing: true } }).sync()).skipped, true);
  assert.equal(site.requests, asked);
  // Eine langsamere Unterschrift kann mit älterem Zeitpunkt eintreffen und wird trotzdem noch übernommen.
  const late = make('0');
  late.acceptedAt -= 20;
  site.contracts.push(late);
  assert.equal((await sync()).imported, 1);
  assert.equal(counts().invoices, 5);
  console.log('PASS contract-sync');
} finally {
  close();
}
