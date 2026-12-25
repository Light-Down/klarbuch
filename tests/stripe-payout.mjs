// Auszahlung von Stripe auf dem Bankkonto: Klarbuch klärt selbst, welche Kundenzahlungen darin stecken. Stripe ist nachgestellt.
import assert from 'node:assert/strict';
import { addTx } from './fixtures/bank.mjs';
import { invoiceData, klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const key = 'rk_test_' + 'x'.repeat(32), account = 'acct_auszahlung', day = '2026-12-10', arrival = '2026-12-14';
const seconds = date => Math.floor(Date.parse(date + 'T12:00:00Z') / 1000);
const make = (id, amount, fee, type, source, date = day) =>
  ({ id: 'txn_' + id, object: 'balance_transaction', amount, fee, net: amount - fee, created: seconds(date), currency: 'eur', type, source });
const payment = (id, amount, fee, metadata = {}) =>
  make(id, amount, fee, 'charge', { object: 'charge', id: 'ch_' + id, livemode: false, paid: true, status: 'succeeded', description: 'Zahlung ' + id, metadata });
let payouts = {}, offline = false;
async function fetchImpl(url, { method }) {
  assert.equal(method, 'GET');
  if (offline) throw Error('kein Netz');
  const { pathname, searchParams: query } = new URL(url), list = data => Response.json({ object: 'list', data, has_more: false });
  if (pathname === '/v1/balance') return Response.json({ object: 'balance', livemode: false });
  if (pathname === '/v1/account') return Response.json({ id: account });
  assert.equal(pathname, '/v1/balance_transactions');
  const line = id => make(id, -payouts[id].reduce((sum, row) => sum + row.net, 0), 0, 'payout', 'po_' + id, '2026-12-12');
  if (query.get('type') === 'payout') return list(Object.keys(payouts).map(line));
  // Wie bei Stripe steht die Auszahlung selbst mit in ihrer Aufschlüsselung.
  const id = query.get('payout')?.slice(3);
  return list(id ? [line(id), ...payouts[id]] : [...new Map(Object.values(payouts).flat().map(row => [row.id, row])).values()]);
}
const credentials = { get: async () => ({ key, account }), set: async () => {} };
const place = klarbuch({ name: 'auszahlung', stripeOptions: { credentials, fetchImpl }, bankOptions: { vault: memoryVault(), aiVault: memoryVault() } });
const { api, db, services } = place, settle = () => services.bank.stripePayouts();
const state = id => db.prepare('SELECT status,decision,suggestion FROM bank_transactions WHERE id=?').get(id);
const deposit = (sign, amount, party = 'STRIPE') => addTx(db, sign, { amount, party, date: arrival });
const notes = async id => (await api('/api/local/bank/notes')).notes.filter(note => note.txId === id);
const entries = async () => (await api('/api/entries')).map(({ type, amount, category }) => [type, amount, category].join(' ')).sort();
async function issued(price) {
  const { id } = await api('/api/invoices', { data: invoiceData({ items: [{ description: 'Fotos', quantity: 1, unit: 'Pauschale', price }] }), kind: 'standard' });
  await api('/api/invoices/' + id + '/issue', {});
  return id;
}
const invoice = async id => (await api('/api/invoices')).find(row => row.id === id);
try {
  // Eine Rechnung und eine Zahlung ohne Rechnung, beide noch nicht übernommen: nachbuchen, Eingang selbst nicht buchen.
  const first = await issued(10000);
  payouts = { eins: [payment('rechnung', 10000, 300, { klarbuch_invoice_id: first }), payment('frei', 5000, 100)] };
  const one = deposit('a', 14600);
  offline = true;
  await settle();
  assert.equal(state(one).status, 'open', 'ohne Stripe bleibt der Eingang ohne Frage offen');
  assert.equal((await notes(one)).length, 0);
  offline = false;
  await settle();
  assert.equal(state(one).status, 'ignored');
  assert.equal(JSON.parse(state(one).decision).payoutId, 'po_eins');
  assert.equal((await invoice(first)).status, 'paid');
  const booked = ['expense 100 Zahlungsgebühren', 'expense 300 Zahlungsgebühren', 'income 10000 Dienstleistungen', 'income 5000 Dienstleistungen'];
  assert.deepEqual(await entries(), booked);
  const [done] = await notes(one);
  assert.equal(done.kind, 'gebucht');
  assert.match(done.text, new RegExp((await invoice(first)).number));

  // Ein zweiter Lauf ändert nichts. Ein weiterer gleicher Eingang darf nicht zur selben Auszahlung zählen.
  await settle();
  assert.deepEqual(await entries(), booked);
  const twin = deposit('b', 14600);
  await settle();
  await settle();
  assert.equal(state(twin).status, 'open');
  assert.deepEqual((await notes(twin)).map(note => note.kind), ['frage'], 'nur eine Frage, auch nach zwei Läufen');

  // Schon Übernommenes wird nur abgehakt. Zwei gleich hohe Auszahlungen gehören zu zwei Eingängen.
  payouts.zwei = [...payouts.eins];
  await settle();
  assert.equal(JSON.parse(state(twin).decision).payoutId, 'po_zwei');
  assert.deepEqual(await entries(), booked);
  assert.ok((await notes(twin)).every(note => note.status === 'done'), 'die Frage ist damit erledigt');

  // Unklar bleibt eine Frage: gleicher Betrag wie eine offene Rechnung ohne Hinweis, Rückzahlung, überzahlte Rechnung.
  const open = await issued(7000);
  payouts = {
    drei: [payment('ohneHinweis', 7000, 0)],
    vier: [payment('gut', 9000, 0), make('zurueck', -500, 0, 'refund', { object: 'refund', id: 're_1', livemode: false, status: 'succeeded', charge: 'ch_x' })],
    fuenf: [payment('zuViel', 8000, 0, { klarbuch_invoice_id: open })],
  };
  const unclear = [deposit('c', 7000), deposit('d', 8500), deposit('e', 8000)];
  await settle();
  for (const id of unclear) {
    assert.equal(state(id).status, 'open');
    assert.ok(JSON.parse(state(id).suggestion).note);
    assert.equal((await notes(id))[0].kind, 'frage');
  }
  assert.deepEqual(await entries(), booked, 'bei Unklarheit wird nichts gebucht, auch nicht der klare Teil');

  // Abgeschaltetes Buchen gilt auch hier, und Kunden mit „Stripe“ nur im Verwendungszweck sind keine Auszahlung.
  payouts = { sechs: [payment('aus', 1100, 0)] };
  await api('/api/local/bank/settings', { autoBook: false });
  const off = deposit('f', 1100);
  await settle();
  assert.equal(state(off).status, 'open');
  await api('/api/local/bank/settings', { autoBook: true });
  const customer = addTx(db, '9', { amount: 1100, party: 'Erika Muster', text: 'statt Stripe', date: arrival });
  await settle();
  assert.deepEqual([state(off).status, state(customer).status], ['ignored', 'open']);
  console.log('PASS stripe-payout');
} finally {
  place.close();
}
