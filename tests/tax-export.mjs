// Excel-Export der ELSTER-Hilfe und feste Regeln vom 10.12.2026 (zwei Tarife, Handy 20 %).
import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { obviousSuggestion, planSuggestion } from '../server/bank/bank.ts';
import { readZip } from '../server/store/zip-read.ts';
import { buildTaxWorkbook, shareOf } from '../web/src/screens/taxes/excel.ts';
import { root } from './fixtures/klarbuch.mjs';

assert.deepEqual(shareOf('Abbuchung · 1.042,98 €, davon 20 % geschäftlich', 20860), { gross: 104298, share: 20 });
assert.deepEqual(shareOf('', 500), { gross: 500, share: 100 });

const field = 'Laufende EDV-Kosten', [october, november] = ['2026-10-03', '2026-11-03'].map((date, index) => ({ kind: 'booking', date, description: 'Textbot Business · ' + ['Okt', 'Nov'][index], category: 'Software & Abos', amount: 1400, note: '', field }));
const allowance = { kind: 'calc', label: 'Homeoffice-Pauschale', calc: '6 Tage × 6 €', gross: 3600, share: 100, amount: 3600 };
const items = [{ line: 51, field, amount: 2800, hint: '', details: [october, november] }, { field: 'Tagespauschale', amount: 3600, hint: '', details: [allowance] }];
const workbook = buildTaxWorkbook({ year: 2026, groups: [{ form: 'Anlage EÜR', lead: 'x', items }], expenses: [october, november], flat: [], footer: '' });
const files = readZip(await workbook.arrayBuffer()), sheet = number => String(files.get(`xl/worksheets/sheet${number}.xml`));
for (const name of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', ...[1, 2, 3].map(number => `xl/worksheets/sheet${number}.xml`)]) assert.ok(files.has(name), name);
// Einzelbuchungen eingeklappt, Rechenweg der Pauschale, Feld mit Zeile, Jahressumme je Anbieter
for (const part of [/outlineLevel="3" hidden="1"/, /collapsed="1"/, /6 Tage × 6 €/, /Zeile 51: Laufende EDV-Kosten/, /<v>28<\/v>/]) assert.match(sheet(1), part);
assert.match(sheet(2), /Laufende EDV-Kosten/);

// Textbot: 11 € privat, 14 € geschäftlich, sonst offen lassen
const tx = (amount, party = 'Textbot', text = 'TEXTBOT SUBSCR') => ({ amount, party, text });
assert.equal(obviousSuggestion(tx(-1100)).kind, 'private');
const { kind, share, category } = obviousSuggestion(tx(-1400)); assert.deepEqual([kind, share, category], ['expense', 100, 'Software & Abos']);
assert.equal(planSuggestion(tx(-2500)), null, 'beide zusammen: nachfragen');
assert.equal(planSuggestion(tx(1400)), null); assert.equal(planSuggestion(tx(-1400, 'Adobe', 'CC')), null);
// Handy/Internet: 20 % in Beleg- und Bank-KI
const prompt = fs.readFileSync(path.join(root, 'server/receipts/receipt-ai.ts'), 'utf8');
assert.match(prompt, /20 für Handy-, Mobilfunk- und Internetverträge/); assert.doesNotMatch(prompt, /50 für Handy/);
console.log('tax-export: ok');
