// Einkommensteuer: Tarif 2026, Szenarien, Eingaben prüfen und die Schnittstelle samt Speichern und Jahreswechsel.
import assert from 'node:assert/strict';
import { calculateTax, defaults, hardship, incomeTax2026, solidarity2026, validateTaxInput } from '../server/tax/income-tax.ts';
import { foreignServices } from '../server/tax/foreign-services.ts';
import { MONTH_FIELDS } from '../server/tax/model.ts';
import { klarbuch } from './fixtures/klarbuch.mjs';

// Statutory 2026 formula fixtures calculated independently with decimal arithmetic.
const tariff = [[0, 0], [12348, 0], [12349, 0], [17799, 1034], [17800, 1035], [20000, 1570], [30000, 4217], [40000, 7209], [69878, 18213], [69879, 18213], [277825, 105550], [277826, 105551], [20000.99, 1570], [80000, 22464]];
for (const [income, tax] of tariff) assert.equal(incomeTax2026(Math.round(income * 100)), tax * 100, String(income));
for (const [tax, soli] of [[2246400, 25156], [2035000, 0], [2035100, 11], [4000000, 220000]]) assert.equal(solidarity2026(tax), soli);
for (const [side, employee, relief] of [[41000, true, 41000], [60000, true, 22000], [82000, true, 0], [40000, false, 0]]) assert.equal(hardship(side, employee), relief);

const business = { preliminaryResult: 300000, income: 300000, operatingExpense: 0, depreciation: 0, pending: [], unassigned: [] };
const month = { state: 'actual', ...Object.fromEntries(MONTH_FIELDS.map(key => [key, 0])), gross: 250000, pension: 23250, health: 20000, care: 4500, unemployment: 3250, miniGross: 30000 };
/** Vollständige Angaben für 2026. first ändert den Januar, ein Wert undefined lässt das Feld weg. */
const complete = (values = {}, first = {}) => {
  const input = { ...defaults(), businessComplete: true, ...values };
  input.months = input.months.map((old, index) => ({ ...old, ...month, ...(index === 0 && first) }));
  return JSON.parse(JSON.stringify(input));
};
const calculate = (values, first, options) => calculateTax(complete(values, first), business, options);
const part = (object, expected) => assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, object[key]])), expected);

// Beide Minijob-Varianten
const base = calculate({}, {}, { month: 10 }), [flat, individual] = base.scenarios;
assert.equal(base.scenarios.length, 2); assert.equal(base.complete, true); assert.equal(individual.wages, 3360000);
part(flat, { wages: 3000000, retirement: 279000, basicHealth: 230400, healthDeduction: 284400 });
assert(individual.withBusiness.total > flat.withBusiness.total);
const fixed = calculate({ minijobTaxation: 'flat' }, { miniWageTax: 5000 });
assert.equal(fixed.scenarios[0].paid.incomeTax, 0); assert(fixed.warnings.some(text => text.includes('nicht anrechenbar')));

// Geplante Monate zählen erst als erwartet, Vorauszahlungen und Rücklage sofort.
const planned = { state: 'planned', wageTax: 10000 }, [first] = calculate({}, planned).scenarios;
assert.equal(first.paid.incomeTax, 0); assert.equal(first.expectedPaid.incomeTax, 10000);
const [prepaid] = calculate({ advanceIncomeTax: 15000, savedReserve: 10000 }, planned).scenarios;
assert.equal(prepaid.paid.incomeTax, 15000); assert.equal(prepaid.reserve, Math.max(0, prepaid.owed - 10000));

// Homeoffice-Pauschale und anteilige Telefon-/Internetkosten senken den Gewinn; die Pauschale ist auf 1.260 € gedeckelt.
part(calculate({ homeOfficeDays: 50, sharedMonthly: 4000, sharedPercent: 50, sharedMonths: 6 }), { allowances: { homeOffice: 30000, shared: 12000, total: 42000 }, profit: 300000 - 42000, profitBeforeAllowances: 300000 });
const homeOffice = values => calculate(values).allowances.homeOffice;
assert.equal(homeOffice({ homeOfficeDays: 210, sharedPercent: 50, sharedMonths: 6 }), 126000);
assert.throws(() => calculate({ homeOfficeDays: 211 })); assert.equal(calculate({ homeOfficeDays: undefined }).allowances.total, 0);
// Homeoffice-Tage als Liste: gleiche Tage zählen einmal, die Liste ersetzt eine kleinere Zahl, falsche Tage werden abgelehnt.
const homeOfficeDates = ['2026-11-03', '2026-10-01', '2026-10-01'];
assert.equal(homeOffice({ homeOfficeDays: 1, homeOfficeDates }), 1200); assert.equal(homeOffice({ homeOfficeDays: 44, homeOfficeDates }), 26400);
assert.deepEqual(validateTaxInput(complete({ homeOfficeDates })).homeOfficeDates, ['2026-10-01', '2026-11-03']);
assert.deepEqual(validateTaxInput(complete({ homeOfficeDates: undefined })).homeOfficeDates, []);
for (const bad of [['2027-01-01'], ['2026-02-30'], ['x'], '2026-01-01']) assert.throws(() => validateTaxInput(complete({ homeOfficeDates: bad })));

// Verlust, fehlende und falsche Angaben
const loss = calculate({ plannedExpense: 500000 }); assert.equal(loss.profit, -200000); assert(loss.scenarios[0].additionalBusinessTax <= 0);
assert.equal(calculateTax(defaults(), business).complete, false); assert.equal(calculate({}, { gross: null }).complete, false);
assert.throws(() => calculate({ year: 2025 }), /ab 2026/); assert.throws(() => calculate({ plannedIncome: -1 }), /Geldbeträge/);
assert.throws(() => calculate({}, { state: 'none' }), /ohne Einkommen/);

// Jahreswechsel: 2027 rechnet mit den Werten 2026 (Tarif 2027 noch nicht beschlossen) und sagt das.
const this26 = calculate({}, {}, { month: 12 }), next27 = calculate({ year: 2027 }, {}, { month: 12 });
part(next27, { year: 2027, tariffYear: 2026, provisional: true }); assert(next27.warnings[0].includes('noch nicht beschlossen')); assert.equal(this26.provisional, false);
assert.deepEqual(next27.scenarios.map(item => item.owed), this26.scenarios.map(item => item.owed));
const monthsLeft = (year, now) => calculate({ year }, {}, { now: new Date(now) }).scenarios[0].remainingMonths;
assert.equal(monthsLeft(2027, '2026-12-10T12:00:00Z'), 12); assert.equal(monthsLeft(2026, '2027-01-05T12:00:00Z'), 1);

// Schnittstelle
const path = '/api/local/income-tax', place = klarbuch({ name: 'tax' }), { api, db, store } = place;
const main = klarbuch({ name: 'tax-main', environment: { id: 'main', label: 'Buchhaltung', testing: false }, origin: 'http://127.0.0.1:8787', bankSource: 'off' });
const count = (table, where = '1') => db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get().n;
const written = () => count('settings', "key LIKE 'income-tax/%'") + count('audit_events', "entity_id LIKE 'income-tax/%'");
try {
  // § 13b: ausländische Anbieter mit und ohne Beleg, private Kategorien und andere Jahre zählen nicht.
  const add = (id, date, description, amount, note = '') => db.prepare("INSERT INTO entries (id,date,type,description,category,amount,classification,note,archived,created,version) VALUES (?,?,'expense',?,'Software & Abos',?,'operating',?,0,'x',1)").run(id, date, description, amount, note);
  add('f1', '2026-05-01', 'Tailscale VPN', 449); add('f2', '2026-06-01', 'Claude Abo', 1714, '21,42 €, davon 80 % geschäftlich'); add('f3', '2025-06-01', 'Adobe', 1000); add('f4', '2026-06-02', 'IONOS Domain', 150);
  assert.deepEqual(foreignServices(db, 2026), [{ vendor: 'Anthropic (Claude)', gross: 2142, count: 1, status: 'unknown' }, { vendor: 'Tailscale', gross: 449, count: 1, status: 'unknown' }]);
  // Rechnung ohne Steuer zählt als „ohne“, eine PayPal-Zahlungsbestätigung sagt nichts aus.
  const drafts = [['f1', 'Beleg für Ihre Zahlung an Tailscale.pdf'], ['f2', 'Invoice-1.pdf']].map(([entry_id, file_name]) => ({ entry_id, file_name, extraction: '{"vat":0}' }));
  const withDrafts = { prepare: sql => /FROM receipt_drafts/.test(sql) ? { all: () => drafts } : /sqlite_master/.test(sql) ? { get: () => 1 } : db.prepare(sql) };
  assert.deepEqual(foreignServices(withDrafts, 2026).map(item => item.status), ['none', 'unknown']); db.prepare("DELETE FROM entries WHERE id LIKE 'f_'").run();

  // Rechnen speichert nichts, Speichern legt weder Buchung noch Rechnung an und schreibt ein Protokoll.
  const start = await api(path + '?year=2026'); assert.equal(start.input.version, 0);
  assert.deepEqual(await main.api(path + '?year=2026'), start, 'Buchhaltung und Testumgebung rechnen gleich');
  await api(path + '/calculate?year=2026', complete()); assert.equal(written(), 0);
  await assert.rejects(() => api(path + '?year=2026', complete(), { headers: { Origin: 'http://evil.invalid' } }), /akzeptiert/);
  assert.equal((await api(path + '?year=2026', complete())).input.version, 1); assert.equal(written(), 2);
  assert.equal(count('entries') + count('invoices'), 0);
  await assert.rejects(() => api(path + '?year=2026', complete()), /inzwischen/); assert.equal((await api(path + '?year=2026')).input.version, 1);

  // Neues Jahr: Durchschnittslohn als Plan, Rücklage nach Monat, eigener Stand nach dem Speichern.
  const next = await api(path + '?year=2027'), [january] = next.input.months; assert.equal(next.carriedFrom, 2026);
  part(next.input, { year: 2027, version: 0 }); part(january, { state: 'planned', gross: 250000 }); assert.equal(next.result.provisional, true);
  const reserve = month => api(path + '/reserve?month=' + month), early = await reserve('2027-01');
  part(early, { month: '2027-01', year: 2027, carried: true }); assert(early.rate > 0); part(await reserve('2026-12'), { year: 2026, carried: false });
  await assert.rejects(() => reserve('2025-12'), /ab 2026/); await assert.rejects(() => reserve('2027-13'), /Ungültiger Monat/);
  assert.equal((await api(path + '?year=2027', next.input)).input.version, 1); assert.equal((await api(path + '?year=2027')).carriedFrom, null);
  await assert.rejects(() => api(path + '?year=2027', { ...complete(), version: 1 }), /Steuerjahr passt nicht/);
} finally { place.close(); main.close(); }
const restarted = klarbuch({ temp: place.temp });
try { assert.equal(restarted.settings.get('income-tax/2026').version, 1, 'bleibt nach dem Neustart'); } finally { restarted.close(); }
console.log('income-tax: ok');
