// Historie: Texte, Vorher/Nachher, Suche, Filter und Weiterblättern.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../fixtures/beispiel-server.mjs';
import { abdruck, checkLayout, neuTest } from '../fixtures/neu.mjs';
import {
  auditAction,
  auditEntity,
  auditGroups,
  auditMatches,
  auditSubject,
  snapshotDiff,
  snapshotFields,
} from '../../web/src/screens/history/audit.ts';

const press = (place, name) => place.getByRole('button', { name }).click();

const money = cent => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cent / 100);
const entities = Object.values(auditGroups).flatMap(group => group.entities);
assert.equal(new Set(entities).size, entities.length, 'jede Art gehört zu genau einem Filter');
const actions = [
  'create',
  'correct',
  'void',
  'create_draft',
  'delete_draft',
  'issue',
  'payment',
  'refund',
  'cancel',
  'upload',
  'update',
  'save',
  'archive',
  'receipt',
  'sent',
  'failed',
  'unknown',
  'prepared',
  'queued',
  'sending',
  'import',
  'import_contract',
  'withdrawal',
  'historical_income',
  'income_tax_update',
  'payroll_import',
  'apply_invoice',
  'apply_neue_sache',
  'irgend_was',
];
assert.equal(
  abdruck([...entities, 'neue_sache'].map(entity => [auditEntity(entity), actions.map(action => auditAction({ action, entity }))])),
  'd688f7806c4c985c',
);
assert.deepEqual(
  ['tax:2026', 'income-tax/2026', 'payroll-evidence:2025', 'Kamera Beispiel'].map(
    subject => auditSubject({ subject, entity_id: 'x' }).name,
  ),
  ['Kleinunternehmer-Grenzen 2026', 'Steuerplanung 2026', 'Gehaltsnachweise 2025', 'Kamera Beispiel'],
);
assert.deepEqual(auditSubject({ subject: null, entity_id: 'payment:0123456789abcdef0123' }), {
  name: 'Kennung 01234567…',
  internal: 'payment:0123456789abcdef0123',
});
const shown = [
  { description: 'Studiomiete', type: 'expense', classification: 'private', amount: 12050, category: 'Miete', archived: 1, note: '' },
  {
    number: 'RE-1',
    status: 'partial',
    kind: 'final',
    total: 99999,
    data: JSON.stringify({ customer: 'Thea Muster', sender: 'Erika Beispiel' }),
  },
  { startYear: 2026, priorTurnover: 0, estimatedTax: 5, paidAdvances: 100 },
  { name: 'Kamera', cost: 129900, method: 'linear', years: 7, business_percent: 80, archived: 0 },
  {},
].map(value => snapshotFields(value).map(field => [field.label, field.kind === 'money' ? money(field.value) : String(field.value)]));
assert.equal(abdruck(shown), 'b79def6d4f9777cc');
assert.deepEqual(
  snapshotDiff({ amount: 100, note: 'a' }, { amount: 200, note: 'a', category: 'Miete' })
    .filter(row => row.changed)
    .map(row => row.key),
  ['amount', 'category'],
);
assert.ok(
  auditMatches({ entity: 'entry', action: 'void', subject: 'Miete', entity_id: '1', reason: 'doppelt' }, 'buchungen', 'miete DOPPELT'),
);

await neuTest('Historie', async ({ server, api, open, phone }) => {
  const entry = (await api('/api/entries')).find(item => item.description === 'Speicherkarte'),
    form = new FormData();
  for (const [key, value] of Object.entries({
    id: entry.id,
    version: entry.version,
    date: entry.date,
    description: entry.description,
    type: entry.type,
    amount: '50.10',
    category: entry.category,
    note: '',
    classification: entry.classification,
    turnover: entry.turnover,
    reason: 'Betrag vertippt',
  }))
    form.set(key, String(value));
  await api('/api/entries', form);
  for (let at = 0; at < 60; at++)
    await api('/api/month-note?month=2026-01', { note: 'Stand ' + at, agreedAmount: at, transferredAmount: 0 });

  const list = await api('/api/audit');
  assert.equal((await api('/api/audit?limit=5')).length, 5);
  assert.deepEqual(await api('/api/audit?limit=5'), list.slice(0, 5));
  for (const limit of ['0', '-3', 'x']) assert.equal((await fetch(server.origin + '/api/audit?limit=' + limit)).status, 400);

  for (const show of [open, phone]) {
    const page = await show('history');
    await page.locator('.history-item').first().waitFor();
    assert.equal(await page.locator('.history-item').count(), 50);
    await checkLayout(page);
    await press(page, 'Mehr anzeigen');
    assert.equal(await page.locator('.history-item').count(), Math.min(100, list.length));
    await page.getByLabel('Historie durchsuchen').fill('vertippt');
    await page.getByText('1 Eintrag gefunden').waitFor();
    assert.match(page.url(), /q=vertippt/);
    await page.locator('.history-head').click();
    const pair = page.locator('.history-pair');
    await pair.first().waitFor();
    assert.equal(await pair.count(), 1);
    assert.match((await pair.innerText()).replace(/\s+/g, ' '), /Betrag Vorher: 48,90 € Nachher: 50,10 €/);
    await checkLayout(page);
    await press(page, 'Alle Angaben anzeigen');
    assert.ok((await pair.count()) > 4);
    assert.equal(await page.getByRole('link', { name: /Beleg öffnen/ }).count(), 2);
    await checkLayout(page);
    await page.getByLabel('Historie durchsuchen').fill('gibt es nicht');
    await page.getByText('Nichts gefunden').waitFor();
    await press(page, 'Filter zurücksetzen');
    await page.getByRole('button', { name: 'Rechnungen', exact: true }).click();
    await page.getByText(/Einträge gefunden/).waitFor();
    assert.match(page.url(), /art=rechnungen/);
    await page.locator('.history-head', { hasText: 'Rechnung ausgestellt' }).first().click();
    await page.locator('.history-detail').getByText('Rechnungsnummer').first().waitFor();
    await checkLayout(page);
    await page.context().close();
  }
});
