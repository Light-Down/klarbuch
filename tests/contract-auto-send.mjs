// Anzahlungsrechnung nach einem Vertrag auf der Website: einmal ausgestellt, einmal an den Kunden gemailt (mit Kopie ins Archiv),
// nie für alte oder übernommene Verträge.
import assert from 'node:assert/strict';
import { berlinDate } from '../server/store/storage.ts';
import { klarbuch, tempDir } from './fixtures/klarbuch.mjs';
import { contract, outbox, pdfWithoutChrome, setUpBrand, website } from './fixtures/vertraege.mjs';

const temp = tempDir('autosend'), account = 'acct_fixture', key = 'rk_live_' + 'a'.repeat(32), post = outbox(), { mails, vault } = post;
pdfWithoutChrome(temp);
const site = website({
  config: { autoSendAdvance: true, autoSendSince: '2999-01-01T00:00:00Z' },
  elsewhere: async ({ pathname }) => {
    if (pathname === '/v1/account') return Response.json({ id: account });
    if (pathname === '/v1/balance') return Response.json({ livemode: true });
    if (['/v1/balance_transactions', '/v1/checkout/sessions'].includes(pathname)) return Response.json({ object: 'list', data: [], has_more: false });
    throw Error('unexpected request ' + pathname);
  },
});
const credentials = { get: async () => ({ account, key }) };
const { api, close, db, settings } = klarbuch({
  temp, origin: 'http://127.0.0.1:8787', environment: { id: 'main', testing: false }, deliveryOptions: post.options, contractSyncOptions: site.options,
  paymentLinkOptions: { credentials: { get: async () => key, set: async () => {} }, readCredentials: credentials, fetchImpl: site.fetch, cliEnabled: false },
  stripeOptions: { credentials, fetchImpl: site.fetch },
});
const sync = () => api('/api/local/contracts/sync', {}), record = item => settings.get('contract-sync/contract/' + item.id);
const invoiceFor = item => db.prepare('SELECT * FROM invoices WHERE id=?').get(record(item).invoiceId), auto = item => record(item).autoDelivery;
/** Neuer Vertrag auf der Website, danach ein Abgleich. */
async function sign(id, offer) {
  const item = contract(id, { package: offer });
  site.contracts.push(item);
  return [item, await sync()];
}
try {
  await setUpBrand(api);
  const savedSecrets = new Map(vault.values);
  // 1. Was vor dem Einschalten ankam, bleibt ein Entwurf.
  const [old] = await sign('a');
  assert.equal(invoiceFor(old).number, null);
  assert.equal(auto(old), undefined);
  await new Promise(resolve => setTimeout(resolve, 20));
  site.config.autoSendSince = new Date().toISOString();
  await sync();
  assert.equal(invoiceFor(old).number, null, 'alter Vertrag wird nie verschickt');
  assert.equal(mails.length, 0);
  // 2. Neuer Vertrag mit Anzahlung: genau einmal ausgestellt und mit PDF an den Kunden geschickt.
  const [fresh, first] = await sign('b'), invoice = invoiceFor(fresh);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.match(invoice.number, /^RE-\d{4}-/);
  assert.equal(invoice.total, 10470);
  assert.equal(mails.length, 1);
  const raw = mails[0].raw.toString();
  assert.deepEqual(mails[0].envelope.to.map(to => to.toLowerCase()).sort(), ['b@example.invalid', 'info@example.com']);
  assert.match(raw, /Content-Type: application\/pdf/);
  assert.match(raw, new RegExp(invoice.number));
  assert.doesNotMatch(raw, /TESTUMGEBUNG/);
  assert.equal(auto(fresh).state, 'sent');
  assert.equal(auto(fresh).number, invoice.number);
  await sync();
  await sync();
  assert.equal(mails.length, 1, 'nie zweimal verschickt');
  // 3. Ohne Anzahlung bleibt die Rechnung ein Entwurf.
  const [full] = await sign('c', { deposit_required: false });
  assert.equal(invoiceFor(full).number, null);
  assert.equal(mails.length, 1);
  // 4. Unklar, ob die Mail ankam: vermerkt und gemeldet, nie von selbst wiederholt.
  post.unclear = true;
  const [unclear, fourth] = await sign('d');
  assert.equal(fourth.ok, false);
  assert.match(fourth.error, /Automatischer Anzahlungsversand/);
  assert.equal(auto(unclear).state, 'unknown');
  post.unclear = false;
  await sync();
  assert.equal(mails.length, 1, 'unklarer Versand wird nicht wiederholt');
  // 5. Ohne SMTP-Passwort: vor dem Versand angehalten, keine Endlosschleife.
  vault.values.clear();
  const [blocked, fifth] = await sign('e'), previews = () => settings.list('delivery/outbox/').length, before = previews();
  assert.equal(fifth.ok, false);
  assert.equal(auto(blocked).state, 'blocked');
  await sync();
  assert.equal(previews(), before, 'nicht alle 15 Sekunden eine neue Vorschau');
  assert.equal(mails.length, 1);
  // 6. Absturz nach dem Vermerk „sending“: trotzdem keine zweite Mail.
  const [crashed] = await sign('f');
  settings.set('contract-sync/contract/' + crashed.id, { ...record(crashed), autoDelivery: { state: 'sending', token: 'x', at: new Date().toISOString() } });
  await sync();
  assert.equal(auto(crashed).state, 'sending');
  assert.equal(mails.length, 1);
  // 7. Ausgeschaltet wird nichts verschickt.
  site.config.autoSendAdvance = false;
  vault.values.clear();
  const [off] = await sign('1');
  assert.equal(invoiceFor(off).number, null);
  assert.equal(auto(off), undefined);
  // 8. Widerruf, erst ab dem Einschalten: Rechnung stornieren, Entwurf in den Papierkorb, einmal Bescheid geben.
  for (const [id, value] of savedSecrets) vault.values.set(id, value);
  site.config.autoSendAdvance = true;
  const [earlier] = await sign('2');
  earlier.withdrawn = true;
  await sync();
  site.config.autoWithdraw = true;
  await sync();
  assert.equal(record(earlier).withdrawal, undefined, 'Widerruf von vor dem Einschalten zählt nicht');
  const [paid] = await sign('3'), paidInvoice = invoiceFor(paid);
  assert.ok(paidInvoice.number);
  await api('/api/invoices/' + paidInvoice.id + '/pay', { date: berlinDate(), amount: paidInvoice.total, idempotencyKey: crypto.randomUUID() });
  fresh.withdrawn = full.withdrawn = paid.withdrawn = true;
  const eighth = await sync();
  assert.equal(eighth.ok, true, JSON.stringify(eighth));
  assert.equal(invoiceFor(fresh).status, 'cancelled');
  assert.ok(db.prepare("SELECT id FROM invoices WHERE parent_id=? AND kind='cancellation'").get(invoiceFor(fresh).id));
  assert.ok(JSON.parse(invoiceFor(full).data).draftDeletedAt, 'Entwurf im Papierkorb');
  assert.equal(invoiceFor(full).number, null);
  assert.equal(invoiceFor(paid).status, 'cancelled');
  const notices = mails.filter(mail => !mail.raw && mail.envelope.to.includes('inhaber@matchmaker-frankfurt.de'));
  const noticeFor = item => notices.find(mail => mail.subject.includes(item.reference)).text;
  assert.equal(notices.length, 3);
  assert.match(noticeFor(paid), /Bereits bezahlt: 104,70/);
  assert.match(noticeFor(paid), /zurücküberweisen/);
  assert.match(noticeFor(fresh), /storniert/);
  assert.equal(record(fresh).withdrawal.notified, true);
  const sent = mails.length;
  await sync();
  await sync();
  assert.equal(mails.length, sent, 'Widerruf nur einmal bearbeitet und gemeldet');
  assert.notEqual(invoiceFor(earlier).status, 'cancelled', 'früherer Widerruf unverändert');
  console.log('PASS contract-auto-send');
} finally {
  close();
}
