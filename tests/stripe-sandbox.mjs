// Stripe-Import: nur lesen, nur mit Bestätigung buchen, Live und Test getrennt. Stripe ist nachgestellt.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { createStripeSandbox, normalizeTransaction, StripeClient, validateTestKey } from '../server/crm/stripe.ts';
import { berlinDate, sha } from '../server/store/storage.ts';
import { readZip } from '../server/store/zip-read.ts';
import { formData, invoiceData, klarbuch, request } from './fixtures/klarbuch.mjs';

const date = berlinDate(), created = Math.floor(Date.parse(date + 'T12:00:00Z') / 1000), key = 'rk_test_' + 'x'.repeat(32), account = 'acct_sandboxFixture';
let live = false, transactions = [], calls = 0, pageSize = 100, before = 0, after = 0;
const make = (id, amount, fee, type, source, currency = 'eur') => ({ id: 'txn_' + id, object: 'balance_transaction', amount, fee, net: amount - fee, created, currency, type, source });
const charge = (id, metadata = {}) => ({ object: 'charge', id: 'ch_' + id, livemode: false, paid: true, status: 'succeeded', metadata });
const payment = (id, amount, fee) => make(id, amount, fee, 'charge', charge(id));
async function fetchImpl(url, { method, redirect }) {
  const { origin, pathname, searchParams } = new URL(url), cursor = searchParams.get('starting_after');
  calls++;
  assert.deepEqual([method, redirect, origin], ['GET', 'error', 'https://api.stripe.com']);
  if (pathname === '/v1/balance') return Response.json({ object: 'balance', livemode: live });
  if (pathname === '/v1/account') return Response.json({ id: account });
  assert.equal(pathname, '/v1/balance_transactions');
  const start = cursor ? transactions.findIndex(item => item.id === cursor) + 1 : 0;
  return Response.json({ object: 'list', data: transactions.slice(start, start + pageSize), has_more: start + pageSize < transactions.length });
}
const credentials = { get: async () => ({ key, account }), set: async () => {} };
const place = klarbuch({ name: 'stripe', stripeOptions: { credentials, fetchImpl } }), main = klarbuch({ name: 'stripe-main', environment: { id: 'main', testing: false } });
const { api, store, origin } = place;
const options = { environment: { id: 'test', testing: true }, store, worker, credentials, fetchImpl, beforeImport: async () => void before++, afterImport: async () => void after++ };
let stripe = createStripeSandbox(options);
const ask = async (endpoint, body, { service = stripe, ...settings } = {}) => (await service.route(request(origin + '/api/local/stripe/' + endpoint, body, settings))).json();
const preview = () => ask('preview', { from: date, to: date }), confirm = (token, ...items) => ask('confirm', { token, items });
const digest = ({ store }) => sha(JSON.stringify(store.read()));
const sum = (entries, type, category) => entries.filter(entry => entry.type === type && (!category || entry.category === category)).reduce((total, entry) => total + entry.amount, 0);
try {
  // Live und Test: falsche Schlüssel und fremde Herkunft scheitern, bevor Stripe gefragt wird.
  const mainBefore = digest(main), blocked = createStripeSandbox({ ...options, environment: { id: 'main', testing: false }, store: main.store });
  assert.equal((await blocked.route(request(origin + '/api/local/stripe/status'))).status, 200);
  await assert.rejects(ask('connect', { key }, { service: blocked }), /Live/);
  assert.throws(() => validateTestKey('rkcs_test_' + 'x'.repeat(32)), /zuordnen/);
  assert.throws(() => validateTestKey('rk_live_' + 'x'.repeat(32)), /Live/);
  await assert.rejects(ask('connect', { key: 'sk_live_' + 'x'.repeat(32) }), /Live/);
  assert.equal(calls, 0);
  live = true;
  await assert.rejects(preview(), /Live/);
  live = false;
  await assert.rejects(ask('connect', {}, { headers: { Origin: 'https://evil.local' } }), /akzeptiert/);

  // Vorgänge, die nicht passen, werden abgelehnt oder nur angezeigt.
  const sample = payment('sample', 1000, 0);
  assert.throws(() => normalizeTransaction({ ...sample, currency: null }), /Währung/);
  assert.throws(() => normalizeTransaction({ ...sample, source: { ...sample.source, livemode: true } }), /Live/);
  assert.throws(() => normalizeTransaction({ ...sample, net: 999 }), /Beträge/);
  assert.equal(normalizeTransaction({ ...sample, source: { ...sample.source, livemode: undefined } }).importable, false);

  // Vorschau über mehrere Seiten ändert nichts, übernommen wird nur Buchbares.
  const items = [{ description: 'Testleistung', quantity: 1, unit: 'Pauschale', price: 10000 }];
  const { id: invoiceId } = await api('/api/invoices', { data: invoiceData({ items }), kind: 'standard' });
  await api('/api/invoices/' + invoiceId + '/issue', {});
  transactions = [
    make('payment', 10000, 300, 'charge', charge('test', { klarbuch_invoice_id: invoiceId })),
    make('refund', -2000, 0, 'refund', { id: 're_test', object: 'refund', livemode: false, status: 'succeeded', charge: 'ch_test' }),
    make('fee', -100, 0, 'stripe_fee', null), make('payout', -7800, 0, 'payout', { id: 'po_test', object: 'payout', livemode: false }),
    make('usd', 1000, 30, 'charge', charge('usd'), 'usd'), make('dispute', -1000, 0, 'adjustment', null),
  ];
  pageSize = 2;
  const untouched = digest(place), { token, rows } = await preview(), importable = rows.filter(row => row.importable);
  assert.equal(digest(place), untouched);
  assert.deepEqual([rows.length, importable.length], [6, 3]);
  assert.equal(rows.find(row => row.id === 'txn_payment').invoiceId, invoiceId);
  const result = await confirm(token, ...importable.map(({ id, kind }) => ({ id, invoiceId: kind === 'fee' ? null : invoiceId })));
  assert.deepEqual([result.transactions, result.entries, result.payments, before, after], [3, 4, 2, 1, 1]);
  const entries = await api('/api/entries');
  assert.equal(sum(entries, 'income'), 10000);
  assert.equal(sum(entries, 'expense'), 2400);
  assert.equal(entries.filter(entry => entry.category === 'Zahlungsgebühren').length, 2);
  assert.equal((await api('/api/invoices'))[0].remaining, 2000);
  assert.equal(store.read().settings.filter(setting => setting.key.startsWith('stripe-sandbox/import/')).length, 3);

  // Schon Übernommenes bleibt gesperrt, auch nach einem Neustart.
  const imported = ({ rows }) => rows.filter(row => row.alreadyImported).length, again = await preview();
  assert.equal(imported(again), 3);
  await assert.rejects(confirm(again.token, { id: 'txn_payment' }), /nicht übernommen/);
  stripe = createStripeSandbox(options);
  assert.equal(imported(await preview()), 3);

  // Ein Fehler verwirft die ganze Auswahl. Doppelte Auswahl und veraltete Vorschau werden abgelehnt.
  transactions = [payment('small', 1000, 0), payment('overpay', 12000, 300)];
  const batch = await preview(), unchanged = digest(place);
  await assert.rejects(confirm(batch.token, { id: 'txn_small' }, { id: 'txn_overpay', invoiceId }), /übersteigt/);
  assert.equal(digest(place), unchanged, 'die ganze Auswahl wird verworfen');
  await assert.rejects(confirm(batch.token, { id: 'txn_small' }, { id: 'txn_small' }), /unterschiedliche/);
  const stale = await preview();
  place.settings.set('fixture-change', {});
  await assert.rejects(confirm(stale.token, { id: 'txn_small' }), /Daten geändert/);

  transactions = [make('credit', 100, -50, 'stripe_fee', null)];
  await confirm((await preview()).token, { id: 'txn_credit' });
  assert.equal(sum(await api('/api/entries'), 'income', 'Zahlungsgebühren'), 150);

  // Ohne Schlüssel: vorgemerkte Sandbox anzeigen, aber nur mit einem Link zu Stripe.
  const service = createStripeSandbox({ ...options, credentials: { get: async () => null } }), status = () => ask('status', undefined, { service });
  const pending = value => fs.writeFileSync(path.join(store.dataRoot, 'stripe-sandbox-pending.json'), JSON.stringify(value));
  assert.equal((await status()).configured, false);
  pending({ account, expires: '2026-10-08', claimUrl: 'https://dashboard.stripe.com/onboard_sandbox/test-claim' });
  assert.equal((await status()).pending.account, account);
  assert.equal((await status()).configured, false);
  pending({ claimUrl: 'https://evil.local/token' });
  assert.equal((await status()).pending, null);
  await assert.rejects(new StripeClient(key, async () => new Response('', { status: 403 })).verify(), /Leserechte/);

  // Mit allen Diensten: Sicherung nach dem Import ohne Zugänge, nach dem Wiederherstellen bleibt der Vorgang gesperrt.
  const local = (endpoint, body) => api('/api/local/' + endpoint, body), range = { from: date, to: date };
  transactions = [payment('backuptest', 1200, 50)];
  const { backupWarning } = await local('stripe/confirm', { token: (await local('stripe/preview', range)).token, items: [{ id: 'txn_backuptest' }] });
  assert.equal(backupWarning, null);
  const backup = place.services.getStatus().lastBackup, bytes = fs.readFileSync(backup.path), zip = readZip(bytes);
  assert.equal(backup.reason, 'nach Stripe-Sandbox-Import');
  assert.ok(JSON.parse(zip.get('daten.json')).settings.some(setting => setting.key.endsWith('/txn_backuptest')));
  assert.ok(![...zip.keys()].some(name => /stripe-sandbox.json|stripe-cli.toml/.test(name)));
  assert.ok(!Buffer.concat([...zip.values()]).includes(Buffer.from(key)));
  await local('restore/confirm', { token: (await local('restore/preview', formData({}, new File([bytes], 'backup.zip')))).token });
  assert.equal((await local('stripe/preview', range)).rows[0].alreadyImported, true);
  assert.equal(digest(main), mainBefore);
  console.log('PASS stripe-sandbox');
} finally {
  place.close();
  main.close();
}
