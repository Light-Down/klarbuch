// Historie: Texte wie in der alten Ansicht, Vorher/Nachher, Suche, Filter und Weiterblättern.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { auditAction, auditEntity, auditGroups, auditMatches, auditSubject, snapshotDiff, snapshotFields } from '../../web/src/screens/history/audit.ts';

const money = cent => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cent / 100);
// Die Funktionen der alten Ansicht stehen in den ersten Zeilen von workspace.js.
const source = fs.readFileSync(path.join(root, 'workspace.js'), 'utf8'), head = source.slice(0, source.indexOf('let workspaceData'));
const old = vm.runInNewContext(head + ';({snapshotDetails,auditAction,auditEntity,auditSubject,auditActionLabels,auditEntityLabels})', { money, esc: String, encodeURIComponent });
for (const action of [...Object.keys(old.auditActionLabels), 'apply_invoice', 'apply_neue_sache', 'irgend_was']) for (const entity of [...Object.keys(old.auditEntityLabels), 'neue_sache']) {
  assert.equal(auditAction({ action, entity }), old.auditAction({ action, entity })); assert.equal(auditEntity(entity), old.auditEntity(entity));
}
for (const subject of ['tax:2026', 'income-tax/2026', 'payroll-evidence:2025', 'Kamera Beispiel']) assert.equal(auditSubject({ subject, entity_id: 'x' }).name, old.auditSubject(subject));
assert.deepEqual(auditSubject({ subject: null, entity_id: 'payment:0123456789abcdef0123' }), { name: 'Kennung 01234567…', internal: 'payment:0123456789abcdef0123' });
for (const value of [
  { description: 'Studiomiete', type: 'expense', classification: 'private', amount: 12050, category: 'Miete', archived: 1, note: '' },
  { number: 'RE-1', status: 'partial', kind: 'final', total: 99999, data: JSON.stringify({ customer: 'Thea Muster', sender: 'Erika Beispiel' }) },
  { startYear: 2026, priorTurnover: 0, estimatedTax: 5, paidAdvances: 100 }, { name: 'Kamera', cost: 129900, method: 'linear', years: 7, business_percent: 80, archived: 0 }, {}
]) {
  const rows = [...old.snapshotDetails(value, 'id', 'after').matchAll(/<span>([^<]*)<\/span><span style="[^"]*">([^<]*)<\/span>/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(snapshotFields(value).map(field => [field.label, field.kind === 'money' ? money(field.value) : String(field.value)]), rows);
}
assert.deepEqual(snapshotDiff({ amount: 100, note: 'a' }, { amount: 200, note: 'a', category: 'Miete' }).filter(row => row.changed).map(row => row.key), ['amount', 'category']);
const known = Object.values(auditGroups).flatMap(group => group.entities); assert.deepEqual([...known].sort(), Object.keys(old.auditEntityLabels).sort(), 'jede Art gehört zu genau einem Filter');
assert.ok(auditMatches({ entity: 'entry', action: 'void', subject: 'Miete', entity_id: '1', reason: 'doppelt' }, 'buchungen', 'miete DOPPELT'));

await neuTest('Historie', async ({ server, api, open, phone }) => {
  const entry = (await api('/api/entries')).find(item => item.description === 'Speicherkarte'), form = new FormData();
  for (const [key, value] of Object.entries({ id: entry.id, version: entry.version, date: entry.date, description: entry.description, type: entry.type, amount: '50.10', category: entry.category, note: '', classification: entry.classification, turnover: entry.turnover, reason: 'Betrag vertippt' })) form.set(key, String(value));
  await api('/api/entries', form);
  for (let at = 0; at < 60; at++) await api('/api/month-note?month=2026-01', { note: 'Stand ' + at, agreedAmount: at, transferredAmount: 0 });

  const list = await api('/api/audit'); assert.equal((await api('/api/audit?limit=5')).length, 5); assert.deepEqual(await api('/api/audit?limit=5'), list.slice(0, 5));
  for (const limit of ['0', '-3', 'x']) assert.equal((await fetch(server.origin + '/api/audit?limit=' + limit)).status, 400);

  for (const show of [open, phone]) {
    const page = await show('history');
    await page.locator('.history-item').first().waitFor();
    assert.equal(await page.locator('.history-item').count(), 50); await checkLayout(page);
    await page.getByRole('button', { name: 'Mehr anzeigen' }).click();
    assert.equal(await page.locator('.history-item').count(), Math.min(100, list.length));
    await page.getByLabel('Historie durchsuchen').fill('vertippt');
    await page.getByText('1 Eintrag gefunden').waitFor(); assert.match(page.url(), /q=vertippt/);
    await page.locator('.history-head').click();
    const pair = page.locator('.history-pair');
    await pair.first().waitFor(); assert.equal(await pair.count(), 1);
    assert.match((await pair.innerText()).replace(/\s+/g, ' '), /Betrag Vorher: 48,90 € Nachher: 50,10 €/); await checkLayout(page);
    await page.getByRole('button', { name: 'Alle Angaben anzeigen' }).click();
    assert.ok(await pair.count() > 4); assert.equal(await page.getByRole('link', { name: /Beleg öffnen/ }).count(), 2);
    await checkLayout(page);
    await page.getByLabel('Historie durchsuchen').fill('gibt es nicht'); await page.getByText('Nichts gefunden').waitFor();
    await page.getByRole('button', { name: 'Filter zurücksetzen' }).click();
    await page.getByRole('button', { name: 'Rechnungen', exact: true }).click();
    await page.getByText(/Einträge gefunden/).waitFor(); assert.match(page.url(), /art=rechnungen/);
    await page.locator('.history-head', { hasText: 'Rechnung ausgestellt' }).first().click();
    await page.locator('.history-detail').getByText('Rechnungsnummer').first().waitFor(); await checkLayout(page);
    await page.context().close();
  }
});
