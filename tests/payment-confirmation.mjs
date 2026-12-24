// Automatische Zahlungsbestätigung: nur für neue Zahlungen, höchstens einmal, nie bei unklarem Versand erneut.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDelivery } from '../server/invoices/delivery.ts';
import { sha } from '../server/store/storage.ts';
import { klarbuch } from './fixtures/klarbuch.mjs';

const { store, settings, archiveRoot, origin, close } = klarbuch({ name: 'confirm' }), pdf = Buffer.from('%PDF-fixture');
const pdfPath = path.join(archiveRoot, 'invoice.pdf');
fs.mkdirSync(archiveRoot, { recursive: true });
fs.writeFileSync(pdfPath, pdf);
const profile = {
  id: 'brand', name: 'Matchmaker', from: 'sender@example.org', color: '#dc2626', invoiceDesign: 'matchmaker-v1',
  smtp: { host: 'smtp.example.org', port: 465, user: 'sender' },
};
settings.set('delivery/profile/brand', profile);
const context = sha(JSON.stringify([profile.from, profile.smtp.host, profile.smtp.port, profile.smtp.user]));
const data = { sender: 'Firma', address: 'Teststraße', customer: 'Test', date: '2026-10-02', brandSnapshot: profile };
const invoice = { id: 'invoice', number: 'RE-TEST', kind: 'advance', total: 10470, remaining: 10470, status: 'open', data: JSON.stringify(data) };
let calls = 0, offline = false, unknown = false;
const transport = {
  async verify() { if (offline) throw Error('SMTP-secret'); },
  async sendMail({ envelope, raw }) {
    calls++;
    assert.deepEqual(envelope.to, ['recipient@example.org', 'partner@example.org', 'info@example.com']);
    assert.doesNotMatch(raw.toString(), /^Bcc:|info@example\.com/im);
    assert.match(raw.toString(), /application\/pdf/);
    if (unknown) throw Object.assign(Error('secret'), { code: 'ETIMEDOUT' });
    return { accepted: envelope.to };
  },
  close() {},
};
const options = {
  store, environment: { testing: true }, origin, archiveRoot, reconcile: async () => {}, backup: async () => {}, pdfPath: () => pdfPath,
  paymentLinks: { payments: () => [] }, worker: { fetch: async () => Response.json([invoice]) },
  vault: { get: async () => JSON.stringify({ context, password: 'fixture' }) }, transportFactory: () => transport,
};
const payment = { invoiceId: 'invoice', account: 'acct_fixture', chargeId: 'ch_fixture', state: 'ready', amount: 10470 };
let delivery = createDelivery(options);
const confirm = async (changes, expected, reason) => {
  await delivery.confirmPayments([{ ...payment, ...changes }]);
  assert.equal(calls, expected, reason);
};
const record = () => settings.list('delivery/outbox/')[0];
try {
  await confirm({}, 0, 'alte Rechnungen bekommen nachträglich keine Mail');
  settings.set('delivery/confirmation-target/invoice', {
    invoiceId: 'invoice', profileId: 'brand', from: profile.from, to: 'recipient@example.org', to2: 'partner@example.org',
    enabledAt: new Date().toISOString(), excludedCharges: [], pdfFile: 'invoice.pdf', pdfHash: sha(pdf),
  });
  await confirm({ state: 'pending' }, 0, 'laufende Zahlung schickt nichts');
  await confirm({ paidAt: '2020-01-01T00:00:00Z' }, 0, 'alte Zahlung schickt nichts');
  offline = true;
  await confirm({}, 0);
  assert.equal(record().state, 'pending');
  assert.doesNotMatch(record().error, /secret/);
  await confirm({}, 0, 'Pause nach fehlender Verbindung');
  settings.set(record().key, { ...record(), retryAt: null });
  [offline, unknown] = [false, true];
  await confirm({}, 1);
  assert.equal(record().state, 'unknown');
  unknown = false;
  delivery = createDelivery(options);
  delivery.recover();
  await confirm({}, 1, 'unklarer Versand wird auch nach einem Neustart nicht wiederholt');
  await confirm({ chargeId: 'ch_second' }, 2);
  await confirm({ chargeId: 'ch_second', state: 'imported' }, 2, 'dieselbe Zahlung, später übernommen, zählt nur einmal');
  delivery = createDelivery({ ...options, environment: { testing: false } });
  await confirm({ chargeId: 'ch_main' }, 2, 'die Buchhaltung nutzt kein Ziel aus der Testumgebung');
  console.log('PASS: automatic confirmation future-only, canonical status gating, offline/backoff, ambiguous-result no replay, restart dedup and main isolation');
} finally { close(); }
