// ELSTER-Hilfe: richtige Felder und Zeilen, Summen, Prüfpunkte, PDF über die echte Schnittstelle. Nur erfundene Daten.
import assert from 'node:assert/strict'; import fs from 'node:fs';
import { calculateTax, validateTaxInput, defaults, MONTH_FIELDS } from '../server/tax/income-tax.ts';
import { buildElster, euerKey, deadline } from '../server/tax/elster.ts';
import { elsterHtml } from '../server/tax/elster-pdf.ts';
import { startServer, seed, findChrome } from './fixtures/beispiel-server.mjs';

const x = (date, description, category, amount, extra = {}) => ({ date, type: 'expense', description, category, amount, note: '', file_key: 'k', ...extra });
const pay = (date, amount) => ({ date, type: 'income', description: 'RE-1', category: 'Dienstleistungen', amount, note: '', file_key: null });
for (const [category, description, key] of [
  ['Büro & Telefon', 'mobilfix Mobilfunk', 'phone'], ['Büro & Telefon', 'Schreibtisch hell', 'gwg'], ['Büro & Telefon', 'Druckerpapier', 'supplies'],
  ['Material & Waren', 'USB-C-Ladegerät 30 W', 'supplies'], ['Sonstiges', 'Laptop', 'gwg'], ['Sonstiges', 'Bewirtung Kundin', 'hospitality'], ['Sonstiges', 'Steuerberatung', 'advice'], ['Büro & Telefon', 'Reparatur Laptop', 'repair'], ['Miete', 'Fotostudio mit Blitzlicht', 'rooms'], ['Miete', 'Lagerraum für Technik', 'rooms'], ['Material & Waren', 'Griff (Kamerazubehör)', 'supplies'], ['Material & Waren', 'Kabel für Monitor', 'supplies'],
  ['Miete', 'Studiomiete', 'rooms'], ['Miete', 'Kamera-Leasing', 'leasing'], ['Fahrtkosten', '40 km mit dem Privatwagen', 'privateCar'], ['Fahrtkosten', 'Bahnticket', 'otherTravel'],
  ['Software & Abos', 'Bildprogramm', 'it'], ['Unbekannt', 'Irgendwas', 'rest']
]) assert.equal(euerKey({ category, description }), key, description);
assert.equal(deadline(2026), '2027-08-02', '31.07.2027 ist ein Samstag'); assert.equal(deadline(2027), '2028-07-31');

const months = (over = {}) => defaults().months.map(m => ({ ...m, state: 'actual', ...Object.fromEntries(MONTH_FIELDS.map(k => [k, 0])), gross: 250000, wageTax: 20000, churchTax: 1800, pension: 23250, health: 20050, care: 4500, unemployment: 3250, ...over }));
const build = (change, entries, more = {}) => {
  const input = validateTaxInput({ ...defaults(), minijobTaxation: 'flat', businessComplete: true, months: months(), ...change });
  const sum = t => entries.filter(e => (e.type === 'income') === t).reduce((s, e) => s + e.amount, 0), assets = more.assets || [], afa = assets.reduce((s, a) => s + a.depreciation, 0);
  const business = { income: sum(true), operatingExpense: sum(false), depreciation: afa, preliminaryResult: sum(true) - sum(false) - afa, pending: [], unassigned: [], ...more.business };
  const result = calculateTax(input, business);
  return { input, result, m: buildElster({ input, result, entries, today: '2027-01-15', ...more }) };
};
const get = (m, group, key) => m.groups.find(g => g.id === group)?.items.find(i => i.key === key);

const entries = [pay('2026-06-01', 300050), x('2026-06-02', 'Bildprogramm', 'Software & Abos', 1500), x('2026-06-03', 'Schreibtisch', 'Büro & Telefon', 2000, { note: 'Schreibtisch 100,00 €, davon 20 % geschäftlich', file_key: null }), x('2026-06-04', 'mobilfix', 'Büro & Telefon', 300, { description: 'mobilfix Mobilfunk' })];
const assets = [{ name: 'Kamera', date: '2026-07-01', cost: 140000, business_percent: 100, years: 7, method: 'linear', depreciation: 10000 }, { name: 'Lampe', date: '2026-07-01', cost: 20000, business_percent: 100, years: 1, method: 'immediate', depreciation: 20000 }];
const { m, result } = build({ homeOfficeDays: 10, homeOfficeDates: ['2026-10-01'], unionDues: 14150 }, entries, { assets, purchases: [{ amount: 140000 }, { amount: 20000 }], foreign: [{ vendor: 'Wolkendienst', gross: 5000, count: 1, status: 'none' }] });
// Jede Zeile steht fest, damit eine versehentliche Änderung auffällt. Quelle: Vordruck Anlage EÜR 2026.
assert.deepEqual(m.groups[0].items.filter(i => i.amount != null).map(i => [i.key, i.line, i.entry]), [
  ['income', 12, '3.000,50'], ['depreciation', 34, '100,00'], ['gwg', 37, '220,00'], ['phone', 44, '3,00'], ['it', 51, '15,00'], ['homeOffice', 67, '60,00'],
  ['expenseSum', 76, '398,00'], ['profit', 98, '2.602,50'], ['withdrawals', 107, '3.000,50'], ['deposits', 108, '1.638,00']]);
assert.equal(m.profit, result.profit, 'gleicher Gewinn wie die Steuerrechnung');
for (const i of m.groups[0].items) if (i.details.length) assert.equal(i.details.reduce((s, d) => s + d.amount, 0), i.amount, i.key);
assert.equal(get(m, 'g', 'profit').entry, '2.602', 'Gewinn ohne Cent, abgerundet');
assert.equal(get(m, 'n', 'gross').entry, '30.000'); assert.equal(get(m, 'n', 'union').entry, '142', 'Beitrag aufgerundet');
assert.equal(get(m, 'care', 'health').entry, '2.406'); assert.equal(get(m, 'special', 'church').entry, '216');
const titles = m.checks.map(c => c.title).join('|');
for (const t of ['1 Ausgabe ohne Beleg', '9 Homeoffice-Tage ohne Datum', 'Teilweise privat genutzte Geräte', 'Steuer für ausländische Anbieter klären']) assert(titles.includes(t), t + ' fehlt: ' + titles);
assert(!titles.includes('Das Jahr läuft noch')); assert(m.footer.includes('02.08.2027') && m.footer.includes('8 Jahre'));

// Gewerkschaftsbeitrag zählt zusätzlich zum Pauschbetrag (§ 9a Satz 3 EStG), alte gespeicherte Stände ohne das Feld bleiben gültig.
const without = build({}, entries).result.scenarios[0]; assert.equal(without.employment, 3000000 - 123000); assert.equal(result.scenarios[0].employment, 3000000 - 123000 - 14150);
const old = { ...defaults() }; delete old.unionDues; assert.equal(validateTaxInput(old).unionDues, 0);
// Teure Geräte, Verlust, laufendes Jahr, Minijob über Steuerklasse, Jahr ohne hinterlegte Zeilen, Lohn noch nicht erfasst.
const expensive = build({}, [x('2026-05-01', 'Laptop', 'Material & Waren', 120000)]); assert(expensive.m.checks.some(c => c.title === 'Teure Geräte aufteilen')); assert.equal(get(expensive.m, 'euer', 'profit').field, 'Steuerpflichtiger Verlust');
const running = build({}, entries, { today: '2026-12-20' }).m; assert.equal(running.interim, true); assert.match(elsterHtml(running), /Zwischenstand/);
const mini = build({ minijobTaxation: 'individual', months: months({ miniGross: 10000, miniWageTax: 100 }) }, entries).m; assert.equal(get(mini, 'n', 'gross').amount, 3120000); assert.equal(get(mini, 'n', 'wageTax').amount, 241200);
const later = build({ year: 2027 }, []).m; assert.equal(later.formYear, null); assert(later.groups.every(g => g.items.every(i => i.line === null)));
const empty = build({ months: defaults().months }, entries).m; assert.equal(empty.estimate, null); assert.equal(get(empty, 'special', 'church').entry, 'laut Bescheinigung'); assert.equal(get(empty, 'n', 'gross').entry, 'laut Bescheinigung');
// Abzüge aus der Steuerplanung dürfen in der Hilfe nicht verloren gehen.
const other = build({ insurance: 'statutoryNoSickpay', otherInsurance: 20000, otherDeductions: 5000 }, entries).m; assert.equal(get(other, 'care', 'noSickpay').line, 12); assert.equal(get(other, 'care', 'otherInsurance').entry, '200'); assert(other.checks.some(c => c.title === 'Weitere Abzüge selbst zuordnen'));
const insured = build({ insurance: 'privateBasic' }, entries).m; assert.equal(get(insured, 'care', 'privateHealth').line, 23); assert.equal(get(insured, 'care', 'health'), undefined);
// Sofort abgezogene Geräte über 800 € netto sind keine GWG.
const laptop = build({}, entries, { assets: [{ name: 'Laptop', date: '2026-07-01', cost: 150000, business_percent: 100, years: 1, method: 'immediate', depreciation: 150000 }] }).m; assert.equal(get(laptop, 'euer', 'depreciation').amount, 150000); assert(laptop.checks.some(c => c.title.startsWith('Sofort abgezogene')));
const nothing = build({ months: defaults().months.map(m => ({ ...m, state: 'none' })) }, []).m; assert.equal(get(nothing, 'euer', 'income').entry, 'leer lassen'); assert.equal(get(nothing, 'n', 'gross'), undefined);
assert.match(elsterHtml(build({}, [pay('2026-05-01', 100), x('2026-05-02', '<b>Böse</b>', 'Sonstiges', 5)]).m), /&lt;b&gt;Böse/);

process.env.KLARBUCH_CHROME = findChrome();
const server = await startServer({ port: 8841 });
try {
  await seed(server);
  const year = (await server.api('/api/local/income-tax')).input.year, loaded = await server.api('/api/local/income-tax?year=' + year);
  assert.equal(loaded.elster.profit, loaded.result.profit - loaded.input.plannedIncome + loaded.input.plannedExpense + loaded.input.plannedDepreciation);
  const preview = await server.api('/api/local/income-tax/calculate?year=' + year, { ...loaded.input, homeOfficeDays: 5 }); assert.equal(get(preview.elster, 'euer', 'homeOffice').entry, '30,00');
  const saved = await server.api('/api/local/income-tax?year=' + year, { ...loaded.input, unionDues: 12000 }); assert.equal(saved.input.unionDues, 12000); assert(saved.elster.groups.length);
  const r = await fetch(server.origin + '/api/local/income-tax/elster.pdf?year=' + year), bytes = Buffer.from(await r.arrayBuffer());
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf'); assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.match(r.headers.get('content-disposition'), /ELSTER-Ausfuellhilfe-\d{4}\.pdf/);
  if (process.env.ELSTER_PDF) fs.writeFileSync(process.env.ELSTER_PDF, bytes);
} finally { await server.stop(); }
console.log('tax-elster: ok');
