// Versand einer Rechnung in der neuen Oberfläche, mit echtem Server und Mailserver-Attrappe: sofortige Reaktion, kein
// zweites Auslösen, bewusster erneuter Versand, Ablehnung, unklares Ergebnis und verlorene Antwort.
import assert from 'node:assert/strict';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { startSmtp, testBrand } from '../fixtures/smtp-attrappe.mjs';

const smtp = await startSmtp();
try {
  await neuTest('Rechnungsversand', async ({ api, open, phone }) => {
    await testBrand(api);
    const row = async name => (await api('/api/invoices')).find(item => JSON.parse(item.data).customer === name);
    const history = async id => (await api('/api/local/invoices/' + id + '/delivery/history')).history;
    const button = (page, name) => page.locator('dialog.dialog').getByRole('button', { name, exact: true });
    const openDialog = async (page, name) => {
      const { id } = await row(name), address = new URL('/neu/invoices/' + id, page.url()).href;
      await page.goto(address); await page.getByRole('button', { name: /^(Rechnung senden|Senden|Erneut senden)$/ }).first().click(); await page.getByLabel('Empfänger', { exact: true }).waitFor();
      return id;
    };
    const toPreview = async page => { await button(page, 'Vorschau öffnen').click(); await button(page, 'Test-E-Mail jetzt senden').waitFor(); };
    const say = (page, text) => page.locator('dialog.dialog').getByText(text).first().waitFor();

    // Handy: Angaben prüfen, Vorschau, zweimal schnell drücken
    let page = await phone('');
    let id = await openDialog(page, 'Mara Mustermann'); await checkLayout(page);
    assert.equal(await page.getByLabel('Empfänger', { exact: true }).inputValue(), 'mara@example.com');
    const number = (await row('Mara Mustermann')).number;
    assert.equal(await page.getByLabel('Betreff').inputValue(), 'Rechnung ' + number);
    assert.match(await page.getByLabel('Nachricht').inputValue(), /vielen Dank für dein Vertrauen/);
    await page.getByLabel('Empfänger', { exact: true }).fill('mara'); await button(page, 'Vorschau öffnen').tap();
    await say(page, 'Bitte eine gültige Empfängeradresse angeben.'); await page.getByLabel('Empfänger', { exact: true }).fill('mara@example.com');
    await page.getByLabel('Zweiter Empfänger (optional)').fill('partner@example.org');
    // Der Vorschlag zieht mit dem Dokument mit, eigener Text bleibt.
    await page.getByLabel('Dokument').selectOption('balance'); assert.match(await page.getByLabel('Betreff').inputValue(), /^Zahlungsübersicht/);
    await page.getByLabel('Betreff').fill('Mein Betreff'); await page.getByLabel('Dokument').selectOption('invoice');
    assert.equal(await page.getByLabel('Betreff').inputValue(), 'Mein Betreff'); assert.match(await page.getByLabel('Nachricht').inputValue(), /vielen Dank/);
    await page.getByRole('switch').click({ force: true }); await say(page, /fehlt noch der Sandbox-Link-Schlüssel/); assert.ok(await button(page, 'Vorschau öffnen').isDisabled()); await checkLayout(page);
    await page.getByRole('switch').click({ force: true });
    await toPreview(page); await checkLayout(page);
    assert.match(await page.locator('.mail-facts').innerText(), /mara@example\.com, partner@example\.org[\s\S]*atelier@example\.com[\s\S]*Mein Betreff/);
    assert.match(await page.frameLocator('dialog.dialog iframe').locator('body').innerText(), new RegExp(number));
    assert.equal(smtp.mails.length, 0, 'bis hierher keine E-Mail');

    smtp.behaviour.delay = 1500;
    let requests = 0; page.on('request', request => { if (request.url().endsWith('/delivery/send')) requests++; });
    const box = await button(page, 'Test-E-Mail jetzt senden').boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
    const start = Date.now(); await say(page, 'Die Test-E-Mail wird gerade verschickt.'); assert.ok(Date.now() - start < 1000, 'sofort sichtbar');
    assert.ok(await button(page, 'Wird gesendet …').isDisabled()); await page.touchscreen.tap(x, y);
    await page.keyboard.press('Escape'); assert.ok(await page.locator('dialog.dialog').isVisible(), 'während des Versands bleibt der Dialog offen');
    await say(page, 'Test-E-Mail verschickt'); await checkLayout(page);
    assert.equal(requests, 1); assert.equal(smtp.mails.length, 1); assert.match(smtp.mails[0], /Content-Type: application\/pdf/); smtp.behaviour.delay = 0;
    // An der Stelle des Senden-Knopfs steht jetzt „Schließen“: Ein weiterer Druck verschickt nichts.
    await page.touchscreen.tap(x, y); await page.waitForTimeout(300); assert.equal(requests, 1);

    // Noch einmal öffnen: zweite Adresse vom letzten Mal, Warnung, 409, bewusst erneut senden
    await openDialog(page, 'Mara Mustermann');
    await page.waitForFunction(() => [...document.querySelectorAll('dialog input')].some(input => input.value === 'partner@example.org'));
    await toPreview(page); await say(page, 'Achtung, schon einmal verschickt');
    await button(page, 'Test-E-Mail jetzt senden').tap(); await say(page, 'Schon verschickt'); await say(page, /Es wurde nichts erneut verschickt/); await checkLayout(page);
    assert.equal(smtp.mails.length, 1); assert.equal((await history(id)).length, 1);
    await button(page, 'Trotzdem erneut senden').tap(); await say(page, 'Test-E-Mail verschickt'); assert.equal(smtp.mails.length, 2);
    await button(page, 'Schließen').last().tap(); await page.locator('dialog.dialog').waitFor({ state: 'detached' }); await page.context().close();

    // Rechner: Mailserver lehnt ab, danach neue Vorschau statt blindem zweiten Versuch
    page = await open('');
    id = await openDialog(page, 'Jonas Beispiel'); await toPreview(page); smtp.behaviour.reject = true;
    await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Die E-Mail wurde nicht verschickt'); await say(page, /Mailserver hat die Nachricht abgelehnt/); smtp.behaviour.reject = false;
    assert.equal(await button(page, 'Trotzdem erneut senden').count(), 0);
    await button(page, 'Angaben ändern').click();
    // Verbindung bricht nach dem Inhalt ab: ehrlich unklar, kein Knopf zum erneuten Senden
    await toPreview(page); smtp.behaviour.drop = true;
    await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Es ist unklar, ob die E-Mail raus ist'); smtp.behaviour.drop = false; await checkLayout(page);
    assert.equal(await button(page, 'Trotzdem erneut senden').count(), 0); assert.equal((await history(id))[0].state, 'unknown'); assert.equal(smtp.mails.length, 2);
    await button(page, 'Angaben ändern').click(); await toPreview(page); await button(page, 'Test-E-Mail jetzt senden').click();
    await say(page, 'Ein Versand läuft schon oder ist unklar'); assert.equal(smtp.mails.length, 2);

    // Die Antwort geht verloren, die Mail aber nicht: Klarbuch findet das Ergebnis im Verlauf.
    id = await openDialog(page, 'Thea Muster'); await toPreview(page);
    await page.route('**/delivery/send', async route => { await route.fetch(); await route.abort(); });
    await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Klarbuch hat nicht geantwortet'); assert.equal(await button(page, 'Angaben ändern').count(), 0);
    await say(page, 'Test-E-Mail verschickt'); assert.equal(smtp.mails.length, 3); assert.equal((await history(id)).length, 1);
    await page.unroute('**/delivery/send');

    // Zahlungsbestätigung: erst für die vollständig bezahlte Schlussrechnung, allein oder zusammen mit der Rechnung
    const base = JSON.parse((await row('Thea Muster')).data), make = async (kind, data) => { const { id } = await api('/api/invoices', { data: { ...base, ...data }, kind }); return api('/api/invoices/' + id + '/issue', {}); };
    const pay = (invoice, amount) => api('/api/invoices/' + invoice.id + '/pay', { date: base.date, amount, idempotencyKey: crypto.randomUUID() });
    const advance = await make('advance', { customer: 'Finn Schluss', customerEmail: 'finn@example.com', items: [{ description: 'Anzahlung', quantity: 1, unit: 'Pauschale', price: 10000 }] }); await pay(advance, 10000);
    const final = await make('final', { customer: 'Greta Schluss', customerEmail: 'greta@example.com', advances: [advance.id] });
    const documents = () => page.getByLabel('Dokument').locator('option').allInnerTexts();
    await openDialog(page, 'Greta Schluss'); assert.deepEqual(await documents(), ['Schlussrechnung', 'Zahlungsübersicht']); await say(page, /Zahlungsbestätigung kannst du verschicken, sobald/);
    await pay(final, final.remaining); await openDialog(page, 'Greta Schluss');
    assert.deepEqual(await documents(), ['Schlussrechnung', 'Zahlungsübersicht', 'Zahlungsbestätigung', 'Rechnung und Zahlungsbestätigung']); assert.equal(await page.getByRole('switch').count(), 0, 'bezahlt: kein Zahlungslink');
    await page.getByLabel('Dokument').selectOption('receipt'); assert.equal(await page.getByLabel('Betreff').inputValue(), 'Zahlungsbestätigung zu ' + final.number);
    const file = page.locator('dialog.dialog').getByRole('link', { name: 'Zahlungsbestätigung als PDF' }), pdf = await page.request.get(new URL(await file.getAttribute('href'), page.url()).href);
    assert.ok(pdf.ok() && (await pdf.body()).subarray(0, 5).toString() === '%PDF-');
    const attached = () => (smtp.mails.at(-1).match(/Content-Type: application\/pdf/g) || []).length;
    await toPreview(page); await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Test-E-Mail verschickt'); assert.equal(smtp.mails.length, 4); assert.equal(attached(), 1);
    // Ein anderes Dokument derselben Rechnung ist kein doppelter Versand.
    await openDialog(page, 'Greta Schluss'); await page.getByLabel('Dokument').selectOption('invoice-receipt'); await toPreview(page);
    await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Test-E-Mail verschickt'); assert.equal(smtp.mails.length, 5); assert.equal(attached(), 2);

    // Abgelehnte Vorschau (die Marke wurde inzwischen geändert): nichts verschickt, neue Vorschau möglich
    const { id: fresh } = await api('/api/invoices', { data: { ...JSON.parse((await row('Thea Muster')).data), customer: 'Emil Neu', customerEmail: 'emil@example.com' }, kind: 'standard' });
    await api('/api/invoices/' + fresh + '/issue', {}); await openDialog(page, 'Emil Neu'); await toPreview(page);
    const { profiles: [brand] } = await api('/api/local/invoice-profiles'); await api('/api/local/invoice-profiles', { ...brand, text: 'Anders', password: '' });
    await button(page, 'Test-E-Mail jetzt senden').click(); await say(page, 'Es wurde nichts verschickt'); await say(page, /Vorschau erneuern/); assert.equal(smtp.mails.length, 5);
    await button(page, 'Angaben ändern').click(); await toPreview(page);

    // Zahlungslink: Anzeige und Hinweis, Stripe selbst wird hier nie angesprochen.
    await page.route('**/api/local/stripe/links/status', route => route.fulfill({ json: { configured: true, payments: [] } }));
    await page.route('**/delivery/preview', async route => { const answer = await route.fetch({ postData: JSON.stringify({ ...route.request().postDataJSON(), mode: 'pdf-email' }) }); assert.equal(route.request().postDataJSON().mode, 'stripe-email'); await route.fulfill({ json: { ...await answer.json(), linkUrl: 'https://pay.example.com/abc', automaticConfirmation: true } }); });
    await openDialog(page, 'Emil Neu'); await page.getByRole('switch').click({ force: true }); await say(page, /schickt Klarbuch automatisch eine Bestätigung/); await toPreview(page);
    assert.equal(await page.getByLabel('Stripe-Testzahlungslink').inputValue(), 'https://pay.example.com/abc'); await checkLayout(page);
    // Eingaben sind geschützt.
    await button(page, 'Zurück').click(); await page.getByLabel('Nachricht').fill('Eigener Text'); await button(page, 'Schließen').first().click();
    await page.getByRole('heading', { name: 'Eingaben verwerfen?' }).waitFor(); await button(page, 'Weiter bearbeiten').click(); assert.equal(await page.getByLabel('Nachricht').inputValue(), 'Eigener Text');
  }, { env: smtp.env, allowed: [/409.*delivery\/send/, /ERR_FAILED.*delivery\/send/] });
} finally { await smtp.stop(); }
