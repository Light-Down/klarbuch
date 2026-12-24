// Papierkorb für Rechnungsentwürfe: löschen, zurückholen, Sicherung. Dazu fehlende Belege im Export.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { berlinDate } from '../server/store/storage.ts';
import { entryForm, formData, invoiceData, klarbuch, tempDir } from './fixtures/klarbuch.mjs';

const temp = tempDir('trash'), { api, services, store, origin, close } = klarbuch({ temp });
const date = berlinDate(), year = date.slice(0, 4), local = (path, body) => api('/api/local/' + path, body);
services.structure(year);
try {
  const data = invoiceData({ customer: 'Abgesagter Auftrag', items: [{ description: 'Foto-Walk', quantity: 1, unit: 'Paket', price: 34900 }] });
  const { id, version } = await api('/api/invoices', { data }), remove = body => local(`invoices/${id}/delete-draft`, body);
  const read = async () => { const row = (await api('/api/invoices')).find(invoice => invoice.id === id); return { ...row, deleted: JSON.parse(row.data).draftDeletedAt }; };

  // Löschen: nur mit aktuellem Stand, zweimal schadet nicht. Keine Nummer, keine Einnahme, nicht mehr zu bearbeiten.
  await assert.rejects(remove({ version: 0 }), /verändert/);
  await remove({ version });
  await remove({ version });
  const gone = await read();
  assert.ok(gone.deleted);
  assert.equal(gone.number, null);
  assert.deepEqual([store.read().entries, store.read().invoice_sequence], [[], []]);
  await assert.rejects(api(`/api/invoices/${id}/issue`, {}), /Papierkorb/);
  await assert.rejects(api('/api/invoices', { id, data, version: gone.version }), /Papierkorb/);

  // Die Sicherung kennt den Papierkorb
  const backup = await services.backup('Papierkorb-Test');
  const { token } = await local('restore/preview', formData({}, new File([fs.readFileSync(backup.path)], 'backup.zip')));
  await local('restore/confirm', { token });
  assert.ok((await read()).deleted);

  // Zurückholen, auch zweimal. Ausgestellte Rechnungen lassen sich nicht löschen.
  await local(`invoices/${id}/restore-draft`, { version: gone.version });
  const restored = await read();
  assert.deepEqual([restored.deleted, restored.total], [undefined, 34900]);
  await local(`invoices/${id}/restore-draft`, { version: gone.version });
  assert.equal((await api('/api/invoices')).length, 1);
  const issued = await api(`/api/invoices/${id}/issue`, {});
  await assert.rejects(remove({ version: issued.version }), /Ausgestellte/);

  // Export nennt fehlende Belege im Zeitraum, ohne Privates
  const entry = (description, values) => api('/api/entries', entryForm({ description, amount: 0.45, category: 'Zahlungsgebühren', turnover: 0, date, ...values }));
  const fee = await entry('Stripe-Gebühr · Testrechnung');
  await entry('Privat ohne Beleg', { classification: 'private' });
  await entry('Anderes Jahr', { date: Number(year) - 1 + '-01-01' });
  for (const [kind, period] of [['csv', year], ['month', date.slice(0, 7)]]) {
    const { missing, missingEntries } = await local('export', { kind, period });
    assert.equal(missing, 1);
    assert.deepEqual(missingEntries.map(item => [item.id, item.description, item.amount, item.date]), [[fee.id, fee.description, 45, date]]);
  }

  // Dieselben Regeln in der Buchhaltung, und nie ohne Herkunft
  const main = klarbuch({ temp, environment: { id: 'main', testing: false } });
  await assert.rejects(main.api(`/api/local/invoices/${id}/delete-draft`, {}), /Ausgestellte/);
  main.close();
  await assert.rejects(services.route(new Request(origin + `/api/local/invoices/${id}/delete-draft`, { method: 'POST', body: '{}' })), /akzeptiert/);
  console.log('PASS: Entwürfe löschen und zurückholen, Sicherung, fehlende Belege im Export');
} finally { close(); }
