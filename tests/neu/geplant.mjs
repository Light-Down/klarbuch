// Was erst später dran ist: Zahlungsplan im Editor anlegen, ruhige Karte „Geplant“, keine Zahl an der Navigation, Kundenakte
// und Nachtrag einer Anzahlung, die nicht aus Klarbuch kam. Am Rechner und am Handy.
import assert from 'node:assert/strict';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { day as today, sender, twice } from '../fixtures/rechnungen.mjs';

const nextYear = Number(today.slice(0, 4)) + 1, wedding = nextYear + '-05-22', german = day => day.split('-').reverse().join('.');
const [year, month] = today.split('-').map(Number), first = new Date(Date.UTC(year, month, 1, 12)).toISOString().slice(0, 10);

await neuTest('Geplante Rechnungen', async ({ server, api, open, phone }) => {
  const find = async name => (await api('/api/invoices')).filter(row => JSON.parse(row.data).customer === name);
  const page = await open('invoices'); await page.locator('.inv-table').waitFor();
  const badge = async () => (await page.locator('nav a[href$="/invoices"] .badge').first().textContent()).trim(), before = await badge(), tasks = () => page.locator('.inv-tasks').innerText();

  // ---------- Zahlungsplan im Editor ----------
  await page.goto(server.origin + '/neu/invoices/new');
  await page.getByLabel('Empfänger oder Unternehmen').fill('Firma Muster'); await page.getByLabel('Anschrift', { exact: true }).fill('Beispielallee 2\n12345 Musterstadt');
  await page.getByLabel('Leistung', { exact: true }).fill('Betreuung'); await page.getByLabel('Einzelpreis').fill('500');
  await page.getByRole('button', { name: 'in 3 Rechnungen' }).click();
  assert.equal(await page.getByLabel('Erste Rechnung am').inputValue(), first, 'nächster Monatserster');
  assert.deepEqual((await page.locator('.plan-parts li').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').split(' ')[1]), ['167,00', '167,00', '166,00']);
  await page.getByText('Aktuell, ohne Rechnungsnummer').waitFor(); assert.match(await page.frameLocator('.preview-paper iframe').locator('body').innerText(), /Teilrechnung 1 von 3/); await checkLayout(page);
  await page.getByRole('button', { name: 'Anzahlung', exact: true }).click(); assert.equal(await page.locator('.plan-parts').count(), 0, 'nur für gewöhnliche Rechnungen');
  await page.getByRole('button', { name: 'Rechnung', exact: true }).click(); assert.equal(await page.getByLabel('Rechnungsdatum').inputValue(), today);
  await page.getByRole('button', { name: 'in 3 Rechnungen' }).click();
  await page.getByRole('button', { name: '3 Entwürfe speichern' }).evaluate(twice);
  await page.getByText('Geplant für den ' + german(first)).waitFor(); await page.getByText('0,00 € von 500,00 € bezahlt').waitFor(); await checkLayout(page);
  assert.equal((await find('Firma Muster')).length, 3); assert.equal(await page.getByRole('button', { name: 'Ausstellen' }).count(), 0);

  // ---------- Anzahlung zu einem künftigen Termin, außerhalb von Klarbuch verschickt ----------
  await api('/api/sender', sender);
  const income = (await api('/api/entries')).find(entry => entry.description === 'Mini-Shooting');
  await page.goto(server.origin + '/neu/invoices?nachtragen=1');
  const dialog = page.getByRole('dialog', { name: 'Bezahlte Rechnung nachtragen' });
  await dialog.getByRole('button', { name: 'Anzahlung', exact: true }).click();
  for (const [name, value] of [['Ursprüngliche Rechnungsnummer', 'ALT-8'], ['Kunde / Unternehmen', 'Ida Muster'], ['Empfängeranschrift', 'Altweg 3\n12345 Musterstadt'], ['Leistung des ganzen Auftrags', 'Hochzeitsreportage'], ['Verwendungszweck der Überweisung', 'ALT-8'], ['Grundlage / Zahlungsnachweis', 'Kontoauszug']]) await dialog.getByRole('textbox', { name }).fill(value);
  await dialog.getByLabel('Ursprüngliches Rechnungsdatum').fill(income.date); await dialog.getByLabel('Termin des Auftrags').fill(wedding);
  await dialog.getByLabel('Zahlung in Klarbuch').selectOption(income.id); await dialog.getByLabel(/gemäß § 19/).check();
  const next = dialog.getByRole('button', { name: 'PDF-Vorschau prüfen' }); await next.click(); await dialog.getByText('Bitte den Preis des ganzen Auftrags eintragen').waitFor();
  await dialog.getByLabel('Preis des ganzen Auftrags').fill('1000'); await checkLayout(page); await next.click(); await dialog.getByTitle('Rekonstruktions-PDF Vorschau').waitFor();
  await dialog.getByRole('button', { name: 'Nachtragung speichern' }).click();
  await page.getByText('Am ' + german(wedding) + ' schlägt Klarbuch dir die Schlussrechnung vor.').waitFor();
  const [ida] = await find('Ida Muster'); assert.deepEqual([ida.kind, ida.total, ida.payments[0].entry_id], ['advance', 15000, income.id]);

  // ---------- Ruhe bis zum Tag ----------
  await page.goto(server.origin + '/neu/invoices'); const planned = page.locator('.ko-card', { hasText: 'Klarbuch meldet sich am jeweiligen Tag' }); await planned.waitFor(); await checkLayout(page);
  assert.doesNotMatch(await tasks(), /Firma Muster|Ida Muster/); assert.equal(await badge(), before);
  await planned.getByRole('button', { name: 'Alle 4 anzeigen' }).click(); assert.equal(await planned.locator('li').count(), 4);
  assert.match((await planned.locator('li', { hasText: 'Ida Muster' }).innerText()).replace(/\s+/g, ' '), new RegExp('Schlussrechnung · Anzahlung 150,00 € bezahlt 850,00 € ' + german(wedding)));
  await page.goto(server.origin + '/neu/'); await page.locator('.kpi-row, .ko-kpi').first().waitFor(); assert.doesNotMatch(await page.locator('main').innerText(), /Ida Muster ist bezahlt, die Schlussrechnung fehlt/);
  // Am Termin selbst: vorgestellte Uhr statt Warten.
  const later = await page.context().newPage(); await later.clock.setFixedTime(new Date(wedding + 'T10:00:00Z')); await later.goto(server.origin + '/neu/invoices'); await later.locator('.inv-tasks').waitFor();
  const more = later.locator('.inv-tasks + .ko-btn'); if (await more.count()) await more.click();
  assert.match(await later.locator('.inv-tasks').innerText(), /Ida Muster hat die Anzahlung ALT-8 bezahlt/); await later.close();

  // ---------- Kundenakte und Handy ----------
  const { projects, invoices } = await api('/api/local/crm'), project = projects.find(entry => entry.id === invoices.find(invoice => invoice.id === ida.id).projectId);
  const small = await phone('crm/customers?id=' + encodeURIComponent(project.contactId)); await small.getByText('Die Schlussrechnung ist für den ' + german(wedding) + ' geplant.').waitFor(); await checkLayout(small);
  await small.goto(server.origin + '/neu/invoices/new'); await small.getByRole('button', { name: 'in 3 Rechnungen' }).tap(); await checkLayout(small);
  small.once('dialog', prompt => prompt.accept()); await small.goto(server.origin + '/neu/invoices'); await small.getByText('Klarbuch meldet sich am jeweiligen Tag').waitFor(); await checkLayout(small);
  await small.locator('.inv-rows a', { hasText: 'Firma Muster' }).first().tap(); await small.getByText('Zahlungsplan').waitFor(); await checkLayout(small);
  await small.goto(server.origin + '/neu/invoices/' + ida.id); await small.getByRole('button', { name: 'Weitere Aktionen' }).tap(); await small.getByRole('menuitem', { name: 'Schlussrechnung vorbereiten' }).tap(); await small.waitForURL(/\/invoices\/[0-9a-f-]+$|\/edit$/);
  const final = (await find('Ida Muster')).find(row => row.kind === 'final'); assert.deepEqual([final.total, final.remaining, JSON.parse(final.data).date], [100000, 85000, wedding]);
}, { allowed: [/about:srcdoc/] });
