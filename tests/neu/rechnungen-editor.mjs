// Rechnungseditor der neuen Oberfläche: Rechnen wie bisher auf den Cent, neue Rechnung am Rechner und am Handy, Anzahlung,
// Schlussrechnung, Pakete, Vorschau, Versionskonflikt und Schutz vor verlorenen Eingaben.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { advanceAmount, isValidAdvance, itemsTotal, parseNumber, remainingAfter } from '../../web/src/screens/invoices/editor/calc.ts';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { testBrand } from '../fixtures/smtp-attrappe.mjs';

// Alte Rechnung aus den alten Dateien, mit nachgebauten Feldern statt eines Browsers.
{
  const old = fs.readFileSync(root + 'invoice.js', 'utf8').match(/function invoiceItems\(\)\{.*?\}function updateInvoiceTotal\(\)\{.*?\}(?=\r?\n)/s)?.[0];
  const oldAdvance = fs.readFileSync(root + 'invoice-delivery.js', 'utf8').match(/amount=(mode==='percent'\?Math\.round\(total\*value\/100\):Math\.round\(value\*100\))/)?.[1];
  assert.ok(old && oldAdvance, 'die alte Berechnung steht noch dort');
  let lines = [], advances = [], shown = '';
  const context = vm.createContext({
    document: { querySelectorAll: what => what === '.invoiceline' ? lines.map(line => ({ querySelector: field => ({ value: line[field.slice(5)] }) })) : advances.map((_, value) => ({ value })) },
    $: () => ({ set textContent(text) { shown = text; } }), money: cent => String(cent)
  });
  vm.runInContext(old + ';', context);
  vm.runInContext('var invoiceRecords=[];function oldAdvance(total,mode,value){return ' + oldAdvance + '}', context);
  let seed = 7; const random = max => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let run = 0; run < 3000; run++) {
    const items = Array.from({ length: 1 + random(6) }, () => ({ quantity: (1 + random(run % 3 ? 900 : 90000)) / 100, price: random(run % 5 ? 90000 : 9000000) }));
    lines = items.map(item => ({ description: 'x', quantity: String(item.quantity), unit: '', price: (item.price / 100).toFixed(2) }));
    advances = run % 4 ? [] : [random(5000), random(5000)]; context.invoiceRecords = advances.map((total, id) => ({ id, total }));
    vm.runInContext('updateInvoiceTotal()', context);
    const total = itemsTotal(items), sum = advances.reduce((a, b) => a + b, 0);
    assert.equal(String(total) + (sum ? ' · Restbetrag ' + remainingAfter(total, advances) : ''), shown);
    const percent = (1 + random(10000)) / 100, cents = 1 + random(500000);
    assert.equal(advanceAmount(total, 'percent', percent), context.oldAdvance(total, 'percent', percent));
    assert.equal(advanceAmount(total, 'euro', cents), context.oldAdvance(total, 'euro', Number((cents / 100).toFixed(2))));
  }
  assert.deepEqual(['1', '1,5', '1.25', '0,01', '', 'zwei', '1,234', '-1'].map(parseNumber), [1, 1.5, 1.25, 0.01, null, null, null, null]);
  assert.ok(isValidAdvance(10000, 'euro', 10000) && !isValidAdvance(10000, 'euro', 10001) && !isValidAdvance(10000, 'percent', 101) && !isValidAdvance(10000, 'percent', null) && !isValidAdvance(1, 'percent', 1));
}

const dataOf = invoice => JSON.parse(invoice.data);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (day, days) => new Date(Date.parse(day + 'T12:00:00Z') + days * 864e5).toISOString().slice(0, 10);

await neuTest('Rechnungseditor', async ({ api, open, phone }) => {
  const matchmaker = await testBrand(api, { name: 'Foto-Walk Beispiel', invoiceDesign: 'matchmaker-v1', password: '' });
  const wedding = await testBrand(api, { name: 'Hochzeit Beispiel', invoiceDesign: 'true-love-v1', password: '', invoiceIntro: 'Danke euch.' });
  const invoices = () => api('/api/invoices'), find = async name => (await invoices()).filter(row => dataOf(row).customer === name);
  const price = (page, at = 0) => page.getByLabel('Einzelpreis').nth(at), text = page => page.locator('.invoice-editor').innerText();
  const saved = page => page.waitForURL(url => /\/neu\/invoices\/[0-9a-f-]{36}$/.test(url.pathname));

  // Rechner: Pflichtangaben, drei Positionen, sortieren, löschen, Vorschau, Zahlungsziel, speichern
  let page = await open('invoices/new');
  await page.getByRole('heading', { name: 'Neue Rechnung' }).waitFor();
  assert.match(await text(page), /Die Vorschau erscheint, sobald/); await checkLayout(page);
  await page.getByRole('button', { name: 'Entwurf speichern' }).click();
  await page.getByText('Bitte den Empfänger eintragen.').first().waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.ko-field')?.querySelector('label')?.textContent), 'Empfänger oder Unternehmen');
  await page.getByLabel('Kunde suchen').or(page.getByRole('searchbox', { name: 'Aus der Kundenakte übernehmen' })).fill('gibtsnicht');
  await page.getByText('Kein Kunde gefunden.').waitFor();
  await page.getByRole('searchbox').fill('paul'); await page.getByRole('button', { name: /Paula Beispiel/ }).click();
  assert.equal(await page.getByLabel('Empfänger oder Unternehmen').inputValue(), 'Paula Beispiel');
  assert.equal(await page.getByLabel('E-Mail (optional)').inputValue(), 'paula@example.com');
  await page.getByLabel('Anschrift', { exact: true }).fill('Beispielallee 2\n12345 Musterstadt');
  await page.getByLabel('Leistung', { exact: true }).fill('Shooting'); await page.getByLabel('Menge').fill('1,5'); await price(page).fill('99,99');
  await page.getByRole('button', { name: 'Position hinzufügen' }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.closest('li')?.getAttribute('aria-label')), 'Position 2', 'neue Zeile ist gleich ausgewählt');
  await page.keyboard.type('Bildbearbeitung'); await price(page, 1).fill('45');
  await page.getByRole('button', { name: 'Position hinzufügen' }).click(); await page.keyboard.type('Fahrtkosten'); await price(page, 2).fill('1.012,30');
  await page.getByRole('button', { name: 'Position 3 nach oben' }).click(); await page.getByRole('button', { name: 'Position 2 nach oben' }).click();
  await page.getByRole('button', { name: 'Position 3 entfernen' }).click();
  assert.deepEqual(await page.getByLabel('Leistung', { exact: true }).evaluateAll(all => all.map(input => input.value)), ['Fahrtkosten', 'Shooting']);
  assert.match((await page.locator('.ko-totals .grand').innerText()).replace(/\s+/g, ' '), /Gesamtbetrag 1\.162,29 €/);
  await page.getByRole('button', { name: '30 Tage' }).click(); assert.equal(await page.getByLabel('Fällig am').inputValue(), plus(today, 30));
  await page.getByLabel('Rechnungsdatum').fill(plus(today, -2)); assert.equal(await page.getByLabel('Fällig am').inputValue(), plus(today, 28), 'das Zahlungsziel zieht mit');
  await page.getByRole('button', { name: 'Hochzeit Beispiel' }).click();
  await page.getByText('Aktuell, ohne Rechnungsnummer').waitFor();
  assert.match(await page.frameLocator('.preview-paper iframe').locator('body').innerText(), /Fahrtkosten[\s\S]*Shooting/);
  await checkLayout(page);
  assert.equal((await find('Paula Beispiel')).length, 0, 'die Vorschau speichert nichts');
  // Zweimal schnell gedrückt entsteht ein Entwurf.
  await page.getByRole('button', { name: 'Entwurf speichern' }).evaluate(button => { button.click(); button.click(); });
  await saved(page);
  let [row, ...more] = await find('Paula Beispiel'); assert.equal(more.length, 0); assert.equal(row.total, 116229); assert.equal(row.number, null);
  let data = dataOf(row);
  assert.deepEqual(data.items.map(({ description, quantity, unit, price: cent }) => [description, quantity, unit, cent]), [['Fahrtkosten', 1, 'Stück', 101230], ['Shooting', 1.5, 'Stück', 9999]]);
  assert.equal(data.intro, 'Danke euch.'); assert.equal(data.note, 'Bis bald.'); assert.equal(data.profileId, wedding.id); assert.equal(data.sender, 'Erika Beispiel'); assert.equal(data.customerEmail, 'paula@example.com');

  // Bearbeiten: verlorene Eingaben, neuer Stand von woanders, Konflikt
  await page.goto(new URL('/neu/invoices/' + row.id + '/edit', page.url()).href);
  const customer = page.getByLabel('Empfänger oder Unternehmen'); await customer.waitFor();
  await customer.fill('Paula Beispiel-Neu'); await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByRole('heading', { name: 'Eingaben verwerfen?' }).waitFor(); await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  assert.equal(await customer.inputValue(), 'Paula Beispiel-Neu');
  await api('/api/invoices', { id: row.id, version: row.version, kind: 'standard', data: { ...data, customer: 'Paula Anderswo' } });
  await page.getByRole('button', { name: 'Entwurf speichern' }).click();
  await page.getByText('Dieser Entwurf wurde inzwischen an anderer Stelle geändert.').waitFor(); await checkLayout(page);
  assert.equal((await find('Paula Anderswo')).length, 1, 'nichts still überschrieben'); assert.equal(await customer.inputValue(), 'Paula Beispiel-Neu', 'eigene Eingaben bleiben');
  await page.getByRole('button', { name: 'Meine Fassung speichern' }).click(); await page.locator('dialog').getByRole('button', { name: 'Meine Fassung speichern' }).click();
  await saved(page); assert.equal((await find('Paula Beispiel-Neu'))[0].id, row.id);
  await page.context().close();

  // Handy: Kunde aus dem CRM, Anzahlung in Prozent, Paket, eigener Reiter für die Vorschau
  const lead = (await api('/api/local/crm')).projects.find(project => project.name === 'Tom Muster');
  page = await phone('invoices/new?customer=' + lead.id + '&kind=advance');
  await page.getByLabel('Empfänger oder Unternehmen').waitFor(); assert.equal(await page.getByLabel('Empfänger oder Unternehmen').inputValue(), 'Tom Muster');
  assert.equal(await page.getByRole('button', { name: 'Foto-Walk Beispiel' }).getAttribute('aria-pressed'), 'true');
  await checkLayout(page);
  await page.getByRole('button', { name: 'Paket auswählen' }).tap(); await page.getByText('Noch keine Pakete hinterlegt.').waitFor();
  await page.getByRole('button', { name: 'Eigenes Paket hinterlegen' }).tap();
  await page.getByLabel('Paketname').fill('Paarshooting'); await page.getByLabel('Leistungsbeschreibung').fill('Paarshooting am See · 15 Bilder'); await page.getByLabel('Preis', { exact: true }).fill('349');
  await checkLayout(page); await page.getByRole('button', { name: 'Paket speichern' }).tap();
  await page.getByRole('button', { name: /Paarshooting am See/ }).tap();
  assert.equal((await api('/api/local/invoice-profiles')).profiles.find(brand => brand.id === matchmaker.id).products[0].price, 34900);
  await page.getByRole('button', { name: 'Entwurf speichern' }).tap(); await page.getByText('Bitte eine positive Anzahlung bis zum vollständigen Auftragspreis wählen.').first().waitFor();
  await page.getByRole('button', { name: 'Prozent' }).tap(); await page.getByLabel('Anzahlung in Prozent').fill('30');
  assert.match(await text(page), /Das sind 104,70\s€ von 349,00\s€\./); await checkLayout(page);
  await page.getByLabel('Anschrift', { exact: true }).fill('Beispielallee 2\n12345 Musterstadt');
  await page.getByRole('button', { name: 'Vorschau', exact: true }).tap(); await page.getByText('Aktuell, ohne Rechnungsnummer').waitFor(); await checkLayout(page);
  assert.match(await page.frameLocator('.preview-paper iframe').locator('body').innerText(), /104,70/);
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).tap(); assert.equal(await page.getByLabel('Anzahlung in Prozent').inputValue(), '30', 'der Reiter behält die Eingaben');
  await page.getByRole('button', { name: 'Entwurf speichern' }).tap(); await saved(page);
  [row] = await find('Tom Muster'); data = dataOf(row);
  assert.equal(row.kind, 'advance'); assert.equal(row.total, 10470); assert.equal(data.crmProjectId, lead.id); assert.equal(data.advanceBasis.total, 34900); assert.equal(data.advanceBasis.value, 30);
  assert.equal(data.items[0].description, 'Anzahlung für den vereinbarten Foto-Walk'); assert.match(data.intro, /folgende Anzahlung/);
  assert.equal((await api('/api/local/crm')).invoices.find(item => item.id === row.id).projectId, lead.id, 'liegt im richtigen Vorgang');
  // Gespeichert und wieder geöffnet zeigt der Editor den ganzen Auftrag.
  await page.goto(new URL('/neu/invoices/' + row.id + '/edit', page.url()).href);
  await page.getByLabel('Anzahlung in Prozent').waitFor(); assert.equal(await price(page).inputValue(), '349,00'); assert.equal(await page.getByRole('button', { name: 'Abbrechen' }).isVisible(), true);

  // Schlussrechnung: bezahlte Anzahlung verrechnen, Empfänger übernehmen, zu hohe Anzahlung ablehnen
  await api('/api/invoices/' + row.id + '/issue', {}); await api('/api/invoices/' + row.id + '/pay', { date: today, amount: 10470, idempotencyKey: 'editor-anzahlung-1' });
  await page.goto(new URL('/neu/invoices/' + row.id + '/edit', page.url()).href); await page.getByText('Diese Rechnung ist schon ausgestellt.').waitFor();
  await page.goto(new URL('/neu/invoices/new?kind=final', page.url()).href);
  await page.getByText('Bezahlte Anzahlungen verrechnen').first().waitFor(); await page.locator('.advance-row .checkbox').tap();
  assert.equal(await page.getByLabel('Empfänger oder Unternehmen').inputValue(), 'Tom Muster');
  await page.getByLabel('Leistung', { exact: true }).fill('Paarshooting'); await price(page).fill('100');
  await page.getByRole('button', { name: 'Entwurf speichern' }).tap(); await page.getByText('Die gewählten Anzahlungen sind höher als der Rechnungsbetrag.').first().waitFor();
  await price(page).fill('349'); assert.match(await page.locator('.ko-totals .grand').innerText(), /Restbetrag\s+244,30/);
  await page.getByLabel('Empfänger oder Unternehmen').fill('Tom M.'); await page.getByText('Empfänger und Anschrift müssen auf beiden Rechnungen gleich sein.').waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: 'Aus der Anzahlung übernehmen' }).tap();
  await page.getByRole('button', { name: 'Entwurf speichern' }).tap(); await saved(page);
  const final = (await find('Tom Muster')).find(item => item.kind === 'final'); assert.equal(final.total, 34900); assert.equal(final.remaining, 24430); assert.deepEqual(dataOf(final).advanceIds, [row.id]);

  // Schlussrechnung direkt aus der Anzahlung: mit Auftrag entsteht der Entwurf, ohne Auftrag kommt der Hinweis.
  await page.goto(new URL('/neu/invoices/new?kind=final&advance=' + row.id, page.url()).href); await page.waitForURL(/\/edit$/);
  assert.equal(await price(page).inputValue(), '349,00');
  const plain = await api('/api/invoices', { kind: 'advance', data: { ...data, customer: 'Alma Alt', advanceBasis: undefined, crmProjectId: undefined, items: [{ description: 'Anzahlung', quantity: 1, unit: 'Pauschale', price: 5000 }] } });
  await page.goto(new URL('/neu/invoices/' + plain.id + '/edit', page.url()).href); await page.getByText('Auftragsgrundlage ergänzen').waitFor(); await checkLayout(page);
  assert.match(await page.locator('.save-bar').innerText(), /50,00/);
  await api('/api/invoices/' + plain.id + '/issue', {}); await api('/api/invoices/' + plain.id + '/pay', { date: today, amount: 5000, idempotencyKey: 'editor-anzahlung-2' });
  await page.goto(new URL('/neu/invoices/new?kind=final&advance=' + plain.id, page.url()).href); await page.getByText('Bitte die restlichen Auftragsleistungen ergänzen.').waitFor();
  assert.equal(await page.getByLabel('Empfänger oder Unternehmen').inputValue(), 'Alma Alt'); assert.equal((await find('Alma Alt')).length, 1, 'noch nichts angelegt');

  // Vorlage: Inhalt ja, Verrechnung und Datum nein
  await page.goto(new URL('/neu/invoices/new?copy=' + final.id, page.url()).href); await page.getByLabel('Leistung', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Leistung', { exact: true }).inputValue(), 'Paarshooting'); assert.equal(await page.getByLabel('Rechnungsdatum').inputValue(), today); assert.equal(await page.locator('.advance-row input:checked').count(), 0);
  // Ohne Marke sind die Absenderfelder offen; fällt die Kundenakte aus, geht es von Hand weiter.
  await page.route('**/api/local/crm', route => route.fulfill({ status: 500, json: { error: 'kaputt' } }));
  await page.goto(new URL('/neu/invoices/new?customer=' + lead.id, page.url()).href); await page.getByText('Die Kundenakte konnte nicht geladen werden.').waitFor({ timeout: 15000 });
  await page.getByText('Texte und Absender').tap(); assert.equal(await page.getByLabel('Absender', { exact: true }).inputValue(), 'Erika Beispiel'); await checkLayout(page);
}, { allowed: [/409.*\/api\/invoices/, /500.*local\/crm/] });
