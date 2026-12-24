// Vertrag auf der Website, Anzahlungsrechnung mit Stripe-Link, Link auf der Website, Zahlung von selbst gebucht, Website zeigt „bezahlt“.
// Stripe und Website sind nachgestellt, nichts verlässt diesen Prozess.
import assert from 'node:assert/strict';
import { klarbuch, tempDir } from './fixtures/klarbuch.mjs';
import { contract, outbox, pdfWithoutChrome, setUpBrand, website } from './fixtures/vertraege.mjs';

const temp = tempDir('stripe-deposit'), account = 'acct_fixture', liveKey = 'rk_live_' + 'a'.repeat(32), post = outbox(), { mails } = post;
pdfWithoutChrome(temp);
let websiteDown = false, linkKey = liveKey, count = 0;
const pushes = [], sessions = [], transactions = [], links = new Map(), list = data => ({ object: 'list', data, has_more: false });

/** Stripe: jeder Weg, den Klarbuch dafür braucht. Alles andere ist ein Fehler. */
function stripe(method, pathname, query, form) {
  const id = pathname.split('/').at(-1), call = method + ' ' + pathname;
  if (call === 'GET /v1/account') return { id: account };
  if (call === 'GET /v1/balance') return { object: 'balance', livemode: true };
  if (call === 'GET /v1/checkout/sessions') return list(sessions.filter(session => session.payment_link === query.get('payment_link')));
  if (call === 'GET /v1/balance_transactions') return list(transactions);
  if (call === 'POST /v1/products') return { id: 'prod_fixture' + ++count };
  if (call === 'POST /v1/prices') return { id: 'price_fixture' + count };
  if (call === 'POST /v1/payment_links') {
    const metadata = { klarbuch_invoice_id: form.get('metadata[klarbuch_invoice_id]') };
    links.set('plink_fixture' + count, { id: 'plink_fixture' + count, url: 'https://buy.stripe.com/fixture' + count, livemode: true, active: true, metadata, amount: null });
    return links.get('plink_fixture' + count);
  }
  if (pathname.startsWith('/v1/payment_links/')) {
    if (method === 'POST') links.set(id, { ...links.get(id), active: false });
    return links.get(id);
  }
  if (method === 'POST' && id === 'expire') return Object.assign(sessions.find(session => pathname.includes(session.id)), { status: 'expired' });
  throw Error('unexpected ' + call);
}
const site = website({
  config: { autoSendAdvance: true, autoSendSince: '2000-01-01T00:00:00Z', autoSendMode: 'stripe-email', paymentStatusPush: true, autoWithdraw: true },
  elsewhere: async ({ origin, pathname, searchParams }, { method = 'GET', headers, body }) => {
    if (pathname === '/klarbuch-payment-status.php') {
      assert.equal(method, 'POST');
      assert.equal(headers.Authorization, 'Bearer pay-token');
      if (websiteDown) return new Response('{}', { status: 503 });
      pushes.push(JSON.parse(body));
      return Response.json({ ok: true });
    }
    assert.equal(origin, 'https://api.stripe.com');
    if (String(headers?.Authorization).includes('rk_live_broken')) return Response.json({ error: { message: 'Invalid API Key' } }, { status: 401 });
    return Response.json(stripe(method, pathname, searchParams, new URLSearchParams(body)));
  },
});
const credentials = { get: async () => ({ account, key: liveKey }) };
const { api, close, db, services, settings, store } = klarbuch({
  temp, origin: 'http://127.0.0.1:8787', environment: { id: 'main', testing: false }, deliveryOptions: post.options,
  contractSyncOptions: { ...site.options, paymentTokenOverride: 'pay-token' },
  paymentLinkOptions: { credentials: { get: async () => linkKey, set: async () => {} }, readCredentials: credentials, fetchImpl: site.fetch, cliEnabled: false },
  stripeOptions: { credentials, fetchImpl: site.fetch },
});
const record = item => settings.get('contract-sync/contract/' + item.id), invoiceFor = item => db.prepare('SELECT * FROM invoices WHERE id=?').get(record(item).invoiceId);
const sync = () => api('/api/local/contracts/sync', {}), shown = item => pushes.findLast(push => push.contractId === item.id);
const linkFor = invoice => settings.list('delivery/link/').find(link => link.invoiceId === invoice.id);
async function sign(id) {
  const item = contract(id);
  site.contracts.push(item);
  return [item, await sync()];
}
try {
  await setUpBrand(api);
  await api('/api/local/stripe/links/connect', { key: liveKey });
  // 1. Vertrag: Anzahlung ausgestellt, einmal mit PDF und Stripe-Link verschickt, die Website bekommt den Link.
  const [a, first] = await sign('a'), invoice = invoiceFor(a), url = 'https://buy.stripe.com/fixture1', raw = mails[0].raw.toString();
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.match(invoice.number, /^RE-\d{4}-/);
  assert.equal(invoice.total, 10470);
  assert.equal(mails.length, 1);
  assert.match(raw, /buy\.stripe\.com\/fixture1/);
  assert.match(raw, /Content-Type: application\/pdf/);
  const { state, mode, linkUrl } = record(a).autoDelivery;
  assert.deepEqual({ state, mode, linkUrl }, { state: 'sent', mode: 'stripe-email', linkUrl: url });
  assert.deepEqual(shown(a), { contractId: a.id, state: 'open', invoiceNumber: invoice.number, amount: 10470, url });
  await sync();
  await sync();
  assert.equal(pushes.length, 1, 'gleicher Stand geht nicht noch einmal raus');
  assert.equal(mails.length, 1);
  // 2. Kunde zahlt über Stripe: Zahlung samt Gebühr gebucht, Bestätigung verschickt, Website zeigt „bezahlt“.
  const now = Math.floor(Date.now() / 1000), metadata = { klarbuch_invoice_id: invoice.id }, paid = { livemode: true, currency: 'eur', metadata };
  const balance = { id: 'txn_a', object: 'balance_transaction', created: now, currency: 'eur', amount: 10470, fee: 212, net: 10258, type: 'charge' };
  const charge = { ...paid, id: 'ch_a', object: 'charge', paid: true, status: 'succeeded', amount: 10470, created: now + 2, balance_transaction: balance };
  sessions.push({
    ...paid, id: 'cs_live_a', object: 'checkout.session', payment_link: linkFor(invoice).linkId, amount_total: 10470, status: 'complete', payment_status: 'paid',
    payment_intent: { id: 'pi_a', status: 'succeeded', livemode: true, latest_charge: charge },
  });
  transactions.push({ ...balance, source: charge });
  const payments = () => ({ ...db.prepare('SELECT SUM(amount) sum, COUNT(*) count FROM payments WHERE invoice_id=?').get(invoice.id) });
  await api('/api/local/stripe/sync', {});
  assert.equal(payments().sum, 10470, 'Zahlung auf der Anzahlungsrechnung');
  assert.ok(store.read().entries.some(entry => entry.type === 'expense' && entry.category === 'Zahlungsgebühren' && entry.amount === 212), 'Gebühr als Ausgabe');
  assert.equal(invoiceFor(a).remaining ?? 0, 0);
  const confirmations = settings.list('delivery/outbox/').filter(item => item.mode === 'payment-confirmation' && item.invoiceId === invoice.id);
  assert.deepEqual(confirmations.map(item => item.state), ['sent']);
  await api('/api/local/stripe/sync', {});
  assert.equal(payments().count, 1, 'nur einmal gebucht');
  await sync();
  assert.equal(shown(a).state, 'paid');
  assert.equal(shown(a).url, null);
  // 3. Stripe fällt aus: Der Kunde bekommt trotzdem das PDF, die Website zeigt „offen“ ohne Link, Klarbuch warnt.
  linkKey = 'rk_live_broken' + 'b'.repeat(20);
  const [b, third] = await sign('b');
  assert.equal(record(b).autoDelivery.state, 'sent');
  assert.equal(record(b).autoDelivery.mode, 'pdf-email');
  assert.ok(record(b).autoDelivery.stripeError);
  assert.equal(third.ok, false);
  assert.match(third.error, /ohne Stripe-Link/);
  assert.doesNotMatch(mails.at(-1).raw.toString(), /buy\.stripe\.com/);
  assert.equal(shown(b).state, 'open');
  assert.equal(shown(b).url, null);
  linkKey = liveKey;
  // 4. Website kurz nicht erreichbar: Der Stand kommt beim nächsten Abgleich an.
  websiteDown = true;
  const [c, fourth] = await sign('c');
  assert.equal(fourth.ok, false);
  assert.match(fourth.error, /Website-Zahlstatus/);
  assert.equal(shown(c), undefined);
  websiteDown = false;
  await sync();
  assert.equal(shown(c).state, 'open');
  assert.match(shown(c).url, /^https:\/\/buy\.stripe\.com\//);
  // 5. Widerruf: Rechnung storniert, Link abgeschaltet, Website zeigt „storniert“.
  c.withdrawn = true;
  await sync();
  await sync();
  assert.equal(invoiceFor(c).status, 'cancelled');
  assert.equal(shown(c).state, 'cancelled');
  assert.equal(shown(c).url, null);
  await services.afterMutation();
  assert.equal(links.get(linkFor(invoiceFor(c)).linkId).active, false, 'Stripe-Link nach der Stornierung aus');
  // 6. Ohne Stripe-Link verschickt heißt auch: keine Buchung von selbst.
  assert.equal(settings.get('delivery/auto-book/' + invoiceFor(b).id), null);
  console.log('PASS contract-stripe-deposit');
} finally {
  close();
}
