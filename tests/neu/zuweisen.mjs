// Belege zuweisen im Browser: unter Belege und bei „Frag Klarbuch“, am Rechner und am Handy. Die KI ist eine Attrappe.
// Mit KLARBUCH_FOTOS=<ordner> entstehen dabei Bilder, hell und dunkel, nur mit erfundenen Daten.
import assert from 'node:assert/strict';
import path from 'node:path';
import { makePdf, read, startAi } from '../fixtures/belege-ki.mjs';
import { checkLayout, neuTest, phoneSize } from '../fixtures/neu.mjs';

const ai = await startAi(), photos = process.env.KLARBUCH_FOTOS;
const names = ['Januar', 'Februar', 'März', 'April'], funk = (month, extra = {}) => read('Beispielfunk', 10, { invoice_number: 'BF-9000' + month, invoice_date: `2026-0${month + 1}-06`, description: `Beispielfunk Mobilfunk ${names[month - 1]} 2026`, category: 'Büro & Telefon', business_share: 20, ...extra });
const pdf = name => ({ name: name + '.pdf', mimeType: 'application/pdf', buffer: makePdf(name) });
try {
  await neuTest('Belege zuweisen: Belege-Seite und Frag Klarbuch', async ({ api, open, server }) => {
    const book = (date, description) => { const form = new FormData(); for (const [key, value] of Object.entries({ date, description, amount: '2.00', type: 'expense', category: 'Büro & Telefon', classification: 'operating', note: 'Brutto 10,00 €, davon 20 % geschäftlich' })) form.set(key, value); return api('/api/entries', form); };
    const entries = async () => (await api('/api/entries')).filter(entry => /Beispielfunk/.test(entry.description)).sort((a, b) => a.date.localeCompare(b.date));
    const shot = async (page, name) => { if (photos) for (const theme of ['light', 'dark']) { await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme); await page.waitForTimeout(250); await page.screenshot({ path: path.join(photos, name + '-' + theme + '.png') }); } };
    const options = { deviceScaleFactor: 2 };

    // Unter Belege: zwei Wege nebeneinander, Vorschläge für alle zusammen, ein Knopf.
    for (const [date, text] of [['2026-02-12', 'Beispielfunk'], ['2026-03-12', 'Beispielfunk April 2026']]) await book(date, text);
    const page = await open('receipts', options); await page.getByRole('heading', { name: 'Buchung gibt es schon' }).waitFor(); await checkLayout(page); await shot(page, 'belege-rechner-leer');
    ai.answers.push(funk(1), funk(2));
    // Nacheinander, damit die Attrappe jeder Datei die richtige Antwort gibt.
    await page.locator('.assign-zone input[type=file]').setInputFiles(pdf('eins')); await page.getByRole('link', { name: 'Beispielfunk Mobilfunk Januar 2026' }).waitFor();
    await page.locator('.assign-zone input[type=file]').setInputFiles(pdf('zwei')); await page.getByRole('link', { name: 'Beispielfunk Mobilfunk Februar 2026' }).waitFor();
    await page.getByText('Die Buchung heißt dann „Beispielfunk Mobilfunk Februar 2026“.').waitFor(); assert.equal(await page.getByText('Bitte ansehen').count(), 0); await checkLayout(page); await shot(page, 'belege-rechner');
    await page.getByRole('button', { name: 'Alle 2 bestätigen' }).click(); await page.getByText('2 Belege erledigt').waitFor(); await page.getByText('Alles erledigt').waitFor();
    assert.deepEqual((await entries()).map(entry => [entry.description, entry.file_name]), [['Beispielfunk Mobilfunk Januar 2026', '2026-02-06 Beispielfunk Mobilfunk Januar 2026.pdf'], ['Beispielfunk Mobilfunk Februar 2026', '2026-03-06 Beispielfunk Mobilfunk Februar 2026.pdf']]);

    // Falscher Weg: als neuer Beleg hochgeladen, die Buchung gibt es aber schon.
    await book('2026-04-13', 'Beispielfunk'); ai.answers.push(funk(3));
    await page.locator('.upload-zone input[type=file]').setInputFiles(pdf('drei')); await page.getByText('Zu Buchungen zuweisen').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Beispielfunk buchen' }).count(), 0);
    await page.getByRole('combobox', { name: /März/ }).selectOption('later'); await page.getByRole('button', { name: 'Bestätigen' }).click(); await page.getByText('Schon gebucht?').waitFor();

    // Handy, „Frag Klarbuch“: mehrere Dateien auf einmal, eine aus Guthaben bezahlt, eine nicht lesbar.
    const small = await open('receipts', { ...phoneSize, ...options }); await small.getByText('Buchung gibt es schon').waitFor(); await checkLayout(small); await shot(small, 'belege-handy');
    await small.goto(server.origin + '/neu/ki'); await small.locator('.topbar').getByRole('button', { name: 'Frag Klarbuch' }).tap();
    const sheet = small.locator('dialog.ask'); await sheet.getByRole('button', { name: 'Belege hochladen und Buchungen zuweisen' }).waitFor(); await checkLayout(small);
    ai.answers.push(funk(3, { invoice_number: 'BF-90003b' })); await sheet.locator('input[type=file]').setInputFiles([pdf('vier')]); await sheet.getByRole('link', { name: 'Beispielfunk Mobilfunk März 2026' }).waitFor();
    await checkLayout(small); await sheet.getByRole('button', { name: 'Bestätigen' }).tap(); await sheet.getByText('Hängt an „Beispielfunk Mobilfunk März 2026“ vom 13.04.2026').waitFor();
    await book('2026-05-12', 'Beispielfunk'); await book('2026-06-12', 'Beispielfunk Mai');
    const bills = [funk(4), funk(4, { invoice_date: '2026-06-06', invoice_number: 'BF-90005', description: 'Beispielfunk Mobilfunk Mai 2026' }), funk(4, { invoice_date: '2026-07-06', invoice_number: 'BF-90006', description: 'Beispielfunk Mobilfunk Juni 2026', paid_from_balance: true })];
    ai.answers.push(...bills); await sheet.locator('input[type=file]').setInputFiles([pdf('fünf'), pdf('sechs'), pdf('sieben'), { name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('Hallo') }]);
    await sheet.getByText('Das passt zusammen. Stimmt das so?').waitFor(); await sheet.getByText('notiz.txt: Bitte ein PDF').waitFor(); await sheet.getByText('Aus Guthaben bezahlt').waitFor(); await checkLayout(small); await shot(small, 'ki-handy');
    // Schließen und neu laden: Die Vorschläge sind noch da.
    await small.reload(); await small.locator('.topbar').getByRole('button', { name: 'Frag Klarbuch' }).tap(); await sheet.getByText('3 Belege warten noch auf deine Bestätigung.').waitFor(); await sheet.getByRole('button', { name: 'Ansehen' }).tap();
    await sheet.getByRole('button', { name: 'Alle 3 bestätigen' }).tap(); await sheet.getByText('Liegt bei den Dokumenten').waitFor(); await checkLayout(small);
    assert.equal((await entries()).every(entry => entry.file_name), true); assert.equal((await entries()).length, 5);
    await page.keyboard.press('Escape'); await page.goto(server.origin + '/neu/'); await page.locator('.topbar').getByRole('button', { name: /Frag Klarbuch/ }).click(); await page.locator('dialog.ask').getByLabel('Belege hochladen', { exact: true }).waitFor(); await shot(page, 'ki-rechner'); await checkLayout(page);
  }, { env: ai.env, allowed: [/400 \(Bad Request\)/] });
} finally { await ai.stop(); }
