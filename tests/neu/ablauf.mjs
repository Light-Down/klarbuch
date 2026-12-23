// Ein ganzer Auftrag am Handy, nur mit Fingertipps: Lead anlegen, Anzahlung stellen, verschicken, kassieren, Schlussrechnung,
// Rest kassieren, Zahlungsbestätigung, Buchungen und Übersicht prüfen, Beleg scannen, Bankumsatz buchen.
// Echter Server mit Wegwerf-Daten. Postfach und KI sind Attrappen, es geht nichts ins Netz.
import assert from 'node:assert/strict';
import { drawReceipt, read, startAi } from '../fixtures/belege-ki.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { startSmtp, testBrand } from '../fixtures/smtp-attrappe.mjs';

const smtp = await startSmtp(), ai = await startAi();
try {
  await neuTest('Ein Auftrag am Handy von der Anfrage bis zum Konto', async ({ api, open, phone }) => {
    await testBrand(api);
    const page = await phone(''), dialog = page.locator('dialog[open]'), name = 'Nora Neumuster', year = new Date().getFullYear();
    const tap = (label, scope = page) => scope.getByRole('button', { name: label, exact: true }).first().tap();
    const say = text => page.getByText(text).first().waitFor();
    // Ein Blatt ist erst ganz zu, wenn auch sein Eintrag im Verlauf weg ist.
    const closed = () => page.waitForFunction(() => !document.querySelector('dialog[open]') && !history.state?.layer);
    const more = async target => { await page.locator('.bottom-bar').getByRole('button', { name: /^Mehr/ }).tap(); await dialog.getByRole('link', { name: target, exact: true }).first().tap(); await closed(); };
    const mine = async kind => (await api('/api/invoices')).find(row => row.kind === kind && JSON.parse(row.data).customer === name);
    const income = async () => (await api('/api/entries')).filter(entry => entry.type === 'income' && !entry.voided).reduce((sum, entry) => sum + entry.amount, 0);
    const before = await income();

    // 1. Lead anlegen, von der Übersicht aus über „Mehr“.
    await more('Leads'); await tap('Neuer Lead'); await checkLayout(page);
    await dialog.getByRole('textbox', { name: 'Name' }).fill(name); await dialog.getByRole('textbox', { name: 'E-Mail' }).fill('nora@example.com');
    await dialog.getByLabel('Anfrage').fill('Fotos am See, gern im Mai.'); await tap('Lead speichern', dialog); await say('Lead gespeichert.'); await closed();

    // 2. Aus der Akte heraus die Anzahlung schreiben.
    await page.getByRole('link', { name: /Nora Neumuster/ }).first().tap(); await tap('Anlegen'); await page.getByRole('menuitem', { name: 'Anzahlung' }).tap();
    await page.getByLabel('Empfänger oder Unternehmen').waitFor(); assert.equal(await page.getByLabel('Empfänger oder Unternehmen').inputValue(), name);
    await page.getByLabel('Anschrift', { exact: true }).fill('Beispielallee 2\n12345 Musterstadt');
    await page.getByLabel('Leistung', { exact: true }).fill('Shooting am See'); await page.getByLabel('Einzelpreis').fill('350');
    await tap('Prozent'); await page.getByLabel('Anzahlung in Prozent').fill('30'); await say(/Das sind 105,00/); await checkLayout(page);
    await tap('Entwurf speichern'); await page.waitForURL(url => /invoices\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith('/new'));

    // 3. Ausstellen, dann über die Test-Adresse verschicken.
    await tap('Ausstellen'); await say('Rechnung ausstellen?'); await checkLayout(page); await tap('Ausstellen', dialog); await say(/^Rechnung .+ ausgestellt\.$/); await closed();
    const send = async count => {
      await tap('Vorschau öffnen', dialog); await tap('Test-E-Mail jetzt senden', dialog); await dialog.getByText('Test-E-Mail verschickt').first().waitFor(); await checkLayout(page);
      assert.equal(smtp.mails.length, count); assert.match(smtp.mails.at(-1), /Content-Type: application\/pdf/); await dialog.getByRole('button', { name: 'Schließen', exact: true }).last().tap(); await closed();
    };
    await tap('Rechnung senden'); assert.equal(await dialog.getByLabel('Empfänger', { exact: true }).inputValue(), 'nora@example.com'); await send(1);

    // 4. Die Anzahlung kommt an.
    const pay = async () => { await tap('Zahlung erfassen'); await dialog.getByText('Damit ist die Rechnung vollständig bezahlt.').waitFor(); await checkLayout(page); await tap('Zahlung speichern', dialog); await say('Zahlung als Einnahme gespeichert.'); await closed(); };
    await pay(); assert.equal(await income(), before + 10500, 'die Anzahlung ist gebucht');

    // 5. Schlussrechnung: Die Anzahlung ist abgezogen, der Rest wird kassiert.
    await tap('Schlussrechnung vorbereiten'); await page.waitForURL('**/edit'); await page.getByLabel('Einzelpreis').waitFor(); assert.equal(await page.getByLabel('Einzelpreis').inputValue(), '350,00'); await say(/245,00/);
    await page.goBack(); await say('Schlussrechnung bearbeiten'); await tap('Schlussrechnung bearbeiten'); await page.getByLabel('Einzelpreis').waitFor(); await checkLayout(page);
    const final = await mine('final'); await page.goto(new URL('/neu/invoices/' + final.id, page.url()).href);
    await tap('Ausstellen'); await tap('Ausstellen', dialog); await say(/^Rechnung .+ ausgestellt\.$/); await closed(); await pay();
    assert.equal(await income(), before + 35000, 'Anzahlung und Rest sind zusammen der ganze Auftrag');

    // 6. Zahlungsbestätigung aus der Kundenakte: der richtige Beleg ist schon gewählt.
    const { number } = await mine('final'); await more('Kunden'); await page.getByRole('link', { name: /Nora Neumuster/ }).first().tap();
    await tap('Zahlungsbestätigung zu ' + number + ' senden'); assert.match(await dialog.getByLabel('Betreff').inputValue(), /^Zahlungsbestätigung/); await send(2);

    // 7. Beide Zahlungen stehen in den Buchungen, die Übersicht kennt die neue Summe.
    await more('Buchungen'); await page.getByRole('searchbox').first().fill(number); await page.waitForURL('**q=**'); await page.locator('main').getByText('245,00').first().waitFor(); await checkLayout(page);
    const total = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2 }).format((await api('/api/entries')).filter(entry => entry.type === 'income' && !entry.voided && entry.date.startsWith(String(year))).reduce((sum, entry) => sum + entry.amount, 0) / 100);
    await page.getByRole('link', { name: 'Übersicht' }).first().tap(); await page.locator('main').getByText(total).first().waitFor(); await checkLayout(page);

    // 8. Beleg scannen, von der Übersicht aus.
    const paper = await drawReceipt(await open('ki'), 'Papierladen', '8,90'), [camera] = await Promise.all([page.waitForEvent('filechooser'), tap('Beleg scannen')]);
    await camera.setFiles({ name: 'bon.jpg', mimeType: 'image/jpeg', buffer: paper }); await dialog.getByLabel('Kommentar').fill('Papier fürs Studio');
    ai.answers.push(read('Papierladen', 8.9, { description: 'Druckerpapier' })); await tap('Eintragen lassen', dialog); await dialog.getByText('Vorgemerkt').waitFor(); await checkLayout(page);
    await tap('Fertig', dialog); await closed();

    // 9. Bankumsatz buchen.
    await more(/^Bankkonto/); const card = page.locator('.bank-card').first(); await card.waitFor(); const id = await card.getAttribute('data-id');
    await tap('Buchen', page.locator(`.bank-card[data-id="${id}"]`)); await tap('Beleg anhängen'); await dialog.getByRole('link', { name: 'Buchung öffnen' }).waitFor(); await checkLayout(page);
    assert.equal((await api('/api/local/bank/umsatz/' + id)).transaction.status, 'booked');
    await page.goBack(); await closed(); assert.match(page.url(), /\/neu\/bank/, 'die Zurück-Taste schließt nur das Blatt');
  }, { env: { ...smtp.env, ...ai.env } });
} finally { await smtp.stop(); await ai.stop(); }
