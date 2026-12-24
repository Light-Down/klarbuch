// Der ganze Weg einer Rechnung: Marke, Vorschau, Ausstellen, Versand, Bezahllink, Zahlung, Gebühren, Schlussrechnung,
// Drive-Ausfall und Sicherung. Läuft als Testumgebung mit Stripe-Sandbox und mit --live wie die Buchhaltung.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PaymentLinkClient, verifyWebhook } from '../server/crm/payment-links.ts';
import { facturXFor } from '../server/invoices/einvoice.ts';
import { validateLogo } from '../server/invoices/profiles.ts';
import { sha } from '../server/store/storage.ts';
import { readZip } from '../server/store/zip-read.ts';
import { formData, klarbuch, memoryVault, tempDir } from './fixtures/klarbuch.mjs';
import { day, invoicing, item } from './fixtures/rechnungen.mjs';

const testing = !process.argv.includes('--live'), temp = tempDir('delivery'), driveRoot = path.join(temp, 'drive'), account = 'acct_fixture';
const secret = 'fixture-password', key = (testing ? 'rk_test_' : 'rk_live_') + 'a'.repeat(32), sessionPrefix = testing ? 'cs_test_' : 'cs_live_';

// Stripe im Speicher: posts sammelt, was angelegt wurde.
const posts = [], sessions = [], links = new Map();
let transaction = null, linkCount = 0;
const list = data => ({ object: 'list', data, has_more: false }), last = pathname => pathname.split('/').at(-1);
const stripeGet = {
  '/v1/account': () => ({ id: account }), '/v1/balance': () => ({ livemode: !testing }),
  '/v1/checkout/sessions': query => list(sessions.filter(s => s.payment_link === query.get('payment_link'))),
  '/v1/balance_transactions': () => list(transaction ? [transaction] : []),
};
function stripePost(p) {
  if (p === '/v1/products') return { id: 'prod_fixture' };
  if (p === '/v1/prices') return { id: 'price_fixture' };
  if (p === '/v1/payment_links') {
    const name = 'fixture' + ++linkCount, id = 'plink_' + name, url = 'https://buy.stripe.com/' + (testing ? 'test_' : '') + name;
    links.set(id, { id, url, livemode: !testing, active: true });
    return links.get(id);
  }
  if (p.startsWith('/v1/payment_links/')) {
    links.set(last(p), { ...links.get(last(p)), active: false });
    return links.get(last(p));
  }
  return p.endsWith('/expire') ? Object.assign(sessions.find(s => p.includes(s.id)), { status: 'expired' }) : assert.fail(p);
}
const fetchImpl = async (url, { method, body }) => {
  const { pathname, searchParams } = new URL(url);
  if (method === 'GET') return Response.json(stripeGet[pathname]?.(searchParams) ?? links.get(last(pathname)) ?? assert.fail(pathname));
  posts.push({ p: pathname, form: Object.fromEntries(new URLSearchParams(body)) });
  return Response.json(stripePost(pathname));
};
// Shell-Wrapper statt '#!'+process.execPath: Ein Shebang darf keine Leerzeichen enthalten (z. B. "Application Support").
const cliPath = path.join(temp, 'stripe-fixture'), quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
fs.writeFileSync(cliPath + '.cjs', `if (process.argv.includes('--print-secret')) process.stdout.write('whsec_fixture\\n');
else { process.stdout.write('Ready!\\n'); process.once('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000); }`, { mode: 0o600 });
fs.writeFileSync(cliPath, '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(cliPath + '.cjs') + ' "$@"\n', { mode: 0o700 });

// Mailserver im Speicher: Jede Mail hat die Archivkopie, eine PDF und kein Passwort.
const mails = [], smtpOptions = [];
let failVerify = false, unclear = false;
const transportFactory = options => {
  smtpOptions.push(options);
  return {
    async verify() { if (failVerify) throw Error('sensitive'); },
    async sendMail({ raw, envelope }) {
      const mail = raw.toString();
      mails.push(mail);
      assert.ok(envelope.to.includes('info@example.com'));
      assert.doesNotMatch(mail, /^Bcc:|info@example\.com/im);
      assert.match(mail, /Content-Type: application\/pdf/);
      assert.equal(mail.includes('TESTUMGEBUNG'), testing);
      assert.ok(!mail.includes(secret));
      if (unclear) throw Object.assign(Error('do not expose ' + secret), { code: 'ETIMEDOUT' });
      return { accepted: envelope.to, messageId: '<fixture@local>' };
    },
    close() {},
  };
};
const readCredentials = { get: async () => ({ account, key }) };
const options = {
  deliveryOptions: { vault: memoryVault(), transportFactory }, stripeOptions: { credentials: readCredentials, fetchImpl },
  paymentLinkOptions: { credentials: { get: async () => key, set: async () => {} }, readCredentials, fetchImpl, cliEnabled: true, cliPath },
};
const open = () => klarbuch({ ...options, temp, driveRoot, environment: { id: testing ? 'test' : 'main', testing } });
let book = open();
const main = klarbuch({ ...options, name: 'delivery-main', environment: { id: 'main', testing: false } });
const hashOfMain = () => sha(JSON.stringify(main.store.read())), mainHash = hashOfMain();
const { api, local, draft, issue, pay, preview, deliver, issuedPdf } = invoicing(() => book);
const data = () => book.store.read(), hash = file => sha(fs.readFileSync(file)), parsed = row => JSON.parse(row.data);
const invoiceRow = async id => (await api('invoices')).find(row => row.id === id);
const eInvoice = (id, pdf) => sha(facturXFor(data().invoices.find(row => row.id === id), pdf));
const outbox = () => book.settings.list('delivery/outbox/'), linkStates = async () => (await local('stripe/links/status')).payments;
try {
  await api('sender', { sender: 'Legal Company', address: 'Legalstraße 1', taxId: 'TEST', iban: '', email: 'legal@example.de' });
  const saveBrand = values => local('invoice-profiles', values);
  const { profile, passwordConfigured } = await saveBrand({
    name: 'Brand A', from: 'a@example.de', replyTo: 'reply@example.de', color: '#315f54', text: 'Hallo <Kunde>,\nDanke!',
    invoiceDesign: 'matchmaker-v1', invoiceIntro: 'Danke für dein Vertrauen.', invoiceClosing: 'Viele Grüße',
    logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j42kAAAAASUVORK5CYII=',
    products: [{
      id: 'package-fixture', name: 'Essential Match', description: '45 Minuten Foto-Walk, 5 bearbeitete Fotos, 1 Outfit', unit: 'Paket', price: 19900,
    }],
    smtp: { host: 'smtp.example.de', port: 587, user: 'a@example.de' }, password: secret,
  });
  assert.equal(passwordConfigured, true);
  assert.ok(!JSON.stringify(await local('invoice-profiles')).includes(secret));
  assert.equal(profile.products[0].price, 19900);
  assert.match(profile.products[0].description, /Essential Match/);
  await assert.rejects(() => saveBrand({ ...profile, from: 'a@example.de\r\nBcc: evil@example.de' }), /einzeiligen/);
  assert.throws(() => validateLogo('data:image/svg+xml;base64,PHN2Zz4='));

  // Vorschau und Ausstellen: Der Absender kommt aus den Einstellungen, die Marke wird eingefroren.
  const invoice = {
    sender: 'Spoof', address: 'Spoof', taxId: 'Spoof', iban: '', email: 'spoof@example.de', customer: 'Sandboxkunde',
    customerAddress: 'Teststraße 2', date: day, serviceDate: day, dueDate: day, note: 'Viele Grüße', intro: 'Danke für dein Vertrauen.',
    items: [item('Testleistung', 10000)], advanceIds: [], profileId: profile.id, customerEmail: 'client@example.de',
  };
  const before = JSON.stringify(data()), { html } = await local('invoice-preview', { data: invoice, kind: 'standard' });
  for (const part of [/ENTWURF/, /Leistender Unternehmer/, /Danke für dein Vertrauen/]) assert.match(html, part);
  assert.equal(JSON.stringify(data()), before, 'Vorschau legt weder Rechnung noch Nummer an');
  const row = await issue(invoice), { id } = row, frozen = parsed(row);
  assert.deepEqual([frozen.sender, frozen.brandSnapshot.name, frozen.brandSnapshot.invoiceDesign], ['Legal Company', 'Brand A', 'matchmaker-v1']);
  await book.services.reconcile();
  const original = issuedPdf(id), originalHash = hash(original);
  assert.equal(data().entries.length, 0, 'Ausstellen bucht keine Einnahme');

  // Alte PDF neu darstellen: Das Original bleibt, die korrigierte Fassung kommt daneben.
  const meta = JSON.parse(fs.readFileSync(original + '.json', 'utf8')), rows = JSON.stringify(data().invoices);
  assert.equal(meta.rendererVersion, 3);
  fs.writeFileSync(original + '.json', JSON.stringify({ ...meta, rendererVersion: 1 }));
  assert.equal((await local(`invoices/${id}/pdf-display`)).repairAvailable, true);
  await local(`invoices/${id}/pdf-display`, {});
  const display = book.settings.get('delivery/pdf-display/' + id), corrected = fs.readFileSync(path.join(book.store.state, 'issued', display.file));
  assert.equal(hash(original), originalHash);
  assert.equal(JSON.stringify(data().invoices), rows);
  assert.match(corrected.toString('latin1'), /\/Width 1\b/, 'das Logo ist ein Bild, nicht das Zeichen für ein fehlendes');
  await local(`invoices/${id}/pdf-display`, {});
  assert.equal(book.settings.get('delivery/pdf-display/' + id).file, display.file, 'zweites Mal ändert nichts');
  await saveBrand({ ...profile, name: 'Brand B', color: '#442277', password: '' });
  await book.services.reconcile();
  assert.equal(hash(original), originalHash);
  assert.equal(parsed(await invoiceRow(id)).brandSnapshot.name, 'Brand A');

  // Versand: nur mit Bestätigung, je Vorschau einmal, dieselbe Rechnung nur mit ausdrücklichem resend erneut.
  const prepare = () => preview(id, {
    profileId: profile.id, to: 'any-recipient@example.org', subject: 'Testrechnung', text: 'Hallo <script>alert(1)</script>\nDanke', includeLink: false,
  });
  const sendNew = async () => deliver(id, (await prepare()).token);
  const first = await prepare();
  assert.match(first.html, /&lt;script&gt;/);
  assert.ok(!first.html.includes('<script>'));
  assert.deepEqual([first.html.includes('TESTUMGEBUNG'), first.subject.startsWith('[TEST]')], [testing, testing]);
  assert.equal(first.to, 'any-recipient@example.org');
  assert.equal(first.pdfHash, eInvoice(id, corrected), 'Anhang ist die korrigierte Fassung mit E-Rechnung');
  await assert.rejects(() => local(`invoices/${id}/delivery/send`, { token: first.token }), /ausdrücklich/);
  assert.equal((await deliver(id, first.token)).state, 'sent');
  await deliver(id, first.token);
  assert.equal(mails.length, 1, 'zweimal gesendet, eine Mail');
  assert.equal(data().entries.length, 0);
  assert.equal(smtpOptions[0].requireTLS, true);
  assert.equal(smtpOptions[0].tls.rejectUnauthorized, true);
  // Doppelversand-Schutz (Handy: zweiter Druck nach Neuladen = neue Vorschau).
  const again = await prepare();
  assert.equal(again.recentDelivery?.state, 'sent', 'Vorschau warnt vor dem letzten Versand');
  const refused = await book.send(`/api/local/invoices/${id}/delivery/send`, { token: again.token, confirm: true }), answer = await refused.json();
  assert.deepEqual([refused.status, answer.duplicate.state, mails.length], [409, 'sent', 1]);
  assert.match(answer.error, /nichts erneut verschickt/);
  const tokens = [(await prepare()).token, (await prepare()).token];
  const both = await Promise.allSettled(tokens.map(token => deliver(id, token)));
  assert.equal(both.filter(x => x.status === 'fulfilled').length, 1, 'zwei gleichzeitig: nur einer geht hinaus');
  assert.equal(mails.length, 2);

  failVerify = true;
  assert.equal((await sendNew()).state, 'failed');
  assert.equal(mails.length, 2);
  failVerify = false;
  unclear = true;
  const { token } = await prepare(), lost = await deliver(id, token);
  assert.equal(lost.state, 'unknown');
  assert.ok(!lost.error.includes(secret));
  await assert.rejects(() => deliver(id, token), /bereits versucht/);
  const beforeRestart = mails.length;
  book.close();
  book = open();
  assert.equal(mails.length, beforeRestart, 'ein Neustart verschickt nichts');
  unclear = false;
  const stale = await prepare();
  await saveBrand({ ...profile, name: 'Changed' });
  await assert.rejects(() => deliver(id, stale.token), /geändert/);
  await saveBrand(profile);

  // Bezahllink: einmal angelegt, danach wiederverwendet. Lesewege ändern nichts.
  await local('stripe/links/connect', { key });
  const payLink = async invoiceId => (await local(`invoices/${invoiceId}/payment-link`, {})), link = await payLink(id), linkPosts = posts.length;
  assert.equal((await payLink(id)).linkId, link.linkId);
  assert.equal(posts.length, linkPosts);
  const unchanged = JSON.stringify(data()), shown = (await local(`invoices/${id}/payment-link`)).link;
  assert.deepEqual([shown.url, shown.amount], [link.url, link.amount]);
  assert.deepEqual(Object.keys(shown).sort(), ['amount', 'created', 'url'], 'nur Adresse, Betrag und Datum');
  assert.deepEqual(await local('invoices/unbekannt/payment-link'), { configured: true, link: null });
  const download = await book.send(`/api/local/invoices/${id}/e-invoice`);
  assert.deepEqual([download.status, download.headers.get('Content-Type')], [200, 'application/pdf']);
  assert.equal(sha(Buffer.from(await download.arrayBuffer())), eInvoice(id, corrected), 'E-Rechnung zum Herunterladen = Anhang beim Versand');
  assert.equal(JSON.stringify(data()), unchanged);
  const { form } = posts.find(post => post.p === '/v1/payment_links');
  assert.equal(form['invoice_creation[enabled]'], 'false');
  assert.equal(form['restrictions[completed_sessions][limit]'], '1');
  assert.ok(!('payment_method_types' in form));
  assert.equal(form['payment_intent_data[metadata][klarbuch_invoice_id]'], id);

  // Zahlung über Stripe: Die Bestätigung geht einmal an den Empfänger der Rechnung, gebucht wird erst nach dem Import.
  assert.equal(book.settings.list('delivery/confirmation-target/').length, 0);
  const withLink = await preview(id, {
    profileId: profile.id, to: 'payment-recipient@example.org', subject: 'Testrechnung', text: 'Bitte testen', mode: 'stripe-email',
  });
  assert.equal(withLink.automaticConfirmation, true);
  await deliver(id, withLink.token);
  const beforePayment = mails.length, metadata = { klarbuch_invoice_id: id }, sync = () => local('stripe/sync', {});
  const session = {
    id: sessionPrefix + 'fixture', object: 'checkout.session', livemode: !testing, payment_link: link.linkId, currency: 'eur', amount_total: 10000,
    metadata, status: 'complete', payment_status: 'unpaid', payment_intent: { id: 'pi_fixture', livemode: !testing, status: 'processing' },
  };
  const synced = async (state, sent, reason) => {
    await sync();
    assert.equal((await linkStates())[0].state, state);
    assert.equal(mails.length, beforePayment + sent, reason);
  };
  sessions.push(session);
  await synced('pending', 0, 'laufende Zahlung schickt nichts');
  await assert.rejects(() => payLink(id), /verzögerte/);
  const balance = {
    id: 'txn_fixture', object: 'balance_transaction', created: Math.floor(Date.now() / 1000), currency: 'eur', amount: 10000, fee: 300, net: 9700, type: 'charge',
  };
  const charge = {
    id: 'ch_fixture', object: 'charge', livemode: !testing, paid: true, status: 'succeeded', currency: 'eur', amount: 10000, metadata, balance_transaction: null,
  };
  session.payment_status = 'paid';
  session.payment_intent = { id: 'pi_fixture', status: 'succeeded', livemode: !testing, latest_charge: charge };
  await synced('pending_balance', 1, 'bestätigte Zahlung schickt die Bestätigung, auch wenn das Guthaben noch aussteht');
  const confirmation = outbox().find(x => x.mode === 'payment-confirmation');
  assert.deepEqual([confirmation.to, confirmation.state, confirmation.account], ['payment-recipient@example.org', 'sent', account]);
  assert.ok(!mails.at(-1).includes('Testzahlung mit Stripe'));
  charge.balance_transaction = balance;
  transaction = { ...balance, source: charge };
  await synced('ready', 1, 'dieselbe Zahlung schickt nichts noch einmal');
  assert.equal(data().entries.length, 0, 'auch eine geprüfte Zahlung wartet auf den Import');

  // Webhook: nur mit gültiger, frischer Signatur, je Ereignis einmal.
  const sign = (bytes, t) => 't=' + t + ',v1=' + createHmac('sha256', 'whsec_fixture').update(t + '.').update(bytes).digest('hex');
  const event = Buffer.from(JSON.stringify({ id: 'evt_fixture', livemode: !testing, type: 'checkout.session.completed', data: { object: session } }));
  const signature = sign(event, Math.floor(Date.now() / 1000)), check = (bytes, at = Date.now()) => verifyWebhook(bytes, signature, 'whsec_fixture', at, testing);
  const webhook = headers => book.services.route(new Request(book.origin + '/api/local/stripe/webhook', { method: 'POST', headers, body: event }));
  assert.equal((await webhook({ 'Stripe-Signature': signature })).status, 200);
  assert.equal((await (await webhook({ 'Stripe-Signature': signature })).json()).duplicate, true);
  await assert.rejects(() => webhook(), /Signatur/);
  assert.equal(check(event).id, 'evt_fixture');
  assert.throws(() => check(Buffer.from('tampered')), /ungültig/);
  assert.throws(() => check(event, Date.now() + 600000), /abgelaufen/);
  assert.throws(() => new PaymentLinkClient((testing ? 'rk_live_' : 'rk_test_') + 'a'.repeat(32), fetch, testing), /Live/);

  // Import: Brutto als Einnahme, Gebühr als Ausgabe mit eigenem, unveränderlichem Beleg.
  const importable = () => local('stripe/preview', { from: day, to: day }), toImport = await importable();
  assert.equal(toImport.rows[0].invoiceId, id);
  await local('stripe/confirm', { token: toImport.token, items: [{ id: balance.id, invoiceId: id }] });
  const sum = type => data().entries.filter(entry => entry.type === type).reduce((total, entry) => total + entry.amount, 0);
  assert.deepEqual([sum('income'), sum('expense')], [10000, 300]);
  const feeEntry = () => data().entries.find(entry => entry.type === 'expense' && entry.category === 'Zahlungsgebühren'), fee = feeEntry();
  const feeFile = () => fs.readFileSync(book.store.filePath(fee.file_key)), feeHash = sha(feeFile());
  assert.equal(feeFile().subarray(0, 5).toString(), '%PDF-');
  await book.services.afterMutation();
  assert.equal(sha(feeFile()), feeHash);
  const journalKey = (testing ? 'stripe-sandbox/import/' : 'stripe-live/import/') + account + '/' + balance.id, { transaction: _, ...journal } = book.settings.get(journalKey);
  book.settings.set(journalKey, journal);
  book.db.prepare('UPDATE entries SET file_key=NULL,file_name=NULL WHERE id=?').run(fee.id);
  await book.services.afterMutation();
  assert.equal(feeEntry().file_key, fee.file_key, 'alter Gebührenbeleg wird nachgetragen');
  assert.equal(sha(feeFile()), feeHash);
  assert.equal((await invoiceRow(id)).remaining, 0);
  await sync();
  assert.equal((await linkStates())[0].state, 'imported');
  assert.equal(links.get(link.linkId).active, false);
  assert.equal((await importable()).rows[0].alreadyImported, true);

  // Teilzahlung und Storno schalten den alten Bezahllink ab.
  const partial = await issue({ ...invoice, customer: 'Teilzahlung Testkunde' });
  let partialLink = await payLink(partial.id);
  const openSession = {
    ...session, id: sessionPrefix + 'partial', payment_link: partialLink.linkId, status: 'open', payment_status: 'unpaid', payment_intent: null,
    metadata: { klarbuch_invoice_id: partial.id },
  };
  sessions.push(openSession);
  await pay(partial.id, 4000);
  await book.services.afterMutation();
  assert.equal(links.get(partialLink.linkId).active, false);
  assert.equal(openSession.status, 'expired');
  partialLink = await payLink(partial.id);
  assert.equal(partialLink.amount, 6000);
  await api(`invoices/${partial.id}/cancel`, { date: day, reason: 'Test-Storno' });
  await book.services.afterMutation();
  assert.equal(links.get(partialLink.linkId).active, false);

  // Anzahlung, bestätigte Zahlung, Schlussrechnung: 349 € mit 30 % sind 104,70 €, es bleiben 244,30 €.
  const items = [item('Foto-Walk Match-Magnet', 34900, 'Paket')], basis = { items, mode: 'percent', value: 30, total: 34900, amount: 10470 };
  const advance = { ...invoice, customer: 'Anzahlung Testkunde', items: [item('Anzahlung für den Foto-Walk', 10470)], advanceBasis: basis };
  const finalDraft = advanceId => local(`invoices/${advanceId}/final-draft`, {}), self = { profileId: profile.id, to: 'self@example.org' };
  const depositDraft = await draft(advance, 'advance');
  assert.equal(depositDraft.total, 10470);
  assert.equal(parsed(depositDraft).advanceBasis.total, 34900);
  await assert.rejects(() => draft({ ...advance, advanceBasis: { items, mode: 'percent', value: 101 } }, 'advance'), /Anzahlung/);
  await assert.rejects(() => finalDraft(depositDraft.id), /bestätigte Anzahlung/);
  const deposit = await api(`invoices/${depositDraft.id}/issue`, {});
  await book.services.reconcile();
  /** Beide Versandwege: passender Titel, Link nur bei Stripe, und der Anhang ist genau die abgelegte PDF als E-Rechnung. */
  async function sendBoth(invoiceId, title) {
    for (const mode of ['pdf-email', 'stripe-email']) {
      const mail = await preview(invoiceId, { ...self, mode });
      assert.match(mail.subject, new RegExp(title));
      assert.match(mail.html, new RegExp(title));
      assert.deepEqual([!!mail.linkUrl, mail.mode], [mode === 'stripe-email', mode]);
      assert.equal(mail.pdfHash, eInvoice(invoiceId, fs.readFileSync(issuedPdf(invoiceId))));
      assert.equal((await deliver(invoiceId, mail.token)).state, 'sent');
      const attached = mails.at(-1).match(/Content-Type: application\/pdf[\s\S]*?\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/);
      assert.equal(sha(Buffer.from(attached[1].replace(/\s/g, ''), 'base64')), mail.pdfHash);
    }
  }
  await sendBoth(deposit.id, 'Anzahlungsrechnung');
  const depositPosts = posts.length;
  await preview(deposit.id, { ...self, mode: 'stripe-email' });
  assert.equal(posts.length, depositPosts, 'vorhandener Bezahllink wird wiederverwendet');
  const receipt = randomUUID();
  await pay(deposit.id, 10470, receipt);
  await pay(deposit.id, 10470, receipt);
  const { draft: finalRow } = await finalDraft(deposit.id);
  assert.deepEqual([finalRow.total, finalRow.remaining, parsed(finalRow).items.map(x => x.price)], [34900, 24430, [34900]]);
  assert.equal((await finalDraft(deposit.id)).draft.id, finalRow.id);
  await api(`invoices/${finalRow.id}/issue`, {});
  await sendBoth(finalRow.id, 'Schlussrechnung');
  assert.equal((await payLink(finalRow.id)).amount, 24430);
  assert.equal((await finalDraft(deposit.id)).draft.id, finalRow.id, 'auch die ausgestellte Schlussrechnung wird wiedergefunden');
  const custom = await preview(finalRow.id, { ...self, mode: 'pdf-email', text: 'Mein eigener Nachrichtentext', subject: 'Mein eigener Betreff' });
  for (const part of [/Mein eigener Nachrichtentext/, /349,00/, /104,70/, /244,30/]) assert.match(custom.html, part);
  assert.equal(custom.subject, (testing ? '[TEST] ' : '') + 'Mein eigener Betreff');
  assert.ok(!custom.linkUrl);
  const standard = await issue({ ...invoice, customer: 'Versand Testkunde' });
  await sendBoth(standard.id, 'Rechnung');
  await assert.rejects(() => preview(standard.id, { ...self, mode: 'invalid' }), /Versandweg/);
  assert.equal((await draft({ ...advance, advanceBasis: { items, mode: 'euro', value: 10470 } }, 'advance')).total, 10470);

  const full = await issue({ ...advance, items: [item('Volle Anzahlung', 34900, 'Paket')], advanceBasis: { items, mode: 'percent', value: 100 } }, 'advance');
  await pay(full.id, 34900);
  const zero = await api(`invoices/${(await finalDraft(full.id)).draft.id}/issue`, {});
  assert.equal(zero.remaining, 0);
  await preview(zero.id, { ...self, mode: 'pdf-email' });
  await assert.rejects(() => preview(zero.id, { ...self, mode: 'stripe-email' }), /offenen Zahlbetrag|vollständig|bezahlt/);
  const legacy = await issue({ ...invoice, items: [item('Alte Anzahlung', 10000, 'Paket')] }, 'advance');
  await pay(legacy.id, 10000);
  assert.equal((await finalDraft(legacy.id)).needsBasis, true);

  // Drive-Ausfall: Versand geht weiter, die Kopien werden gemerkt und später genau nachgeholt.
  const drive = () => book.services.getStatus().driveArchive, offline = driveRoot + '-offline';
  await book.services.reconcile();
  assert.ok(drive().pending > 0);
  fs.mkdirSync(driveRoot);
  await book.services.retryDrivePdfs();
  assert.equal(drive().pending, 0);
  for (const copy of book.settings.list('archive/drive-pdf/')) assert.equal(hash(path.join(driveRoot, copy.relative)), copy.sha256);
  fs.renameSync(driveRoot, offline);
  fs.writeFileSync(driveRoot, 'offline');
  await book.services.retryDrivePdfs();
  assert.ok(drive().pending > 0);
  await sendBoth(standard.id, 'Rechnung');
  assert.equal(book.services.getStatus().archiveError, null);

  // Sicherung: mit Mails und offenen Kopien, ohne Zugänge. Nach dem Zurückspielen geht nichts erneut hinaus.
  const backup = fs.readFileSync((await book.services.backup('delivery test')).path), zip = readZip(backup), contents = Buffer.concat([...zip.values()]);
  assert.ok([...zip.keys()].some(name => name.includes('/Versand/') && name.endsWith('.eml')));
  for (const hidden of [secret, key]) assert.ok(!contents.includes(Buffer.from(hidden)));
  assert.equal(hash(original), originalHash);
  const settings = JSON.parse(zip.get('daten.json')).settings.filter(x => x.key.startsWith('archive/drive-pdf/'));
  assert.ok(settings.some(x => JSON.parse(x.value).state === 'pending'), 'offene Drive-Kopien sind in der Sicherung');
  const sent = outbox().find(x => x.state === 'sent' && x.invoiceId === id), restore = await local('restore/preview', formData({}, new File([backup], 'backup.zip')));
  await local('restore/confirm', { token: restore.token });
  assert.ok((await local(`invoices/${id}/delivery/history`)).history.some(x => x.id === sent.id && x.state === 'sent'));
  const beforeRepeat = mails.length;
  await deliver(id, sent.id);
  await sync();
  assert.equal(mails.length, beforeRepeat);
  assert.equal(sha(feeFile()), feeHash);
  const [restored] = (await local('invoice-profiles')).profiles;
  assert.deepEqual([restored.passwordConfigured, restored.products[0].price], [true, 19900]);
  assert.match(restored.emailTemplates.final.stripe, /Schlussrechnung/);
  assert.equal((await importable()).rows[0].alreadyImported, true);
  assert.equal(hash(path.join(book.store.state, 'issued', display.file)), display.sha256);
  assert.equal(hash(original), originalHash);
  assert.equal(parsed(await invoiceRow(deposit.id)).advanceBasis.amount, 10470);
  fs.rmSync(driveRoot);
  fs.renameSync(offline, driveRoot);
  await book.services.retryDrivePdfs();
  assert.equal(drive().pending, 0);

  // Die andere Umgebung kennt weder Marke noch Rechnung und bleibt unberührt.
  assert.equal((await main.send('/api/local/invoice-profiles')).status, 200);
  await assert.rejects(() => main.api(`/api/local/invoices/${id}/pdf-display`), /ausgestellte Rechnung/);
  await assert.rejects(() => main.api('/api/local/invoice-preview', { data: invoice }), /Markenprofil/);
  assert.equal(hashOfMain(), mainHash);
  console.log((testing ? 'SANDBOX' : 'LIVE FIXTURE') + ' PASS: Versand, Bezahllink, Zahlung mit Gebührenbeleg, Anzahlung und Schlussrechnung, Drive-Ausfall, Sicherung und getrennte Umgebungen');
} finally {
  book.close();
  main.close();
}
