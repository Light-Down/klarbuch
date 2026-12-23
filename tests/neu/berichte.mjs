// Jahresübersicht und Monatsbericht: Rechnung wie in der alten Ansicht (auf den Cent), Dateien vom Server, Klickwege.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { pickMonth, pickYear, reportYears, shiftMonth, yearFigures } from '../../web/src/screens/report/report.ts';

const money = cent => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cent / 100);
/** Lässt report2.js mit einer Attrappe der Seite rechnen und gibt die erzeugten Texte zurück. */
function oldReport(entries, year) {
  const box = {}, categories = {}, totals = {};
  const report = { classList: { contains: () => true }, querySelector: selector => selector === '#rp2-year' ? box : selector === '#categories' ? categories : null };
  const context = { document: { querySelector: selector => selector === '#report' ? report : totals }, rows: () => entries.filter(x => x.date.startsWith(String(year))), year: () => year, money, esc: String, console, window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'report2.js'), 'utf8'), context);
  return { box: box.innerHTML, categories: categories.innerHTML };
}
// Zufällige, aber wiederholbare Buchungen, auch mit privaten und mit krummen Beträgen.
let seedValue = 7; const random = max => (seedValue = (seedValue * 48271) % 2147483647) % max;
const names = ['Material', 'Miete', 'Reisekosten', 'Software & Abos', 'Technik'];
const entries = Array.from({ length: 600 }, () => ({ date: `${2024 + random(3)}-${String(1 + random(12)).padStart(2, '0')}-${String(1 + random(28)).padStart(2, '0')}`, type: random(3) ? 'expense' : 'income', amount: 1 + random(250000), category: names[random(5)], classification: ['operating', 'operating', 'asset', 'private'][random(4)], file_name: random(2) ? 'beleg.pdf' : null }));
for (const year of [2023, 2024, 2025, 2026]) {
  const now = yearFigures(entries, year), old = oldReport(entries, year);
  for (const [label, cent, count] of [['Einnahmen', now.income, now.incomeCount], ['Ausgaben', now.expense, now.expenseCount]]) assert.match(old.box, new RegExp(`${label}</span><strong[^>]*>${money(cent).replace('.', '\\.')}</strong><small>${count} Buchungen`));
  assert.ok(old.box.includes(`>${money(now.surplus)}</strong><small>${now.share === null ? 'noch keine Einnahmen' : now.share + ' % der Einnahmen'}</small>`));
  const months = [...old.box.matchAll(/title="[^:"]+: (.*?) ein, (.*?) aus"/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(months, now.months.map(item => [money(item.income), money(item.expense)]));
  // Die alte Ansicht zählte bei den Kategorien private Ausgaben mit. Ohne sie müssen beide gleich sein.
  const list = oldReport(entries.filter(x => x.classification !== 'private'), year).categories;
  assert.deepEqual([...list.matchAll(/<span>([^<]+)<span class="ko-progress.*?<span class="num">(.*?) <small[^>]*>(\d+) %/g)].map(match => [match[1], match[2], Number(match[3])]), now.categories.map(item => [item.name, money(item.amount), item.percent]));
  assert.equal(now.categories.reduce((sum, item) => sum + item.amount, 0), now.expense);
}
assert.deepEqual([reportYears('2026-12-22')[0], reportYears('2026-12-22').at(-1)], [2027, 2020]);
assert.deepEqual([pickYear('2025', '2026-12-22'), pickYear('1999', '2026-12-22'), pickYear(null, '2026-12-22')], [2025, 2026, 2026]);
assert.deepEqual([pickMonth('2026-02', '2026-12-22'), pickMonth('2026-13', '2026-12-22'), shiftMonth('2026-01', -1), shiftMonth('2026-12', 1)], ['2026-02', '2026-12', '2025-12', '2027-01']);

await neuTest('Berichte', async ({ server, api, open, phone }) => {
  const all = await api('/api/entries'), newest = all.map(entry => entry.date).sort().at(-1), year = newest.slice(0, 4), month = newest.slice(0, 7), figures = yearFigures(all, Number(year));
  const text = locator => locator.innerText().then(value => value.replace(/\s+/g, ' '));

  // Dateien: gleicher Inhalt wie der Export in die Ablage, aber ohne dort etwas abzulegen.
  const archive = path.join(path.dirname(server.dataDir), 'archive'), stored = () => fs.readdirSync(archive, { recursive: true }).map(String).filter(file => /Jahresbuchungen|Jahresuebersicht|Monatsbericht/.test(file));
  const file = query => fetch(server.origin + '/api/local/report-file?' + query);
  const csv = await file('kind=csv&period=' + year), csvText = await csv.text();
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-disposition'), /attachment; filename="\d{4}_Jahresbuchungen\.csv"/);
  assert.equal(csvText.trim().split('\r\n').length, all.filter(entry => entry.date.startsWith(year)).length + 1);
  for (const query of ['kind=annual&period=' + year, 'kind=month&period=' + month]) { const pdf = await file(query); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-'); }
  for (const query of ['kind=quatsch&period=' + year, 'kind=month&period=2026-13', 'kind=csv&period=1999', '']) assert.equal((await file(query)).status, 400, query);
  assert.deepEqual(stored(), []);
  const saved = await api('/api/local/export', { kind: 'csv', period: year });
  assert.equal(stored().length, 1); assert.equal(fs.readFileSync(saved.path, 'utf8'), csvText.replace(/^\ufeff?/, start => fs.readFileSync(saved.path, 'utf8').startsWith('\ufeff') ? '\ufeff' : start));

  for (const [show, agreed] of [[open, 2050], [phone, 3075]]) {
    const page = await show('report'), main = page.locator('main');
    await page.getByRole('heading', { name: 'Jahresübersicht ' + year }).waitFor();
    const kpis = await text(page.locator('.kpi-row'));
    for (const cent of [figures.income, figures.expense, figures.surplus]) assert.ok(kpis.includes(money(cent).replace(/\s/g, ' ')), kpis);
    const annual = await api('/api/annual-preparation?year=' + year);
    await page.getByText('Vorläufiges Ergebnis').waitFor();
    assert.ok((await text(main)).includes(money(annual.preliminaryResult).replace(/\s/g, ' ')));
    await page.getByText('Kamera Beispiel X1').first().waitFor();
    await checkLayout(page);

    // Steuerangaben speichern.
    await page.getByRole('button', { name: /^(Einrichten|Ändern)$/ }).click();
    await page.getByLabel('Gründungsjahr').fill(year);
    await page.getByLabel(/^Umsatz im Vorjahr/).fill('1.234,50');
    await checkLayout(page);
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    const tax = await api('/api/tax?year=' + year); assert.equal(tax.config.priorTurnover, 123450); assert.equal(tax.config.startYear, Number(year));
    await page.getByText('Innerhalb der Kleinunternehmer-Grenzen').waitFor();

    // Export und Einnahmenübersicht.
    if (show === phone) { await page.locator('.page-head').getByRole('button', { name: 'Weitere Aktionen' }).click(); await page.getByRole('menuitem', { name: 'Exportieren' }).click(); } else await page.getByRole('button', { name: 'Exportieren' }).click(); await checkLayout(page);
    let [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Jahres-CSV herunterladen' }).click()]);
    assert.equal(download.suggestedFilename(), year + '_Jahresbuchungen.csv');
    await page.getByRole('button', { name: 'Jahres-CSV in Ablage speichern' }).click();
    await page.getByRole('heading', { name: 'Gespeichert, mit Hinweisen' }).waitFor(); await checkLayout(page);
    await page.getByRole('button', { name: 'Fertig' }).click();
    await page.getByRole('button', { name: 'Einnahmenübersicht …' }).click();
    const income = await api(`/api/local/income-overview?from=${year}-01-01&to=${year}-12-31`);
    await page.getByRole('dialog').getByText(money(income.total)).first().waitFor(); await checkLayout(page);
    await page.getByRole('button', { name: 'CSV für Numbers / Excel' }).click();
    [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV herunterladen' }).click()]);
    assert.match(download.suggestedFilename(), /^Einnahmen_.*\.csv$/);
    await page.getByLabel('Bis').fill(Number(year) - 1 + '-01-01');
    await page.getByText('Bitte einen gültigen Zeitraum eingeben.').waitFor();
    assert.ok(await page.getByRole('button', { name: 'CSV herunterladen' }).isDisabled());
    await page.getByRole('button', { name: 'Schließen', exact: true }).click();

    // Alle Buchungen, leeres Jahr, dann über das Diagramm in den Monat.
    await page.getByText('Alle Buchungen ' + year).click();
    assert.equal(await page.locator('.entry-line').count(), all.filter(entry => entry.date.startsWith(year)).length); await checkLayout(page);
    await page.getByLabel('Jahr', { exact: true }).selectOption('2020');
    await page.getByText('Noch keine Ausgaben in diesem Jahr').waitFor(); assert.match(page.url(), /jahr=2020/); await checkLayout(page);
    await page.getByLabel('Jahr', { exact: true }).selectOption(year);
    await page.locator('button.bar-group').nth(Number(month.slice(5)) - 1).click();
    await page.waitForURL('**/neu/month?monat=' + month);
    const report = await api('/api/month-report?month=' + month);
    await page.getByRole('heading', { name: 'Monats-Check' }).waitFor(); // erst dann ist die Jahresübersicht weg
    await page.locator('.entry-line').first().waitFor();
    assert.equal(await page.locator('.entry-line').count(), report.rows.length);
    assert.ok((await text(page.locator('.kpi-row'))).includes(money(report.surplus).replace(/\s/g, ' ')));
    assert.ok((await text(main)).includes(money(report.openAmount).replace(/\s/g, ' ')));
    for (const invoice of report.open) { assert.ok(invoice.id); assert.equal(await page.locator(`a[href="/neu/invoices/${invoice.id}"]`).count(), 1); }
    await page.getByRole('heading', { name: 'Monats-Check' }).waitFor(); await checkLayout(page);

    // Monatsnotiz: speichern, verworfene Eingabe nachfragen.
    await page.getByRole('button', { name: 'Bearbeiten' }).click();
    await page.getByLabel('Vereinbarter Betrag für den Monat').fill(String(agreed / 100).replace('.', ',')); await page.getByLabel('Vereinbarung und Hinweise').fill('Bericht bitte\nals PDF'); await checkLayout(page);
    await page.getByRole('button', { name: 'Schließen', exact: true }).click();
    await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.deepEqual((await api('/api/month-report?month=' + month)).note, { note: 'Bericht bitte\nals PDF', agreedAmount: agreed, transferredAmount: 0 });
    await page.locator('.note-text').getByText('Bericht bitte').waitFor();
    [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Monats-PDF herunterladen' }).click()]);
    assert.equal(download.suggestedFilename(), month + '_Monatsbericht.pdf');
    await page.getByRole('button', { name: 'Vorheriger Monat' }).click();
    await page.waitForURL('**/neu/month?monat=' + shiftMonth(month, -1));
    await page.context().close();
  }

  // Drucken: hell, ohne Navigation, alle Bereiche offen.
  const page = await open('report');
  await page.locator('.entry-line').first().waitFor({ state: 'attached' });
  await page.emulateMedia({ media: 'print' }); await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.equal(await page.locator('.sidebar').isVisible(), false); assert.ok(await page.locator('.entry-line').first().isVisible());
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
});
