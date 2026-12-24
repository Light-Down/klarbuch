// Der ganze Weg eines Jahres: Beleg und Rechnung in der Ablage, Berichte, Sicherung, geprüftes Einlesen, Schutz der Originale.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { monthHtml } from '../server/store/pdf.ts';
import { createStore, sha } from '../server/store/storage.ts';
import { readZip } from '../server/store/zip-read.ts';
import { entryForm, formData, invoiceData, klarbuch, root, tempDir } from './fixtures/klarbuch.mjs';

const temp = tempDir('ablauf'), driveRoot = path.join(temp, 'drive'), day = '2026-09-30';
fs.mkdirSync(driveRoot);
const { api, store, services, archiveRoot, dataRoot, close } = klarbuch({ temp, driveRoot });
const local = (pathname, body) => api('/api/local/' + pathname, body);
const entry = (description, amount, file) => api('/api/entries', entryForm({ date: day, description, amount }, file));
const preview = bytes => local('restore/preview', formData({}, new File([bytes], 'backup.zip', { type: 'application/zip' })));
const hash = file => sha(fs.readFileSync(file));

await entry('Originalbeleg', 12.5, new File([fs.readFileSync(path.join(root, 'Anleitung.pdf'))], 'original.pdf', { type: 'application/pdf' }));
const issue = async price => {
  const dates = { date: day, serviceDate: day, dueDate: '2026-10-15' };
  const draft = await api('/api/invoices', { kind: 'standard', data: invoiceData({ ...dates, items: [{ description: 'Fotoshooting', quantity: 1, unit: 'Pauschale', price }] }) });
  return api('/api/invoices/' + draft.id + '/issue', {});
};
const invoice = await issue(18000);
await api('/api/invoices/' + invoice.id + '/pay', { date: day, amount: 18000, idempotencyKey: crypto.randomUUID() });
await issue(5000);
await services.reconcile();
const issued = path.join(archiveRoot, '2026', 'Rechnungen', day + '_' + invoice.number + '.pdf'), original = fs.readFileSync(issued);
assert.equal(original.subarray(0, 5).toString(), '%PDF-');
await services.reconcile();
assert.equal(hash(issued), sha(original));

await api('/api/month-note?month=2026-09', { note: 'Test-Absprachen', agreedAmount: 2000, transferredAmount: 1500 });
const month = await api('/api/month-report?month=2026-09');
assert.deepEqual([month.income, month.expense, month.openAmount], [18000, 1250, 5000]);
assert.ok(monthHtml(month).includes('Test-Absprachen'));
for (const [kind, period] of [['month', '2026-09'], ['annual', '2026']]) assert.ok(fs.existsSync((await local('export', { kind, period })).path));
const csv = () => local('export', { kind: 'csv', period: '2026' });
assert.ok(fs.readFileSync((await csv()).path, 'utf8').includes('Originalbeleg'));

const backup = await services.backup('Test'), bytes = fs.readFileSync(backup.path);
assert.equal(hash(path.join(driveRoot, path.basename(backup.path))), sha(bytes));
assert.equal(services.needsBackup(), false);
await csv();
assert.equal(services.needsBackup(), true);
const names = [...readZip(bytes).keys()];
assert.ok(names.includes('lokal/klarbuch.sqlite'));
assert.ok(names.some(name => name.startsWith('ablage/2026/Berichte/')));
assert.ok(names.some(name => name.startsWith('lokal/issued/') && name.endsWith('.pdf')));

// Einlesen: erst prüfen, dann bestätigen. Der bisherige Stand bleibt liegen, eine veraltete Prüfung gilt nicht mehr.
const data = store.read(), state = store.state, checked = await preview(bytes);
assert.deepEqual([checked.entries, checked.income, checked.files], [2, 18000, 1]);
assert.equal(store.state, state);
await entry('Nach der Prüfung geändert', 1);
await assert.rejects(local('restore/confirm', { token: checked.token }), /Seit der Prüfung/);
await local('restore/confirm', { token: (await preview(bytes)).token });
assert.notEqual(store.state, state);
assert.ok(fs.existsSync(state));
assert.deepEqual(store.read(), data);
assert.equal(hash(issued), sha(original));
// Auch der Export ohne lokale Dateien lässt sich einlesen.
const portable = await worker.fetch(new Request('http://127.0.0.1/api/backup'), { DB: store.DB, BUCKET: store.BUCKET });
const foreign = await preview(await portable.arrayBuffer());
assert.equal(foreign.native, false);
await local('restore/confirm', { token: foreign.token });
assert.deepEqual(store.read(), data);
const corrupt = Buffer.from(bytes);
corrupt[70] ^= 1;
assert.throws(() => readZip(corrupt));
await assert.rejects(api('/api/local/backup', {}, { headers: { Origin: 'https://evil.local' } }), /nicht akzeptiert/);

// Ein verändertes Original in der Ablage wird gemeldet und nicht überschrieben.
fs.writeFileSync(issued, 'changed');
await assert.rejects(services.reconcile(), /verändert/);
assert.equal(fs.readFileSync(issued, 'utf8'), 'changed');
fs.writeFileSync(issued, original);
await services.reconcile();
close();
const restarted = createStore(root, dataRoot);
assert.deepEqual(restarted.read(), data);
restarted.close();
console.log('PASS: Belege und Rechnungen in der Ablage, Berichte, Sicherung mit Drive-Kopie, geprüftes Einlesen, Schutz der Originale, Neustart');
