// Einstellungen, Anleitung und der Rahmen (Aktualisieren beim Öffnen, Zustand der Sicherung).
// Stripe, Postfach und Online-Abrechnung antworten im Browser mit erfundenen Daten: Es geht nie etwas nach draußen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chapterText, excerpt, parseGuide } from '../../web/src/screens/guide/guide.ts';
import { backupProblems, defaultTemplates, maskAccount, needsPassword, newBrand, onlineContracts, onlineWarnings, renameTemplates, shortTime, stripeAmount } from '../../web/src/screens/settings/logic.ts';
import { fitInto } from '../../web/src/screens/settings/logo.ts';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Regeln ohne Browser
assert.equal(maskAccount('acct_BEISPIEL1234567'), 'acct_…4567'); assert.equal(maskAccount('kurz'), 'kurz'); assert.equal(maskAccount(null), '');
assert.deepEqual(backupProblems({ backupError: null, archiveError: null, driveError: null, driveRoot: '/drive', driveArchive: { copied: 3, pending: 0 }, automations: { paymentConfirmations: [{ state: 'sent' }], feeEvidence: [{ state: 'attached' }] } }), []);
const problems = backupProblems({ backupError: 'Platte voll', archiveError: 'A', driveError: 'D', driveRoot: '/drive', driveArchive: { copied: 0, pending: 2 }, automations: { paymentConfirmations: [{ state: 'failed', error: 'X' }, { state: 'unknown' }], feeEvidence: [{ state: 'pending', error: 'Y' }, { state: 'pending', error: 'Y' }] } });
assert.equal(problems.length, 6);
assert.deepEqual(backupProblems({ backupError: null, archiveError: null, driveError: 'Nicht konfiguriert', driveRoot: null, driveArchive: { copied: 0, pending: 3 }, automations: {} }), [], 'ohne Drive-Ordner kein Fehler');
 assert.equal(problems[0].text, 'Platte voll'); assert.match(problems[3].text, /2 PDFs/); assert.match(problems[4].title, /\(2\)/); assert.equal(problems[5].text, 'Y');
const templates = defaultTemplates('Alt'); templates.final.pdf = 'Eigener Text';
const renamed = renameTemplates(templates, 'Alt', 'Neu'); assert.match(renamed.standard.pdf, /Viele Grüße\nNeu$/); assert.equal(renamed.final.pdf, 'Eigener Text'); assert.match(renamed.advance.stripe, /Anzahlungsrechnung.*Zahlungsbutton/s);
const formal = renameTemplates(templates, 'Alt', 'Alt', 'classic', 'olenberg-media-v1'); assert.match(formal.standard.pdf, /^Guten Tag,[\s\S]*finden Sie Ihre Rechnung/); assert.equal(formal.final.pdf, 'Eigener Text'); assert.deepEqual(renameTemplates(formal, 'Alt', 'Alt', 'olenberg-media-v1', 'classic'), templates);
const stored = { ...newBrand('a@example.com'), passwordConfigured: true, smtp: { host: 'smtp.example.com', port: 587, user: 'a@example.com' } };
assert.equal(needsPassword(stored, stored), false); assert.equal(needsPassword(stored, { ...stored, smtp: { ...stored.smtp, port: 465 } }), true); assert.equal(needsPassword({ ...stored, passwordConfigured: false }, { ...stored, from: 'b@example.com' }), false);
assert.equal(stripeAmount(1234, 'usd').replace(/\s/g, ' '), '12,34 $'); assert.equal(stripeAmount(1234, 'jpy').replace(/\s/g, ' '), '1.234 ¥');
assert.deepEqual(fitInto(1200, 300), { scale: .5, width: 600, height: 150 }); assert.deepEqual(fitInto(100, 900), { scale: 1 / 3, width: 33, height: 300 }); assert.equal(fitInto(300, 100).scale, 1);
assert.equal(shortTime('2026-12-22T08:05:00Z', new Date('2026-12-22T20:00:00Z')), 'Heute 09:05'); assert.equal(shortTime('2026-12-20T08:05:00Z', new Date('2026-12-22T20:00:00Z')), '20.12.2026');
const objects = [
  { key: 'online/object/contract/c1', id: 'c1', customer: { name: 'Nora Muster' }, reference: 'V-1', acceptedAt: 1766000000, localDocumentId: 'doc-1' },
  { key: 'online/object/invoice/i1', id: 'i1', contractId: 'c1', row: { number: 'RE-1', total: 10001, status: 'partial' } },
  { key: 'online/object/payment/p1', id: 'p1', invoiceId: 'i1', kind: 'receipt', method: 'stripe', date: '2026-12-01', amount: 5001, fee: 101 },
  { key: 'online/object/payment/p2', id: 'p2', invoiceId: 'i1', kind: 'refund', method: 'stripe', date: '2026-12-02', amount: 1000, fee: null },
  { key: 'online/object/delivery/d1', id: 'd1', invoiceId: 'i1', kind: 'billing_invoice', state: 'failed', includesPaymentLink: true },
  { key: 'online/object/dispute/x', id: 'x', reason: 'Zahlung beanstandet' }
];
const [contract] = onlineContracts(objects); assert.equal(contract.paid, 4001); assert.equal(contract.remaining, 6000); assert.equal(contract.deliveries[0].text, 'Anzahlungsrechnung: Versand fehlgeschlagen, mit Zahlungslink');
assert.deepEqual(onlineWarnings(objects, [{ message: 'Doppelt' }, {}]), ['Doppelt', 'Zuordnung prüfen', 'Zahlung beanstandet']);

const source = fs.readFileSync(path.join(root, 'Anleitung.txt'), 'utf8'), guide = parseGuide(source);
assert.equal(guide.chapters.filter(chapter => chapter.number).length, (source.match(/^\d+\. /gm) ?? []).length); assert.ok(guide.chapters.every(chapter => chapter.blocks.length)); assert.equal(guide.chapters.at(-1).blocks.at(-1).kind, 'links');
// Kein Wort geht verloren.
const words = text => text.replace(/[→\-\s,]+|dann|\d+\. /g, ''), shown = words([...guide.lead, ...[...guide.intro.map(block => ({ title: '', blocks: [block] })), ...guide.chapters].map(chapterText)].join(' '));
for (const line of source.split('\n').slice(1)) if (line.trim() && !line.startsWith('http')) assert.ok(shown.includes(words(line)), 'Anleitung: ' + line.slice(0, 80));
assert.equal(excerpt(guide.chapters[0], 'gibt es nicht'), null);

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const toast = (page, text) => page.locator('.toast', { hasText: text }).first().waitFor();
const json = body => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

await neuTest('Einstellungen: Übersicht, Absender, Grenzen, Marken', async ({ api, open, phone }) => {
  const page = await phone('settings'); await page.locator('.setting-ok, .setting-warn').first().waitFor(); await checkLayout(page);
  assert.equal(await page.locator('.setting').count(), 17);
  for (const target of ['bank', 'receipts', 'ki', 'history', 'assets', 'guide', 'invoices?nachtragen=1']) assert.equal(await page.locator(`main a[href="/neu/${target}"]`).count(), 1, target);

  // Absender: speichern, Rückfrage bei ungespeicherten Eingaben, Zurück.
  await page.getByRole('link', { name: /Absenderdaten/ }).click(); await page.getByLabel('Name oder Unternehmensname').waitFor(); assert.match(page.url(), /bereich=absender/); await checkLayout(page);
  assert.equal(await page.locator('.setting').count(), 0, 'am Handy nur die Unterseite');
  await page.getByLabel('Name oder Unternehmensname').fill('Erika Muster'); await page.getByRole('link', { name: 'Einstellungen', exact: true }).first().click();
  await page.getByRole('heading', { name: 'Eingaben verwerfen?' }).waitFor(); await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await page.getByRole('button', { name: 'Absenderdaten speichern' }).click(); await toast(page, 'Absenderdaten gespeichert');
  const sender = await api('/api/sender'); assert.equal(sender.sender, 'Erika Muster'); assert.equal(sender.iban, 'DE89370400440532013000');
  await page.goBack(); await page.getByRole('heading', { name: 'Einstellungen', level: 1 }).waitFor();

  // Kleinunternehmer-Grenzen
  await page.getByRole('link', { name: /Kleinunternehmer-Grenzen/ }).click(); await page.getByLabel('Gründungsjahr').fill('1800');
  await page.getByRole('button', { name: 'Angaben speichern' }).click(); await page.getByText(/Bitte ein Jahr bis/).waitFor();
  await page.getByLabel('Gründungsjahr').fill('2020'); await page.getByLabel(/^Umsatz im Vorjahr/).fill('12.345,67'); await page.getByLabel('Geschätzte Steuern im Jahr').fill('500'); await page.getByLabel('Gezahlte Vorauszahlungen').fill('120,50');
  await page.getByRole('button', { name: 'Angaben speichern' }).click(); await toast(page, 'Grenzen gespeichert'); await page.getByText('Innerhalb der Kleinunternehmer-Grenzen').waitFor(); await checkLayout(page);
  const year = new Date().getFullYear(), tax = await api('/api/tax?year=' + year); assert.deepEqual(tax.config, { startYear: 2020, priorTurnover: 1234567, estimatedTax: 50000, paidAdvances: 12050 });
  await page.getByRole('button', { name: String(year - 1) }).click(); await page.getByRole('heading', { name: 'Angaben für ' + (year - 1) }).waitFor(); assert.match(page.url(), new RegExp('jahr=' + (year - 1)));

  // Marke anlegen: Logo, Vorlagen, Passwort
  const desk = await open('settings?bereich=marken'); await desk.getByRole('link', { name: 'Marke anlegen' }).click(); await checkLayout(desk);
  assert.equal(await desk.locator('.setting').count(), 17, 'am Rechner bleibt die Liste daneben');
  await desk.getByLabel('Name der Marke').fill('Studio Beispiel');
  await desk.locator('input[type=file]:not([hidden])').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png }); await desk.getByAltText('Logo Studio Beispiel').waitFor();
  await desk.getByLabel('Design', { exact: true }).selectOption('matchmaker-v1'); await desk.getByLabel('Markenfarbe als Code').fill('#123abc');
  await desk.getByLabel('SMTP-Server').fill('smtp.example.com'); await desk.getByLabel('Passwort oder App-Passwort').fill('geheim-nur-im-test');
  await desk.getByText('Nachrichten an Kunden').click(); assert.match(await desk.getByLabel('Nachricht mit PDF', { exact: true }).inputValue(), /Studio Beispiel$/);
  await desk.getByRole('button', { name: 'Schlussrechnung', exact: true }).click(); await desk.getByLabel('Nachricht mit PDF', { exact: true }).fill('Danke für alles!');
  await desk.getByRole('button', { name: 'Marke speichern' }).click(); await toast(desk, 'Marke gespeichert');
  await desk.waitForURL(url => !url.search.includes('marke=neu'));
  let [brand] = (await api('/api/local/invoice-profiles')).profiles;
  assert.equal(brand.name, 'Studio Beispiel'); assert.equal(brand.invoiceDesign, 'matchmaker-v1'); assert.equal(brand.color, '#123abc'); assert.equal(brand.emailTemplates.final.pdf, 'Danke für alles!'); assert.match(brand.logo, /^data:image\/png/); assert.equal(brand.passwordConfigured, true);
  assert.ok(!(await desk.content()).includes('geheim-nur-im-test'), 'Passwort steht nirgends auf der Seite'); assert.equal(await desk.getByLabel('Passwort oder App-Passwort').inputValue(), '');

  // Pakete der Marke bleiben beim Speichern erhalten.
  const { passwordConfigured, smtpStatus, ...fields } = brand, products = [{ id: 'p1', name: 'Paket S', description: 'Eine Stunde', unit: 'Paket', price: 19900 }];
  await api('/api/local/invoice-profiles', { ...fields, logoBackground: '#abcdef', products });
  const small = await phone('settings?bereich=marken'); await small.getByRole('link', { name: /Studio Beispiel/ }).click(); await small.getByLabel('Antwortadresse').fill('antwort@example.com'); await checkLayout(small);
  await small.getByText('Nachrichten an Kunden').click(); await checkLayout(small);
  await small.getByRole('button', { name: 'Marke speichern' }).click(); await toast(small, 'Marke gespeichert');
  [brand] = (await api('/api/local/invoice-profiles')).profiles; assert.equal(brand.replyTo, 'antwort@example.com'); assert.equal(brand.products.length, 1); assert.equal(brand.products[0].price, 19900); assert.equal(brand.logoBackground, '#abcdef'); assert.equal(brand.passwordConfigured, true);

  // Postfach prüfen, ohne eine echte Verbindung.
  await small.route('**/api/local/invoice-profiles/*/verify', route => route.fulfill(json({ ok: true, message: 'SMTP-Anmeldung erfolgreich. Es wurde keine E-Mail versendet.' })));
  await small.getByText('Postfach (SMTP)').click(); await small.getByRole('button', { name: 'Postfach prüfen' }).click(); await toast(small, 'SMTP-Anmeldung erfolgreich');

  // Darstellung, Umgebung, unbekannter Bereich
  await small.goto(small.url().replace(/\?.*/, '?bereich=darstellung')); await small.getByRole('button', { name: 'Hell', exact: true }).click(); assert.equal(await small.evaluate(() => document.documentElement.dataset.theme), 'light');
  await small.goto(small.url().replace(/\?.*/, '?bereich=umgebung')); await small.getByText('Hier bist du').waitFor(); await checkLayout(small);
  await small.goto(small.url().replace(/\?.*/, '?bereich=vertraege')); await small.getByText('In dieser Umgebung gibt es diesen Bereich nicht.').waitFor();
});

await neuTest('Einstellungen: Sicherung, Wiederherstellen, echte Daten', async ({ server, api, open, phone }) => {
  const page = await phone('settings?bereich=sicherung'); await page.getByRole('button', { name: 'Jetzt sichern' }).click(); await toast(page, 'Sicherung angelegt'); await checkLayout(page);
  assert.ok((await api('/api/local/status')).lastBackup);
  await page.getByRole('button', { name: 'Sicherungen öffnen' }).click(); if (process.platform === 'linux') await page.getByText(/Ordner liegt dort/).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'ZIP herunterladen' }).click()]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-zip-')), 'sicherung.zip'); await download.saveAs(file); assert.equal(fs.readFileSync(file).subarray(0, 2).toString(), 'PK');

  // Nach der Sicherung kommt ein Lead und eine Buchung dazu; der alte Stand holt die alten Zahlen zurück.
  const before = (await api('/api/entries')).length, form = new FormData(); for (const [key, value] of Object.entries({ date: new Date().toISOString().slice(0, 10), description: 'Nach der Sicherung', type: 'expense', amount: '5', category: 'Material', classification: 'operating', turnover: '0' })) form.set(key, value);
  await api('/api/entries', form); assert.equal((await api('/api/entries')).length, before + 1);
  const desk = await open('settings?bereich=sicherung'), input = desk.locator('input[type=file]:not([hidden])');
  await input.setInputFiles({ name: 'kaputt.zip', mimeType: 'application/zip', buffer: Buffer.from('kein zip') }); await desk.locator('.callout-bad', { hasText: 'kaputt.zip: Diese Datei ließ sich nicht' }).waitFor();
  await input.setInputFiles(file); await desk.getByText(new RegExp('^' + before + ' Buchungen')).waitFor(); assert.ok(await desk.getByRole('button', { name: 'Geprüften Stand übernehmen' }).isDisabled());
  await desk.getByText('Ich habe Datum und Zahlen geprüft').click(); await checkLayout(desk);
  await desk.getByRole('button', { name: 'Geprüften Stand übernehmen' }).click(); await desk.getByRole('button', { name: 'Stand übernehmen', exact: true }).click(); await toast(desk, 'Sicherung wiederhergestellt');
  assert.equal((await api('/api/entries')).length, before);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });

  // Fehler von Sicherung und Ablage: im Rahmen und in der Übersicht, auch am Handy.
  const broken = await phone('settings'), status = await api('/api/local/status');
  await broken.route('**/api/local/status', route => route.fulfill(json({ ...status, backupError: 'Kein Speicherplatz frei.', archiveError: 'Ordner fehlt.', driveRoot: '/drive', driveArchive: { copied: 0, pending: 2 } })));
  await broken.reload(); const link = broken.locator('.topbar').getByRole('link', { name: 'Sicherung fehlgeschlagen' }); await link.waitFor(); await broken.getByRole('button', { name: 'Frag Klarbuch' }).waitFor(); await checkLayout(broken); await link.click();
  await broken.getByText('Kein Speicherplatz frei.').waitFor(); await broken.getByText('Ordner fehlt.').waitFor(); await broken.getByRole('button', { name: 'Ablage erneut prüfen' }).waitFor(); await checkLayout(broken);

  // Echte Daten übernehmen: Rückfrage, dann genau ein Auftrag.
  const copy = await phone('settings?bereich=daten'); await copy.getByText(/lassen|gefunden|Quelle/).first().waitFor();
  let info = null, posts = 0;
  await copy.route('**/api/local/live-copy', async route => { if (route.request().method() === 'POST') { posts++; info = { sourceAt: '2026-12-20T10:00:00Z', invoices: 3, entries: 7, bank: 9 }; await new Promise(resolve => setTimeout(resolve, 300)); return route.fulfill(json({ ok: true, ...info })); } return route.fulfill(json({ available: true, running: false, info, sourceAt: '2026-12-20T10:00:00Z' })); });
  await copy.reload(); await copy.getByRole('button', { name: 'Echte Daten übernehmen' }).click(); await copy.getByRole('button', { name: 'Daten übernehmen', exact: true }).click(); await toast(copy, 'Echte Daten übernommen'); await copy.getByText(/3 Rechnungen, 7 Buchungen und 9 Bankumsätze/).waitFor(); assert.equal(posts, 1); await checkLayout(copy);

  // Beim Öffnen einmal aktualisieren, danach die Daten neu laden.
  const calls = [], fresh = await open(''), home = fresh.url(); await fresh.goto('about:blank'); // was das erste Öffnen noch holt, zählt nicht mit
  fresh.on('request', request => calls.push(request.method() + ' ' + new URL(request.url()).pathname));
  await fresh.route('**/api/local/refresh', route => route.fulfill(json({ mail: 'gestartet', bank: 'frisch', abgleich: 'gestartet' })));
  await fresh.goto(home); await fresh.waitForTimeout(1500); const early = calls.filter(call => call === 'GET /api/local/status').length; await fresh.waitForTimeout(4000);
  assert.equal(calls.filter(call => call === 'POST /api/local/refresh').length, 1); assert.ok(calls.filter(call => call === 'GET /api/local/status').length > early, 'danach neu geladen');
  assert.ok(server.origin);
}, { allowed: [/status of (400|409|500)/] });

await neuTest('Einstellungen: Stripe, Zahlungslinks und Online-Abrechnung', async ({ api, phone }) => {
  const invoice = (await api('/api/invoices')).find(item => item.number), page = await phone('settings?bereich=stripe'); await page.getByText('Schlüssel hinterlegen', { exact: true }).waitFor(); await checkLayout(page);
  // Falscher Schlüssel: verständliche Meldung vom echten Server, ohne Stripe zu fragen.
  await page.getByLabel('Sandbox-Schlüssel', { exact: true }).fill('sk_falsch'); await page.getByRole('button', { name: 'Sandbox verbinden' }).click(); await page.locator('.ko-field__error').waitFor();

  let connected = false, taken = null, asked = null; const keys = [];
  const rows = [
    { id: 'txn_1', date: '2026-12-01', kind: 'receipt', description: 'Anzahlung Shooting', currency: 'eur', amount: 10000, fee: 175, net: 9825, importable: true, alreadyImported: false, invoiceId: invoice.id, error: null },
    { id: 'txn_2', date: '2026-12-02', kind: 'fee', description: 'Stripe-Gebühr', currency: 'eur', amount: -200, fee: 0, net: -200, importable: true, alreadyImported: false, invoiceId: null, error: null },
    { id: 'txn_3', date: '2026-12-03', kind: 'payout', description: 'Auszahlung', currency: 'eur', amount: -5000, fee: 0, net: -5000, importable: false, alreadyImported: false, invoiceId: null, error: 'Auszahlung / Umbuchung: wird nicht nochmals als Einnahme oder Ausgabe gebucht.' },
    { id: 'txn_4', date: '2026-12-03', kind: 'receipt', description: 'Schon da', currency: 'usd', amount: 5000, fee: 0, net: 5000, importable: false, alreadyImported: true, invoiceId: null, error: 'Bereits übernommen.' }
  ];
  await page.route('**/api/local/stripe/**', route => {
    const name = new URL(route.request().url()).pathname.split('/stripe/')[1], body = route.request().postDataJSON?.();
    if (name === 'connect') { keys.push(body.key); connected = true; return route.fulfill(json({ ok: true })); }
    if (name === 'links/status') return route.fulfill(json({ configured: true, listener: 'verbunden', syncError: null, lastSync: { at: '2026-12-20T10:00:00Z' }, payments: taken ? [] : [{ state: 'ready', invoiceId: invoice.id, amount: 10000 }, { state: 'imported', invoiceId: invoice.id, amount: 500 }] }));
    if (name === 'status') return route.fulfill(json({ configured: connected, account: connected ? 'acct_BEISPIEL1234567' : null, name: 'Stripe-Sandbox', expires: null, pending: null, testing: true }));
    if (name === 'preview') { asked = body; return route.fulfill(json({ token: 't', rows, invoices: [{ id: invoice.id, number: invoice.number, customer: 'Thea Muster', status: 'open' }] })); }
    if (name === 'confirm') { taken = body; return route.fulfill(json({ ok: true, transactions: body.items.length, backupWarning: null })); }
    return route.fulfill(json({}));
  });
  await page.reload(); await page.getByLabel('Sandbox-Schlüssel', { exact: true }).fill('rk_test_erfunden'); await page.getByRole('button', { name: 'Sandbox verbinden' }).click(); await toast(page, 'Stripe verbunden');
  assert.deepEqual(keys, ['rk_test_erfunden']); await page.getByText('acct_…4567').waitFor(); const html = await page.content(); assert.ok(!html.includes('BEISPIEL123') && !html.includes('rk_test_erfunden'));
  await page.getByRole('button', { name: 'Prüfen', exact: true }).click(); await page.getByText('4 Vorgänge').waitFor(); assert.equal(asked.from, JSON.parse(invoice.data).date);
  await page.getByRole('button', { name: 'Alle auswählen' }).click(); assert.equal(await page.getByLabel('Zuordnen').count(), 1); assert.equal(await page.getByLabel('Zuordnen').inputValue(), invoice.id); await checkLayout(page);
  await page.getByRole('button', { name: '2 übernehmen' }).click(); await toast(page, '2 Stripe-Vorgänge übernommen'); assert.deepEqual(taken.items, [{ id: 'txn_1', invoiceId: invoice.id }, { id: 'txn_2', invoiceId: null }]);

  const online = await phone('settings?bereich=online'); await online.getByText('Noch nicht eingerichtet').waitFor(); let transfer = null;
  await online.route('**/api/local/online/**', route => { if (route.request().url().endsWith('/bank')) { transfer = route.request().postDataJSON(); return route.fulfill(json({ ok: true })); } return route.fulfill(json({ enabled: true, lastSync: { at: '2026-12-20T10:00:00Z', sequence: 12 }, error: null, objects, conflicts: [] })); });
  await online.reload(); await online.getByText('Nora Muster').waitFor(); await online.getByText('Zahlung beanstandet').waitFor(); await checkLayout(online);
  await online.getByRole('button', { name: 'Überweisung zuordnen' }).click(); const send = online.getByRole('button', { name: 'Zuordnen', exact: true }); assert.ok(await send.isDisabled());
  await online.getByLabel('Betrag').fill('60,01'); await online.getByText(/Höchstens 60,00/).waitFor(); await online.getByLabel('Betrag').fill('50'); await online.getByLabel('Verwendungszweck oder Bankreferenz').fill('RE-1'); await online.getByText('Ich habe den Eingang').click(); await checkLayout(online); await send.click(); await toast(online, 'Überweisung zugeordnet');
  assert.equal(transfer.amount, 5000); assert.equal(transfer.invoiceId, 'i1'); assert.equal(transfer.confirmed, true); assert.match(transfer.id, /^bank-/);
}, { allowed: [/status of 400/] });

await neuTest('Anleitung: Kapitel, Suche, Blättern', async ({ open, phone }) => {
  const page = await phone('guide'); await page.getByRole('link', { name: /Einmal richtig einrichten/ }).waitFor(); await checkLayout(page);
  for (const name of ['pdf', 'txt']) assert.equal((await page.request.get(new URL('/anleitung.' + name, page.url()).href)).status(), 200);
  await page.getByLabel('Anleitung durchsuchen').fill('Reverse Charge'); await page.locator('.guide-row mark').first().waitFor(); assert.equal(await page.locator('.guide-row').count(), 1);
  await page.locator('.guide-row').click(); await page.locator('.guide-text mark').first().waitFor(); await checkLayout(page); await page.goBack(); assert.equal(await page.getByLabel('Anleitung durchsuchen').inputValue(), 'Reverse Charge');
  await page.getByLabel('Anleitung durchsuchen').fill('xyzxyz'); await page.getByText('Nichts gefunden').waitFor();
  const desk = await open('guide?kapitel=1'); await desk.getByRole('link', { name: /^Weiter: Einstellungen/ }).click(); await desk.getByRole('heading', { name: 'Einstellungen', level: 1 }).waitFor(); await checkLayout(desk); assert.equal(await desk.locator('.guide-row').count(), guide.chapters.length);
}, { sample: false });

await neuTest('Einstellungen in der Buchhaltung: Verträge statt Testfunktionen', async ({ phone }) => {
  const page = await phone('settings'); await page.getByRole('link', { name: /Verträge von der Website/ }).click(); await page.getByText('Noch nicht verbunden').first().waitFor(); await checkLayout(page);
  let synced = false; await page.route('**/api/local/contracts/**', route => { if (route.request().method() === 'POST') synced = true; return route.fulfill(json({ enabled: true, running: false, error: synced ? null : 'Zeitüberschreitung', lastSync: { at: '2026-12-20T10:00:00Z', total: 4 }, contracts: [] })); });
  await page.reload(); await page.getByText(/Zeitüberschreitung/).waitFor(); await page.getByRole('button', { name: 'Jetzt abgleichen' }).click(); await toast(page, 'Verträge abgeglichen'); await page.getByText(/4 Verträge übernommen/).waitFor(); assert.ok(synced);
  await page.goto(page.url().replace(/\?.*/, '?bereich=daten')); await page.getByText('In dieser Umgebung gibt es diesen Bereich nicht.').waitFor();
}, { profile: 'main', sample: false });
