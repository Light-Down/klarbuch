// Marke „True Love“: Einrichtung mit übernommenem Zugang, Rechnungen, Mails und Bezahllinks im eigenen Design, Sicherung.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { invoiceHtml } from '../server/invoices/html.ts';
import { shrinkLogo } from '../server/invoices/logo.ts';
import { emailContent } from '../server/invoices/mail.ts';
import { sha } from '../server/store/storage.ts';
import { formData, klarbuch, memoryVault, root } from './fixtures/klarbuch.mjs';
import { day, invoicing, item, keepPdf, sender } from './fixtures/rechnungen.mjs';

const vault = memoryVault(), password = 'fixture-private-password', key = 'rk_test_' + 'a'.repeat(32), account = 'acct_fixture';
const messages = [], prices = [], links = new Map();
let verifyFail = false;
const transportFactory = ({ auth, requireTLS }) => ({
  async verify() {
    assert.deepEqual([auth.pass, requireTLS], [password, true]);
    if (verifyFail) throw Error(password);
  },
  sendMail: async message => (messages.push(message), { accepted: message.envelope.to }),
  close() {},
});
const stripe = {
  '/v1/account': () => ({ id: account }), '/v1/balance': () => ({ livemode: false }),
  '/v1/checkout/sessions': () => ({ object: 'list', data: [], has_more: false }), '/v1/products': () => ({ id: 'prod_fixture' }),
  '/v1/prices': form => (prices.push(Number(form.get('unit_amount'))), { id: 'price_fixture' }),
  '/v1/payment_links': () => {
    const id = 'plink_fixture' + (links.size + 1), link = { id, url: 'https://buy.stripe.com/test_fixture' + (links.size + 1), livemode: false, active: true };
    links.set(id, link);
    return link;
  },
};
const fetchImpl = async (url, { body }) => {
  const { pathname } = new URL(url);
  return Response.json(stripe[pathname]?.(new URLSearchParams(body)) ?? links.get(pathname.split('/').at(-1)) ?? assert.fail(pathname));
};
const options = {
  deliveryOptions: { vault, transportFactory },
  paymentLinkOptions: {
    credentials: { get: async () => key, set: async () => {} }, readCredentials: { get: async () => ({ account, key }) }, fetchImpl, cliEnabled: false,
  },
};
const book = klarbuch({ name: 'true-love', ...options }), { services, settings } = book;
const main = klarbuch({ name: 'true-love-main', ...options, environment: { id: 'main', testing: false } });
const hashOfMain = () => sha(JSON.stringify(main.store.read())), mainHash = hashOfMain();
const { api, local, issue, pay, preview, deliver, issuedPdf } = invoicing(() => book);
try {
  await api('sender', sender);
  const smtp = user => ({ host: 'smtp.example.org', port: 465, user }), save = values => local('invoice-profiles', values);
  const source = (await save({
    name: 'Matchmaker', from: 'source@example.org', color: '#dc2626', invoiceDesign: 'matchmaker-v1', smtp: smtp('source@example.org'), password,
  })).profile;
  const storedSource = () => JSON.stringify(settings.get('delivery/profile/' + source.id)), sourceBefore = storedSource();
  const logo = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'tests/fixtures/true-love-logo.png')).toString('base64');
  const input = {
    name: 'True Love · Hochzeitsfotografie', from: 'wedding@example.org', replyTo: 'wedding@example.org', color: '#d50032',
    invoiceDesign: 'true-love-v1', logo, smtp: smtp('wedding@example.org'), reusePasswordFromProfileId: source.id,
    invoiceIntro: 'Vielen Dank für euer Vertrauen. Hier findet ihr eure Rechnung für die vereinbarte Hochzeitsbegleitung.',
    invoiceClosing: 'Bei Fragen zu eurer Rechnung bin ich gern für euch da.\nLiebe Grüße\nErika',
  };
  const { profile, passwordConfigured } = await save(input), saved = async () => (await local('invoice-profiles')).profiles.find(p => p.id === profile.id);
  assert.equal(passwordConfigured, true);
  assert.equal((await save(input)).profile.id, profile.id, 'erneutes Einrichten nimmt dieselbe Marke');
  assert.equal((await local('invoice-profiles')).profiles.length, 2);
  const context = sha(JSON.stringify([input.from, input.smtp.host, input.smtp.port, input.smtp.user])), secret = JSON.parse(await vault.get(profile.id));
  assert.deepEqual([secret.context, secret.password], [context, password]);
  await assert.rejects(() => save({ ...input, password }), /entweder/);
  await assert.rejects(() => save({ ...input, smtp: { ...input.smtp, host: 'other.example.org' } }), /denselben/);
  await assert.rejects(() => save({ ...input, reusePasswordFromProfileId: 'missing' }), /denselben/);
  await assert.rejects(() => local('invoice-profiles', input, { headers: { Origin: 'http://evil.example.org' } }), /nicht akzeptiert/);
  await assert.rejects(() => main.api('/api/local/invoice-profiles', input), /Nur in der Testumgebung/);

  const verify = () => local('invoice-profiles/' + profile.id + '/verify', {}), state = async () => (await saved()).smtpStatus.state;
  await verify();
  assert.equal(await state(), 'verified');
  verifyFail = true;
  await assert.rejects(verify, /SMTP-Anmeldung fehlgeschlagen/);
  assert.equal(await state(), 'failed');
  verifyFail = false;
  await verify();
  assert.equal(messages.length, 0, 'Prüfen verschickt nichts');

  await local('stripe/links/connect', { key });
  const items = [item('Hochzeitsbegleitung · 8 Stunden inkl. Bildbearbeitung', 34900, 'Paket')];
  const data = {
    sender: 'spoof', address: 'spoof', taxId: 'spoof', iban: '', email: 'spoof@example.org', customer: 'Testpaar',
    customerAddress: 'Paarstraße 2\n60311 Frankfurt', date: day, serviceDate: day, dueDate: day, intro: profile.invoiceIntro,
    note: profile.invoiceClosing, profileId: profile.id, customerEmail: 'recipient@example.org', items,
  };
  let advance;
  const cases = {
    standard: () => data, final: () => ({ ...data, advanceIds: [advance.id] }),
    advance: () => ({
      ...data, items: [item('Anzahlung für die vereinbarte Hochzeitsbegleitung', 10470)],
      advanceBasis: { items, mode: 'percent', value: 30, total: 34900, amount: 10470 },
    }),
  };
  for (const kind of ['standard', 'advance', 'final']) {
    const row = await issue(cases[kind](), kind), frozen = JSON.parse(row.data), html = invoiceHtml(row);
    await services.reconcile();
    assert.deepEqual([frozen.sender, frozen.brandSnapshot.invoiceDesign], [sender.sender, 'true-love-v1']);
    assert.equal(frozen.brandSnapshot.logo, shrinkLogo(logo), 'Rechnung friert das beim Speichern verkleinerte Logo ein');
    assert.match(html, /Georgia/);
    assert.match(html, /#d50032/);
    assert.ok(html.indexOf('Zahlungsinformationen') > html.indexOf('Gesamtbetrag'));
    assert.ok(html.lastIndexOf('Steuerbefreiung') > html.indexOf(profile.invoiceClosing.split('\n')[0]));
    const pdf = fs.readFileSync(issuedPdf(row.id));
    assert.match(pdf.toString('latin1'), /\/Width 600\b/);
    keepPdf('true-love-' + kind, pdf);
    for (const mode of ['pdf-email', 'stripe-email']) {
      const text = 'Hallo ihr beiden,\n\nEigener Text bleibt erhalten.';
      const shown = await preview(row.id, { profileId: profile.id, to: data.customerEmail, subject: 'Test · ' + kind, text, mode });
      for (const part of [/#f7f5f2/, /Georgia/, /Eigener Text bleibt erhalten/]) assert.match(shown.html, part);
      assert.equal(!!shown.linkUrl, mode === 'stripe-email');
      assert.equal((await deliver(row.id, shown.token)).state, 'sent');
      const { envelope, raw } = messages.at(-1);
      assert.equal(envelope.from, input.from);
      assert.match(raw.toString(), /application\/pdf/);
      assert.ok(!raw.includes(Buffer.from(password)));
    }
    if (kind === 'advance') await pay((advance = row).id, 10470);
    if (kind === 'final') assert.deepEqual([row.remaining, prices.at(-1)], [24430, 24430]);
    const confirmation = emailContent({
      row, profile, subject: 'Zahlung bestätigt', text: 'Vielen Dank', confirmation: { amount: kind === 'final' ? 24430 : row.total },
    });
    assert.match(confirmation.html, /Zahlungsbestätigung/);
    assert.match(confirmation.html, /#f7f5f2/);
  }
  assert.equal(messages.length, 6);
  assert.equal(storedSource(), sourceBefore, 'die andere Marke bleibt unverändert');

  const backup = fs.readFileSync((await services.backup('True Love Test')).path);
  assert.ok(!backup.includes(Buffer.from(password)));
  const { token } = await local('restore/preview', formData({}, new File([backup], 'backup.zip')));
  await local('restore/confirm', { token });
  const restored = await saved();
  assert.equal(restored.logo, shrinkLogo(logo));
  assert.equal(restored.passwordConfigured, true);
  assert.equal(hashOfMain(), mainHash);
  console.log('PASS: True Love idempotent profile setup, server-only Keychain credential reuse guards, no-email SMTP verification/status, six branded mail/PDF variants, original PNG and frozen legal/brand data, correct final rest link, backup restore and unchanged Matchmaker/main');
} finally {
  book.close();
  main.close();
}
