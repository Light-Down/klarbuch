// Einnahmenübersicht: Zeitraum, was mitzählt, CSV und Druckansicht, Aufrufe.
import assert from 'node:assert/strict';
import { incomeOverview, overviewCsv, overviewHtml, validateRange } from '../server/books/income-overview.ts';
import { klarbuch } from './fixtures/klarbuch.mjs';

const income = (id, date, amount, values) => ({
  id,
  date,
  amount,
  description: 'Paarshooting',
  type: 'income',
  classification: 'operating',
  ...values,
});
const figures = (entries, from, to) => (({ count, total }) => [count, total])(incomeOverview({ entries }, from, to));
const sample = [income('x', '2026-03-01', 12345), income('y', '2026-04-01', 20000)];
assert.deepEqual(figures(sample, '2026-01-01', '2026-12-31'), [2, 32345]);
assert.deepEqual(figures(sample, '2026-04-01', '2026-04-01'), [1, 20000]);
assert.deepEqual(figures(sample, '2027-01-01', '2027-12-31'), [0, 0]);
for (const range of [
  ['2026-02-30', '2026-03-01'],
  ['2026-10-02', '2026-10-01'],
  ['', '2026-10-01'],
])
  assert.throws(() => validateRange(...range));

// Ausgaben, Privates und Storniertes zählen nicht. Formeln aus Beschreibungen werden in der CSV entschärft.
const day = '2026-01-01',
  mixed = [
    income('a', day, 12345, { description: '=HYPERLINK("x")' }),
    income('b', day, 900, { type: 'expense' }),
    income('c', day, 900, { classification: 'private' }),
    income('d', day, 900, { archived: 1 }),
  ];
assert.deepEqual(figures(mixed, day, day), [1, 12345]);
const report = incomeOverview({ entries: mixed }, day, day),
  csv = overviewCsv(report);
assert.match(csv, /^\ufeff[^]*"'=HYPERLINK[^]*/);
assert.match(csv, /123,45/);
assert.ok(!csv.includes('Beleg'));
for (const text of [/Erika Beispiel Fotografie/, /01\.01\.2026/, /123,45/]) assert.match(overviewHtml(report), text);
const script = overviewHtml({ ...report, rows: [{ ...report.rows[0], customer: '<script>x</script>' }] });
assert.match(script, /&lt;script&gt;x&lt;\/script&gt;/);

// Buchhaltung und Testumgebung antworten gleich, das Sichern verlangt die eigene Herkunft.
const url = '/api/local/income-overview?from=2026-01-01&to=2026-12-31';
const test = klarbuch({ name: 'overview' }),
  main = klarbuch({ name: 'overview-main', environment: { id: 'main', label: 'Buchhaltung', testing: false } });
const served = await test.send(url + '&format=csv');
assert.equal(served.headers.get('Content-Type'), 'text/csv; charset=utf-8');
assert.match(await served.text(), /Einnahme|Datum/);
await assert.rejects(test.api('/api/local/export-save-as', {}, { headers: { Origin: 'http://evil.invalid' } }), /akzeptiert/);
assert.deepEqual(await main.api(url), await test.api(url));
test.close();
main.close();
console.log('Einnahmenübersicht: Zeiträume, Ausschlüsse, CSV-Formelschutz, Aufrufe und Herkunftsprüfung bestanden');
