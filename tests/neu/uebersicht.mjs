// Übersicht: Beträge auf den Cent, Aufgaben, Jahresverlauf mit Monatsklick, Grenzen, Ausfall einer Quelle.
import assert from 'node:assert/strict';
import {
  bills,
  cashflow,
  focusMonth,
  invoiceTodos,
  monthly,
  openBills,
  receiptTodo,
  scale,
  yearFigures,
} from '../../web/src/screens/overview/figures.ts';
import { filterOf, select } from '../../web/src/screens/entries/list.ts';
import { limits, turnoverText } from '../../web/src/screens/limits/rules.ts';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

const press = (place, name) => place.getByRole('button', { name }).click();

const digits = text => {
  const raw = text.replace(/[−–]/g, '-').replace(/[^\d,-]/g, '');
  return Number(raw.replace(',', ''));
};
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date()),
  year = Number(day.slice(0, 4)),
  last = year - 1;

// Rechnung für sich
const month = (income, expense) => ({ income, expense, incomes: 1, expenses: 1 }),
  empty = month(0, 0);
const year12 = [empty, month(1000, 400), month(500, 900), month(0, 200), month(300, 100), ...Array(7).fill(empty)];
assert.equal(focusMonth(year12, 2026, '2026-06-10'), 5);
assert.equal(focusMonth(year12, 2025, '2026-06-10'), 4);
assert.equal(focusMonth(Array(12).fill(empty), 2025, '2026-06-10'), 11);
assert.deepEqual(
  [yearFigures(year12, 4).average, yearFigures(year12, 4).percent, yearFigures(year12, 0).before, yearFigures(year12, 0).percent],
  [500, -80, null, null],
);
const flow = cashflow(year12, 2026, '2026-06-10');
assert.deepEqual(
  flow.points.map(point => [point.month, Math.round(point.total), point.forecast]),
  [
    [1, 600, false],
    [2, 200, false],
    [3, 0, false],
    [4, 200, false],
    [5, 200, false],
    [6, 67, true],
    [7, -67, true],
    [8, -200, true],
  ],
);
assert.deepEqual(cashflow(Array(12).fill(empty), 2026, '2026-01-05').shown, [0]);
for (const values of [[0], [5], [-89176, 0], [123456, -20], [0.5]]) {
  const { from, to, ticks } = scale(values);
  assert.ok(from <= Math.min(0, ...values) && to >= Math.max(0, ...values) && to > from && ticks.length <= 8, String(values));
}
const tax = { year: 2026, current: 2_100_000, previousRecorded: 0, prior: 1_000_000, founding: false, status: 'ok', config: {} };
assert.deepEqual(
  limits(tax).map(item => [item.limit, item.warn]),
  [
    [2_500_000, true],
    [10_000_000, false],
  ],
);
assert.equal(limits({ ...tax, founding: true }).length, 1);
assert.equal(turnoverText({ ...tax, limit: 10_000_000 }).replace(/\s/g, ' '), 'Umsatz 2026: 21.000 € von 100.000 €');
assert.equal(turnoverText({ ...tax, limit: 10_000_000, status: 'unconfigured' }).replace(/\s/g, ' '), 'Umsatz 2026: 21.000 €');
// Fehlende Belege: dieselbe Zahl wie in der Liste, zu der der Knopf führt. Anschaffungen zählen mit, Privates und Rechnungszahlungen nicht.
const cost = (id, extra = {}) => ({
    id,
    date: '2026-05-01',
    type: 'expense',
    amount: 100,
    classification: 'operating',
    category: 'Technik',
    description: id,
    note: '',
    file_name: null,
    created: '2026-05-01',
    ...extra,
  }),
  costs = [
    cost('a'),
    cost('b', { classification: 'asset' }),
    cost('c', { classification: 'private' }),
    cost('invpay:d'),
    cost('e', { file_name: 'x.pdf' }),
    cost('f', { date: '2025-05-01' }),
  ];
const [gap] = receiptTodo(costs, 2026),
  listed = select(costs, filterOf(new URLSearchParams(gap.to.split('?')[1]), '2026-06-10'));
assert.match(gap.text, /^Zu 2 Ausgaben/);
assert.deepEqual(listed.rows.map(entry => entry.id).sort(), ['a', 'b']);
const bill = (id, extra, data = {}) => ({
  id,
  number: 'RE-' + id,
  kind: 'standard',
  status: 'open',
  total: 100,
  remaining: 100,
  created: '2026-06-01',
  payments: [],
  ...extra,
  data: JSON.stringify({ customer: 'Muster ' + id, dueDate: '2026-06-09', ...data }),
});
const list = bills(
  [
    bill('1', {}),
    bill('2', { number: null }),
    bill('3', { kind: 'advance', status: 'paid', remaining: 0 }),
    bill('4', { kind: 'advance', status: 'paid', remaining: 0 }),
    bill('5', { number: null, kind: 'final' }, { sourceAdvanceId: '4' }),
    bill('6', { status: 'cancelled' }),
    bill('7', {}, { draftDeletedAt: '2026-06-01' }),
  ],
  '2026-06-10',
);
assert.deepEqual(openBills(list), { count: 1, sum: 100, lateCount: 1, lateSum: 100 });
const todos = invoiceTodos(list, '2026-06-10');
assert.match(todos.late[0].text, /einen Tag überfällig/);
assert.deepEqual(
  todos.rest.map(item => item.key),
  ['draft', 'final'],
);
assert.equal(todos.rest[1].to, 'invoices/3');

await neuTest(
  'Übersicht: Beträge, Aufgaben, Jahresverlauf, Grenzen, Handy',
  async ({ server, api, open, phone }) => {
    const add = (date, type, amount, extra = {}) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({
        date,
        description: 'Probe ' + amount,
        type,
        amount,
        category: 'Sonstiges',
        classification: 'operating',
        turnover: '0',
        ...extra,
      }))
        f.set(k, v);
      return api('/api/entries', f);
    };
    await add(last + '-02-10', 'income', '1000.55');
    await add(last + '-03-11', 'expense', '333.33');
    await add(last + '-05-12', 'expense', '80.10');
    await add(last + '-05-20', 'income', '19.99');
    await add(day, 'expense', '7.77', { classification: 'private' });
    await add(day, 'income', '0.29');

    const page = await open('');
    await page.locator('.ov-kpi').nth(3).waitFor();
    const entries = await api('/api/entries'),
      kpi = name => page.locator('.ov-kpi', { hasText: name }).locator('.ko-kpi__value').textContent().then(digits);
    const check = async (wanted, label) => {
      const months = Array.from(
        { length: 12 },
        (_, index) => type =>
          entries
            .filter(
              entry =>
                entry.date.startsWith(wanted + '-' + String(index + 1).padStart(2, '0')) &&
                entry.type === type &&
                entry.classification !== 'private',
            )
            .reduce((sum, entry) => sum + entry.amount, 0),
      );
      const [income, expense] = ['income', 'expense'].map(type => months.reduce((sum, month) => sum + month(type), 0)),
        focus = months[focusMonth(monthly(entries, wanted), wanted, day)];
      assert.deepEqual(
        [
          digits(await page.locator('.ov-hero .ko-kpi__value').textContent()),
          ...(await page.locator('.ov-hero dd').allTextContents()).map(digits),
        ],
        [income - expense, income, expense],
        'Jahr, ' + label,
      );
      assert.deepEqual([await kpi('Einnahmen'), await kpi('Ausgaben')], [focus('income'), focus('expense')], 'Monat, ' + label);
    };
    await check(year, 'laufend');
    assert.equal(
      await kpi('Offene Rechnungen'),
      (await api('/api/invoices'))
        .filter(invoice => invoice.number && invoice.kind !== 'cancellation' && invoice.status !== 'cancelled')
        .reduce((sum, invoice) => sum + invoice.remaining, 0),
    );
    assert.equal(await kpi('Zurücklegen'), (await api('/api/local/income-tax/reserve')).monthReserve);
    await page.locator('.ov-todo li', { hasText: 'Bankums' }).waitFor();
    await page.getByLabel('Jahr', { exact: true }).selectOption(String(last));
    await page.getByText('Überschuss ' + last).waitFor();
    await check(last, 'Vorjahr');
    assert.match(page.url(), new RegExp('jahr=' + last));
    assert.equal(yearFigures(monthly(entries, last), 4).surplus, 60711);

    // Monat antippen: Zahlen darunter, Verweis auf die Buchungen des Monats
    await press(page, /^März/);
    await page.locator('.ov-month', { hasText: 'März ' + last }).waitFor();
    assert.match(await page.locator('.ov-month').textContent(), /333,33/);
    await press(page, 'Ein und aus');
    await press(page, /^Februar/);
    await checkLayout(page);
    await page.getByRole('link', { name: 'Buchungen im Februar' }).click();
    await page.locator('.entry-row').waitFor();
    assert.equal(await page.locator('.entry-row').count(), 1);
    assert.match(page.url(), new RegExp('monat=' + last + '-02'));

    // Grenzen einrichten
    await page.goto(server.origin + '/neu/');
    await press(page.locator('.ov-limits'), 'Einrichten');
    const dialog = page.getByRole('dialog');
    await checkLayout(page);
    await press(dialog, 'Speichern');
    await dialog.getByText('Bitte ein Jahr bis').waitFor();
    await dialog.getByLabel('Gründungsjahr').fill(String(last));
    await dialog.getByLabel(/Umsatz im Vorjahr/).fill('1.234,56');
    await dialog.getByLabel('Geschätzte Steuern').fill('500');
    await press(dialog, 'Speichern');
    await page.locator('.ov-limits [role=meter]').nth(1).waitFor();
    assert.deepEqual((await api('/api/tax?year=' + year)).config, {
      startYear: last,
      priorTurnover: 123456,
      estimatedTax: 50000,
      paidAdvances: 0,
    });

    // Handy
    const small = await phone('');
    await small.locator('.ov-kpi').nth(3).waitFor();
    await small.locator('.ov-todo li').first().waitFor();
    await checkLayout(small);
    assert.equal(await small.getByText('Letzte Buchungen').count(), 1, 'nur einmal');
    const invoice = (await api('/api/invoices')).find(row => JSON.parse(row.data).customer === 'Mara Mustermann');
    await small.getByRole('link', { name: /Mara Mustermann ist/ }).tap();
    await small.waitForURL('**/neu/invoices/' + invoice.id);
    await small.goto(server.origin + '/neu/');
    await small.locator('.ov-recent .row').first().tap();
    await small.getByRole('dialog').waitFor();

    // Eine ausgefallene Nebenquelle leert den Bildschirm nicht.
    const partly = await open();
    for (const path of ['invoices', 'local/bank/notes', 'local/income-tax/reserve', 'tax?year=*'])
      await partly.route('**/api/' + path, route =>
        route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Testausfall"}' }),
      );
    await partly.goto(server.origin + '/neu/');
    await partly.getByText('Rechnungen konnten nicht geladen werden.').waitFor();
    await partly.locator('.ov-hero .ko-kpi__value').waitFor();
    assert.ok(await partly.locator('.ov-recent .row').count());
    await checkLayout(partly);
  },
  { allowed: [/status of 400/] },
);

await neuTest(
  'Übersicht ohne Daten',
  async ({ phone }) => {
    const page = await phone('');
    await page.getByText('Nichts zu klären').waitFor();
    await page.getByText('Noch keine Buchungen in').waitFor();
    await checkLayout(page);
  },
  { sample: false },
);
