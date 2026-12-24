// Buchungen: Filter und Summen, anlegen mit Beleg, korrigieren, stornieren, Zahlung korrigieren.
import assert from 'node:assert/strict';
import { byMonth, filterOf, receiptProblem, select, sums } from '../../web/src/screens/entries/list.ts';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

const press = (place, name) => place.getByRole('button', { name }).click();

const row = (id, date, type, amount, extra = {}) => ({
  id,
  date,
  type,
  amount,
  description: 'Probe ' + id,
  category: 'Sonstiges',
  note: '',
  classification: 'operating',
  turnover: 0,
  file_name: null,
  created: date,
  version: 1,
  ...extra,
});
const rows = [
  row('a', '2026-03-01', 'income', 10),
  row('b', '2026-03-09', 'expense', 4, { note: 'Zug' }),
  row('c', '2026-02-01', 'expense', 3, { file_name: 'x.pdf' }),
  row('d', '2025-02-01', 'expense', 2),
  row('payment:e', '2026-01-01', 'income', 1),
  row('f', '2026-01-02', 'expense', 8, { classification: 'private' }),
];
const pick = query => select(rows, filterOf(new URLSearchParams(query), '2026-06-01'));
assert.deepEqual(
  pick('').rows.map(entry => entry.id),
  ['b', 'a', 'c', 'f', 'payment:e'],
);
assert.equal(pick('jahr=alle').rows.length, 6);
assert.deepEqual(
  pick('monat=2025-02').rows.map(entry => entry.id),
  ['d'],
);
assert.deepEqual(
  pick('beleg=fehlt').rows.map(entry => entry.id),
  ['b', 'a'],
);
assert.deepEqual(
  pick('q=zug').rows.map(entry => entry.id),
  ['b'],
);
assert.equal(pick('q=probe').elsewhere, 1);
assert.deepEqual(pick('art=expense').counts, { all: 5, income: 2, expense: 3 });
assert.deepEqual(
  byMonth(pick('').rows, 1).map(group => [group.month, group.shown.length, group.income, group.expense]),
  [['2026-03', 1, 10, 4]],
);
assert.ok(
  receiptProblem({ name: 'a.heic', size: 1 }) &&
    receiptProblem({ name: 'a.pdf', size: 11 * 1024 * 1024 }) &&
    !receiptProblem({ name: 'A.JPG', size: 1 }),
);

const cent = text =>
    Number(
      text
        .replace(/[−–]/g, '-')
        .replace(/[^\d,]/g, '')
        .replace(',', ''),
    ),
  day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await neuTest(
  'Buchungen: Filter, anlegen, korrigieren, stornieren, Zahlung korrigieren, Handy',
  async ({ server, api, open, phone }) => {
    const find = async text => (await api('/api/entries')).find(entry => entry.description === text);
    // Summen
    const page = await open('entries');
    await page.locator('.entry-row').first().waitFor();
    await checkLayout(page);
    const now = (await page.locator('.entry-total .num').allTextContents()).map(cent);
    const all = await api('/api/entries');
    assert.deepEqual(now.slice(0, 2), [sums(all).income, sums(all).expense]);

    // Filter stehen in der Adresse und bleiben nach dem Neuladen
    await press(page, /^Ausgaben/);
    await page.getByLabel('Buchungen durchsuchen').fill('kamera');
    await page.waitForFunction(() => document.querySelectorAll('.entry-row').length === 1);
    await page.reload();
    await page.locator('.entry-row', { hasText: 'Kamera Beispiel X1' }).waitFor();
    assert.equal(await page.locator('.entry-row').count(), 1);
    assert.match(page.url(), /art=expense/);
    await page.getByLabel('Buchungen durchsuchen').fill('gibt es nicht');
    await press(page, 'Filter zurücksetzen');
    await page.getByLabel('Kategorie').selectOption('Miete');
    await page.getByText('Studiomiete').waitFor();
    assert.equal(await page.locator('.entry-row').count(), 1);
    await page.getByLabel('Kategorie').selectOption('');
    await page.getByLabel('Monat').selectOption(day.slice(5, 7));
    assert.match(page.url(), new RegExp('monat=' + day.slice(0, 7)));
    assert.equal(await page.locator('.entry-list').count(), 1);
    await page.getByLabel('Monat').selectOption('');
    await page.getByLabel('Nur ohne Beleg').check();
    await page.waitForFunction(() => !document.querySelector('.entry-receipt a'));
    await page.getByLabel('Nur ohne Beleg').uncheck();

    // Neue Ausgabe mit Beleg und Vorschlag aus den eigenen Buchungen
    await page.getByRole('button', { name: 'Neue Buchung' }).first().click();
    const dialog = page.getByRole('dialog');
    await press(dialog, 'Buchung speichern');
    await dialog.getByText('Bitte kurz beschreiben').waitFor();
    await checkLayout(page);
    await dialog.getByLabel('Beschreibung').fill('Bildbearbeitung Abo');
    await dialog.getByText(/Vorschlag aus deinen Buchungen/).waitFor();
    assert.equal(await dialog.getByLabel('Kategorie').inputValue(), 'Software & Abos');
    await dialog.getByLabel('Beschreibung').fill('Neue Leinwand');
    await dialog.getByLabel('Betrag').fill('1.019,29');
    await dialog.getByLabel('Kategorie').selectOption('Material & Waren');
    await dialog.locator('input[type=file]').first().setInputFiles({ name: 'zettel.txt', mimeType: 'text/plain', buffer: png });
    await dialog.getByText('Bitte PDF, JPG, PNG oder XML').waitFor();
    await dialog.locator('input[type=file]').first().setInputFiles({ name: 'leinwand.png', mimeType: 'image/png', buffer: png });
    await press(dialog, 'Buchung speichern');
    await page.getByText('Buchung gespeichert.').waitFor();
    await dialog.waitFor({ state: 'detached' });
    let entry = await find('Neue Leinwand');
    assert.deepEqual(
      [entry.amount, entry.type, entry.category, entry.turnover, entry.date, entry.file_name],
      [101929, 'expense', 'Material & Waren', 0, day, 'leinwand.png'],
    );

    // Korrigieren verlangt einen Grund; verwerfen fragt nach
    await page.locator('.entry-row', { hasText: 'Neue Leinwand' }).click();
    await dialog.getByRole('link', { name: 'Beleg ansehen' }).waitFor();
    assert.match(page.url(), /id=/);
    await checkLayout(page);
    await press(dialog, 'Bearbeiten');
    await dialog.getByLabel('Betrag').fill('19,99');
    await press(dialog, 'Korrektur speichern');
    await dialog.getByText('Bitte einen Grund').waitFor();
    await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
    await press(page, 'Weiter bearbeiten');
    await dialog.getByLabel('Grund der Korrektur').fill('Betrag laut Beleg');
    await press(dialog, 'Korrektur speichern');
    await page.getByText('Korrektur gespeichert.').waitFor();
    entry = await find('Neue Leinwand');
    assert.deepEqual([entry.amount, entry.version, entry.file_name], [1999, 2, 'leinwand.png']);

    // In einem anderen Fenster geändert: Hier wird nichts unbemerkt überschrieben
    const elsewhere = async amount => {
      const now = await find('Neue Leinwand'),
        form = new FormData();
      for (const [key, value] of Object.entries({
        id: now.id,
        version: now.version,
        type: now.type,
        date: now.date,
        description: now.description,
        amount,
        category: 'Sonstiges',
        classification: now.classification,
        turnover: 0,
        note: '',
        reason: 'am Handy',
      }))
        form.set(key, String(value));
      await api('/api/entries', form);
    };
    await page.locator('.entry-row', { hasText: 'Neue Leinwand' }).click();
    await press(dialog, 'Bearbeiten');
    await dialog.getByLabel('Notiz').fill('Mein Text');
    await dialog.getByLabel('Grund der Korrektur').fill('Notiz');
    await elsewhere('99.50');
    await press(dialog, 'Korrektur speichern');
    await dialog.getByText('inzwischen an anderer Stelle geändert').waitFor();
    await dialog.getByText('99,50').waitFor();
    await checkLayout(page);
    await page.waitForFunction(() => {
      const box = document.querySelector('dialog[open] [role=alert]')?.getBoundingClientRect(),
        body = document.querySelector('dialog[open] .dialog-body').getBoundingClientRect();
      return box && box.top >= body.top - 1 && box.bottom <= body.bottom + 1;
    });
    assert.equal(await page.getByText('Bitte neu laden').count(), 0);
    assert.ok(await dialog.getByRole('button', { name: 'Korrektur speichern' }).isDisabled());
    assert.equal((await find('Neue Leinwand')).amount, 9950);
    await press(dialog, 'Neuen Stand laden');
    await page.waitForFunction(() => document.querySelector('dialog[open] .ko-input--amount')?.value === '99,50');
    await press(dialog, 'Abbrechen');
    await dialog.waitFor({ state: 'detached' });

    // Nur die Antwort geht verloren: Der Dialog erkennt die eigene Korrektur
    await page.locator('.entry-row', { hasText: 'Neue Leinwand' }).click();
    await press(dialog, 'Bearbeiten');
    await dialog.getByLabel('Betrag').fill('88');
    await dialog.getByLabel('Grund der Korrektur').fill('Rabatt');
    await page.route('**/api/entries', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fetch();
      await route.abort();
    });
    await press(dialog, 'Korrektur speichern');
    await page.getByText('Korrektur ist trotz der Unterbrechung angekommen.').waitFor();
    await dialog.waitFor({ state: 'detached' });
    await page.unroute('**/api/entries');
    assert.deepEqual([(await find('Neue Leinwand')).amount, (await find('Neue Leinwand')).version], [8800, 4]);

    // Stornieren mit Grund
    await page.locator('.entry-row', { hasText: 'Neue Leinwand' }).click();
    await press(dialog, 'Stornieren');
    const ask = page.getByRole('dialog', { name: 'Buchung stornieren?' });
    await ask.getByLabel('Grund').fill('doppelt erfasst');
    await press(ask, 'Stornieren');
    await page.getByText('Buchung storniert.').waitFor();
    await page.locator('.entry-row', { hasText: 'Neue Leinwand' }).waitFor({ state: 'detached' });
    assert.equal(await find('Neue Leinwand'), undefined);

    // Handy: Einnahme anlegen, Rechnung öffnen, Zahlung korrigieren
    const small = await phone('entries?neu=income'),
      sheet = small.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Einnahme', exact: true }).waitFor();
    await checkLayout(small);
    await sheet.getByLabel('Beschreibung').fill('Trinkgeld');
    await sheet.getByLabel('Betrag').fill('5');
    await sheet.getByRole('button', { name: 'Buchung speichern' }).tap();
    await small.getByText('Trinkgeld').waitFor();
    assert.deepEqual(
      [(await find('Trinkgeld')).amount, (await find('Trinkgeld')).turnover, (await find('Trinkgeld')).type],
      [500, 1, 'income'],
    );
    await small.getByRole('button', { name: 'Filter' }).tap();
    await small.getByLabel('Monat').waitFor();
    await checkLayout(small);
    const partial = (await api('/api/invoices')).find(invoice => invoice.status === 'partial'),
      payment = (await api('/api/entries')).find(item => item.id === partial.payments[0].entry_id);
    await small.goto(server.origin + '/neu/entries?id=' + encodeURIComponent(payment.id));
    await sheet.getByRole('link', { name: 'Zur Rechnung' }).waitFor();
    assert.ok((await sheet.getByRole('link', { name: 'Zur Rechnung' }).getAttribute('href')).endsWith('/invoices/' + partial.id));
    assert.equal(await sheet.getByRole('button', { name: 'Bearbeiten' }).count(), 0);
    await checkLayout(small);
    await sheet.getByRole('button', { name: 'Zahlung korrigieren' }).tap();
    const back = small.getByRole('dialog', { name: 'Zahlung korrigieren?' });
    await checkLayout(small);
    await back.getByRole('button', { name: 'Zahlung zurücknehmen' }).tap();
    await back.getByText('Bitte einen Grund angeben.').waitFor();
    await back.getByLabel('Grund').fill('falsche Rechnung');
    await back.getByRole('button', { name: 'Zahlung zurücknehmen' }).tap();
    await small.getByText(/Zahlung korrigiert/).waitFor();
    const after = (await api('/api/invoices')).find(invoice => invoice.id === partial.id);
    assert.deepEqual([after.status, after.remaining, after.payments.length], ['open', after.total, 0]);

    // Viele Buchungen kommen stückweise, unbekannte Kennung gibt einen Hinweis
    for (let i = 0; i < 55; i++) {
      const f = new FormData();
      for (const [k, v] of Object.entries({
        date: day,
        description: 'Reihe ' + i,
        type: 'expense',
        amount: '1',
        category: 'Sonstiges',
        classification: 'operating',
        turnover: '0',
      }))
        f.set(k, v);
      await api('/api/entries', f);
    }
    await page.goto(server.origin + '/neu/entries?q=Reihe&id=fehlt');
    await page.getByText('Diese Buchung gibt es nicht mehr').waitFor();
    assert.equal(await page.locator('.entry-row').count(), 50);
    await press(page, 'Mehr anzeigen');
    assert.equal(await page.locator('.entry-row').count(), 55);
  },
  { allowed: [/status of 409/, /ERR_FAILED/] },
);
