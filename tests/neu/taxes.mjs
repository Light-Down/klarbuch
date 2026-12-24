// Steuern in der neuen Oberfläche: Zahlen wie vom Server, Angaben, Kalender, Lohnmonate, Grenzen, ELSTER.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTaxWorkbook, shareOf } from '../../web/src/screens/taxes/excel.ts';
import { ledger } from '../../web/src/screens/taxes/summary.ts';
import { fillZeros, monthDays, toggleHomeDay, withState } from '../../web/src/screens/taxes/input.ts';
import { abdruck, checkLayout, neuTest } from '../fixtures/neu.mjs';
import { readZip } from '../../server/store/zip-read.ts';

const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()), year = Number(now.slice(0, 4));

// Homeoffice-Tage: Solange alte Tage ohne Datum da sind, bleibt die Anzahl; danach zählt sie mit.
{
  let input = { homeOfficeDays: 2, homeOfficeDates: [] };
  input = toggleHomeDay(input, '2026-10-02'); assert.deepEqual(input, { homeOfficeDays: 2, homeOfficeDates: ['2026-10-02'] });
  input = toggleHomeDay(toggleHomeDay(input, '2026-10-01'), '2026-10-05'); assert.deepEqual(input, { homeOfficeDays: 3, homeOfficeDates: ['2026-10-01', '2026-10-02', '2026-10-05'] });
  input = toggleHomeDay(input, '2026-10-02'); assert.equal(input.homeOfficeDays, 2);
  assert.equal(monthDays(2026, 1).days.length, 28); assert.equal(monthDays(2026, 1).offset, 6, '1.2.2026 ist ein Sonntag'); assert.equal(monthDays(2028, 1).days.at(-1), '2028-02-29');
  assert.equal(fillZeros([{ state: 'actual', gross: null, wageTax: null }])[0].wageTax, 0); assert.equal(fillZeros([{ state: 'actual', gross: null }])[0].gross, null); assert.equal(fillZeros([{ state: 'missing', wageTax: null }])[0].wageTax, null);
  assert.equal(withState({ state: 'actual', gross: 5 }, 'none').gross, 0);
}

// Excel: Byte für Byte dieselbe Datei.
const booking = (date, description, category, amount, note = '') => ({ kind: 'booking', date, description, category, amount, note, field: 'Feld ' + category });
const expenses = [booking('2026-03-04', 'Testwolke · März', 'Software & Abos', 1400), booking('2026-02-04', 'Testwolke · Februar', 'Software & Abos', 1400), booking('2026-04-01', 'Beispielfunk <Tarif> & "Co"', 'Büro & Telefon', 560, 'Abbuchung · 28,00 €, davon 20 % geschäftlich'), booking('2026-05-01', 'Beispielfunk <Tarif> & "Co"', 'Büro & Telefon', 1400, '28,00 €, davon 50 % geschäftlich'), booking('2026-06-01', 'Druckerpapier', 'Büro & Telefon', 899)];
const elster = {
  year: 2026, formYear: 2025, footer: 'Beispiel. Schätzung, keine Steuerberatung.',
  checks: [{ level: 'todo', title: 'Homeoffice-Tage nachtragen', text: 'Für 2 Tage fehlt das Datum.' }, { level: 'info', title: 'Abgabefrist', text: 'Ende Juli.' }],
  groups: [
    { id: 'euer', form: 'Anlage EÜR', lead: 'Einnahmen und Ausgaben deines Geschäfts.', items: [
      { key: 'income', line: 12, field: 'Betriebseinnahmen als Kleinunternehmer', amount: 61900, entry: '619,00', hint: 'Alle Zahlungen', details: [booking('2026-07-01', 'Shooting', 'Sonstiges', 61900)] },
      { key: 'edv', line: null, field: 'Laufende EDV-Kosten', amount: 2800, entry: '28,00', hint: '', details: expenses.slice(0, 2) },
      { key: 'phone', line: 44, field: 'Aufwendungen für Telekommunikation', amount: 1960, entry: '19,60', hint: '', details: [...expenses.slice(2, 4), { kind: 'calc', label: 'Pauschale', calc: '10 € × 20 %', gross: 1000, share: 20, amount: 200 }] },
      { key: 'tools', line: 50, field: 'Arbeitsmittel', amount: 899, entry: '8,99', hint: '', details: expenses.slice(4) },
      { key: 'profit', line: null, field: 'Steuerpflichtiger Gewinn', amount: 56241, entry: null, hint: 'Rechnet ELSTER selbst aus', sum: true, details: [] }] },
    { id: 'none', form: 'Nicht eintragen', lead: '', items: [{ key: 'x', line: 7, field: 'Beispielzuschuss', amount: null, entry: 'leer lassen', hint: 'Steuerfrei', details: [] }] }],
  expenses, flat: [{ label: 'Homeoffice-Pauschale', gross: 1200, share: null, amount: 1200, calc: '2 Tage × 6 €' }, { label: 'Handy', gross: 1000, share: 20, amount: 200, calc: '10 € × 20 %' }]
};
const bytes = async model => Buffer.from(await buildTaxWorkbook(model).arrayBuffer());
assert.deepEqual([abdruck(await bytes(elster)), abdruck(await bytes({ ...elster, expenses: [], flat: [], groups: [] }))], ['e66a63a06ef930d5', '0e0334e8e2d62026']);
assert.deepEqual(['1.042,98 €, davon 20 % geschäftlich', '', 'ohne Anteil'].map(note => shareOf(note, 500)), [{ gross: 104298, share: 20 }, { gross: 500, share: 100 }, { gross: 500, share: 100 }]);

const wages = { state: 'actual', gross: 210000, taxableGross: 205000, wageTax: 12000, churchTax: 1080, soli: 0, pension: 19530, health: 17000, care: 4800, unemployment: 2730, miniGross: 40000, miniWageTax: 0, miniChurchTax: 0, miniSoli: 0, miniPension: 0 };
const path = '/api/local/income-tax?year=' + year, plain = text => text.replace(/\s+/g, ' ').replace(/-/g, '−').replace(/− /g, '−').trim();
const saved = page => page.getByText('Alles gespeichert').waitFor();
/** Schritt öffnen und auf seinen Inhalt warten. */
const step = async (page, name) => { await page.getByRole('button', { name }).click(); await page.locator('.tax-step-body').waitFor(); };

await neuTest('Steuern: Zahlen, Angaben, Kalender, Lohn, Grenzen, ELSTER', async ({ api, open, phone, server }) => {
  const { input } = await api(path);
  await api(path, { ...input, minijobTaxation: 'unknown', months: input.months.map(month => ({ ...month, ...wages })), homeOfficeDays: 2, savedReserve: 1000, advanceIncomeTax: 500 });

  // Überblick: Betrag und Rechenweg, in beiden Minijob-Varianten.
  const page = await open('taxes'); await page.locator('.tax-ledger li').first().waitFor(); await checkLayout(page);
  const { result, elster: model } = await api(path), euroText = cent => plain(new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cent / 100));
  for (const [variant, id] of [[/pauschal/, 'flat'], [/Steuerklasse/, 'individual']]) {
    await page.getByRole('button', { name: variant }).click(); const scenario = result.scenarios.find(item => item.id === id);
    await page.locator('.tax-ledger li', { hasText: 'Steuer im Jahr' }).filter({ hasText: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(scenario.withBusiness.total / 100) }).waitFor();
    assert.deepEqual((await page.locator('.tax-ledger li').allInnerTexts()).map(plain), ledger(result, scenario).map(line => plain(line.label + ' ' + euroText(line.amount))), id);
    assert.equal(scenario.withBusiness.total, scenario.withBusiness.incomeTax + scenario.withBusiness.churchTax + scenario.withBusiness.soli); assert.ok(plain(await page.locator('.tax-ledger li').last().innerText()).endsWith(euroText(Math.abs(scenario.owed))));
  }
  await page.getByText('Was schon eingetragen ist').waitFor(); await page.getByText('5 Buchungen:').or(page.getByText('4 Buchungen:')).first().waitFor();

  // ELSTER mit den echten Antworten des Servers: jedes Feld und jeder Wert.
  await page.getByRole('button', { name: 'ELSTER' }).click(); await page.locator('.tax-elster-item').first().waitFor(); await checkLayout(page);
  const elsterRows = await page.locator('.tax-elster-item').evaluateAll(items => items.map(item => [item.querySelector('.row-title').textContent, item.querySelector('strong').textContent]));
  const items = model.groups.flatMap(group => group.items); assert.ok(items.length > 10); assert.deepEqual(elsterRows.map(row => row[0]), items.map(item => item.field));
  for (const [index, item] of items.entries()) if (item.entry !== null) assert.ok(elsterRows[index][1].startsWith(item.entry), item.field);
  await page.getByRole('button', { name: 'Überblick' }).click();

  // Grenzen einrichten.
  await page.getByRole('button', { name: 'Einrichten' }).click(); await checkLayout(page);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click(); await page.getByText('Bitte ein Jahr bis').waitFor();
  await page.getByLabel('Gründungsjahr').fill(String(year)); await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByText('Gründungsjahr: Hier gilt').waitFor(); assert.equal((await api('/api/tax?year=' + year)).config.startYear, year);

  // Angaben am Handy: Vorschlag, sofortige Neuberechnung, Speichern, nichts doppelt.
  const small = await phone('taxes?tab=angaben'); await small.getByText('Deine Angaben').waitFor(); await checkLayout(small); await saved(small);
  await step(small, /Bis Jahresende/); await checkLayout(small);
  const before = await small.locator('.tax-bar strong').innerText();
  await small.getByLabel('Erwartete Einnahmen bis Jahresende').fill('3.000'); await small.getByText('Nicht gespeichert').waitFor();
  await small.waitForFunction(text => document.querySelector('.tax-bar strong').textContent !== text, before);
  assert.equal((await api(path)).input.plannedIncome, 0, 'Vorschau speichert nichts');
  await small.getByLabel('Noch fehlende Ausgaben').fill('abc'); await small.getByRole('button', { name: 'Speichern', exact: true }).click();
  await small.getByText('Bitte zuerst das markierte Feld prüfen.').waitFor(); assert.equal((await api(path)).input.plannedIncome, 0);
  await small.getByLabel('Noch fehlende Ausgaben').fill('12,5'); await small.getByRole('button', { name: 'Speichern', exact: true }).click(); await saved(small);
  { const { input } = await api(path); assert.equal(input.plannedIncome, 300000); assert.equal(input.plannedExpense, 1250); assert.equal(input.savedReserve, 1000); assert.equal(input.advanceIncomeTax, 500); }

  // Homeoffice: zwei alte Tage ohne Datum, dann zählt der Kalender mit. Künftige Tage sind gesperrt.
  await step(small, /Homeoffice/); await checkLayout(small);
  await small.getByText('0 von 2 Tagen haben ein Datum').waitFor();
  const first = small.locator('.tax-home-grid button').first(); await first.click(); assert.equal(await first.getAttribute('aria-pressed'), 'true');
  await small.getByText('1 von 2 Tagen haben ein Datum').waitFor();
  if (now.slice(5, 7) !== '01') { await small.getByRole('button', { name: 'Vorheriger Monat' }).click(); for (const at of [0, 1]) await small.locator('.tax-home-grid button').nth(at).click(); await small.getByText('Alle 3 Tage sind mit Datum eingetragen').waitFor(); }
  await small.getByRole('button', { name: 'Speichern', exact: true }).click(); await saved(small);
  { const { input } = await api(path); assert.equal(input.homeOfficeDates[now.slice(5, 7) === '01' ? 0 : 2], now.slice(0, 8) + '01'); assert.equal(input.homeOfficeDays, now.slice(5, 7) === '01' ? 2 : 3); }

  // Lohn: Monat ändern, Vormonat einsetzen, falsches Steuer-Brutto abfangen, Monat ohne Einkommen.
  await step(small, /Lohn und Minijob/); await checkLayout(small);
  await small.getByRole('button', { name: /^Februar/ }).click(); await checkLayout(small);
  const dialog = small.getByRole('dialog', { name: 'Februar ' + year });
  await dialog.getByLabel('Steuer-Brutto').fill('9.000'); await dialog.getByRole('button', { name: 'Übernehmen', exact: true }).click(); await dialog.getByText('Darf nicht höher sein').waitFor();
  await dialog.getByRole('button', { name: 'Werte vom Vormonat' }).click(); await dialog.getByLabel('Lohnsteuer').fill('130'); await dialog.getByRole('button', { name: 'Übernehmen und weiter' }).click();
  const march = small.getByRole('dialog', { name: 'März ' + year }); await march.getByLabel('Stand').selectOption('none'); await march.getByRole('button', { name: 'Übernehmen', exact: true }).click(); await march.waitFor({ state: 'detached' });
  await small.getByRole('button', { name: 'Leere Abzüge als 0 übernehmen' }).click(); await small.getByText('Es gibt keine leeren Abzüge').waitFor();
  await small.getByRole('button', { name: 'Speichern', exact: true }).click(); await saved(small);
  { const { months } = (await api(path)).input; assert.equal(months[1].wageTax, 13000); assert.equal(months[1].taxableGross, 205000); assert.equal(months[2].state, 'none'); assert.equal(months[2].gross, 0); }

  // Übrige Schritte, Rückfrage beim Verlassen, Verwerfen, Stand von anderswo.
  await step(small, /Handy und Internet/); await small.getByLabel('Davon geschäftlich in %').fill('120'); await small.getByText('Höchstens 100.').waitFor(); await checkLayout(small);
  await small.getByLabel('Steuerjahr').selectOption(String(year + 1)); await small.getByRole('dialog').getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await small.getByRole('button', { name: 'Verwerfen' }).click(); await small.getByRole('dialog').getByRole('button', { name: 'Verwerfen' }).click(); await saved(small);
  await step(small, /Weitere Abzüge/); await checkLayout(small); await small.getByText('Kirchensteuer (Hessen, 9 %)').click(); await small.getByText('Nicht gespeichert').waitFor();
  await api(path, { ...(await api(path)).input, otherSpecial: 777 });
  await small.getByRole('button', { name: 'Speichern', exact: true }).click(); await small.getByText('inzwischen an anderer Stelle geändert').waitFor();
  await small.waitForFunction(() => document.querySelector('.ko-callout')?.getBoundingClientRect().top >= 0);
  await small.getByRole('button', { name: 'Neuen Stand übernehmen' }).click(); await saved(small); assert.equal(await small.getByLabel('Weitere Sonderausgaben').inputValue(), '7,77');
  await small.getByLabel('Steuerjahr').selectOption(String(year + 1)); await small.getByText('Durchschnittslohn aus ' + year).waitFor(); await checkLayout(small);
  await small.getByLabel('Steuerjahr').selectOption('2025'); await small.getByText('gibt es keine Steuerrechnung').waitFor(); await checkLayout(small);

  // ELSTER: erscheint mit der Antwort des Servers. PDF erst nach dem Speichern, Excel aus dem gleichen Modell.
  for (const view of [await phone('taxes'), await open('taxes')]) {
    const asked = [];
    await view.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await view.route(/\/api\/local\/income-tax(\/calculate)?\?/, async route => { asked.push(route.request().method()); const response = await route.fetch(); await route.fulfill({ response, json: { ...await response.json(), elster } }); });
    await view.route(/elster\.pdf/, route => { asked.push('pdf'); return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4' }); });
    await view.reload(); await view.getByRole('button', { name: 'ELSTER' }).click(); await view.getByText('Homeoffice-Tage nachtragen').waitFor(); await checkLayout(view);
    await view.getByRole('button', { name: 'Betriebseinnahmen als Kleinunternehmer kopieren' }).click(); await view.getByText('619,00 kopiert').waitFor(); assert.equal(await view.evaluate(() => navigator.clipboard.readText()), '619,00');
    await view.getByText('2 Buchungen').click(); await view.getByText('Testwolke · März').waitFor(); await checkLayout(view);
    const file = async name => { const [download] = await Promise.all([view.waitForEvent('download'), view.getByRole('button', { name }).click()]); return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) }; };
    const pdf = await file('Als PDF laden'); assert.equal(pdf.name, `Klarbuch-ELSTER-${year}.pdf`); assert.equal(String(pdf.bytes), '%PDF-1.4');
    const excel = await file('Als Excel laden'); assert.equal(excel.name, `Klarbuch-ELSTER-${year}.xlsx`); assert.ok(readZip(excel.bytes).has('xl/worksheets/sheet3.xml'));
    await view.getByRole('button', { name: 'Angaben' }).click(); await step(view, /Bis Jahresende/); await view.getByLabel('Schon zurückgelegt').fill(view.viewportSize().width < 900 ? '20' : '30');
    await view.getByRole('button', { name: 'ELSTER' }).click(); await file('Speichern und PDF laden'); await view.getByRole('button', { name: 'Als PDF laden' }).waitFor();
    assert.equal(asked.at(-1) === 'pdf' || asked.includes('pdf'), true);
  }
  assert.equal((await api(path)).input.savedReserve, 3000);
}, { allowed: [/409/] });
