// Bausteine der neuen Oberfläche: Beträge lesen und schreiben, Tage, Adressen, Rückfrage und Meldungen.
import assert from 'node:assert/strict';
import { addDays, date, daysBetween, euroInput, parseEuro } from '../../web/src/lib/format.ts';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

for (const [text, cent] of [['12,50', 1250], ['12.50', 1250], ['1.234,56', 123456], ['1.234', 123400], ['1234', 123400], ['0,1', 10], ['19,99 €', 1999], ['-5', -500], [' 7 ', 700], ['1.000.000,00', 100000000]]) assert.equal(parseEuro(text), cent, text);
for (const text of ['', 'abc', '1,234', '1.23.4', '12,345', ',5', '1e5', '--1']) assert.equal(parseEuro(text), null, text);
for (const cent of [0, 1, 1999, 123456, -500]) assert.equal(parseEuro(euroInput(cent)), cent);
assert.equal(date('2026-12-01'), '01.12.2026'); assert.equal(addDays('2026-02-28', 1), '2026-03-01'); assert.equal(daysBetween('2026-12-24', '2027-01-01'), 8);

await neuTest('Bausteine: Beträge, Tage, Adressen, Rahmen', async ({ open, phone }) => {
  const page = await open('gibt-es-nicht?x=1'); await page.locator('h1').first().waitFor(); await checkLayout(page);
  const small = await phone(''); await small.locator('h1').first().waitFor(); await checkLayout(small);
});
