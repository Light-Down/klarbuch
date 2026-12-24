// Buchhaltung und Testumgebung nebeneinander: dieselbe Oberfläche, aber getrennte Daten, Ablagen und Sicherungen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveEnvironment } from '../server/app/environments.ts';
import { readZip } from '../server/store/zip-read.ts';
import { startServer } from './fixtures/beispiel-server.mjs';
import { entryForm, root, tempDir } from './fixtures/klarbuch.mjs';

const temp = tempDir('umgebungen'), config = { archiveRoot: path.join(temp, 'archive'), driveRoot: path.join(temp, 'drive') };
const main = resolveEnvironment(root, config, {}), test = resolveEnvironment(root, config, { KLARBUCH_PROFILE: 'test' });
assert.notEqual(main.dataRoot, test.dataRoot);
assert.notEqual(main.port, test.port);
for (const kind of ['archiveRoot', 'driveRoot']) assert.equal(test[kind], path.join(main[kind], 'Testumgebung'));
assert.throws(() => resolveEnvironment(root, config, { KLARBUCH_PROFILE: 'unknown' }));

const start = (profile, port, { archiveRoot, driveRoot }) =>
  startServer({ port, profile, temp: path.join(temp, profile), env: { KLARBUCH_ARCHIVE_DIR: archiveRoot, KLARBUCH_DRIVE_DIR: driveRoot } });
const servers = await Promise.all([start('main', 8790, main), start('test', 8791, test)]);
const yearEnd = ({ archiveRoot }) => fs.readdirSync(path.join(archiveRoot, '2026', 'Jahresabschluss'));
try {
  const [live, trial] = servers, pages = [];
  for (const [server, id] of [[live, 'main'], [trial, 'test']]) {
    assert.deepEqual(await server.api('/api/entries'), []);
    const status = await server.api('/api/local/status');
    assert.equal(status.hasData, false);
    assert.equal(status.environment.id, id);
    assert.equal(status.environment.testing, id === 'test');
    const page = await fetch(server.origin + '/neu/');
    assert.equal(page.status, 200, '/neu ist gebaut (npm run build) und in ' + id + ' erreichbar');
    const files = [...(await page.text()).matchAll(/(?:src|href)="(\/[^"?]+)/g)].map(match => match[1]);
    assert.ok(files.length > 3);
    for (const file of files) assert.equal((await fetch(server.origin + file)).status, 200, file);
    pages.push(files);
  }
  assert.deepEqual(pages[0], pages[1], 'Buchhaltung und Testumgebung laden dieselben Dateien');
  await live.api('/api/local/stripe/status');
  const before = await live.api('/api/local/backup', {});
  // Eine Seite der einen Umgebung kann in der anderen nichts ändern.
  const foreign = await fetch(live.origin + '/api/local/backup', { method: 'POST', headers: { Origin: trial.origin }, body: '{}' });
  assert.equal(foreign.status, 403);

  const entry = await trial.api('/api/entries', entryForm({ date: '2026-10-01', description: 'Nur in der Testumgebung', amount: 7.25 }));
  assert.deepEqual(await live.api('/api/entries'), []);
  assert.equal((await trial.api('/api/entries'))[0].amount, 725);
  const exported = await trial.api('/api/local/export', { kind: 'csv', period: '2026' });
  assert.ok(yearEnd(test).includes(exported.name));
  assert.deepEqual(yearEnd(main), []);
  // Der Drive-Ordner ist verbunden; fehlt er, legt Klarbuch keinen Ersatz an.
  fs.mkdirSync(test.driveRoot, { recursive: true });
  const trialBackup = await trial.api('/api/local/backup', {}), after = await live.api('/api/local/backup', {});
  assert.equal(after.revision, before.revision);
  for (const [backup, target, id, entries] of [[after, main, 'main', []], [trialBackup, test, 'test', [entry.id]]]) {
    const zip = readZip(fs.readFileSync(backup.path));
    assert.equal(JSON.parse(zip.get('manifest.json')).environment, id);
    assert.deepEqual(JSON.parse(zip.get('daten.json')).entries.map(row => row.id), entries);
    if (id === 'main') assert.ok(![...zip.keys()].some(name => name.includes('Testumgebung')));
    assert.ok(fs.existsSync(path.join(target.driveRoot, path.basename(backup.path))));
  }
  assert.equal(await trial.stop(), 0);
  servers[1] = await start('test', 8791, test);
  assert.equal((await servers[1].api('/api/entries'))[0].id, entry.id);
  assert.deepEqual(await live.api('/api/entries'), []);
  console.log('PASS: getrennte leere Umgebungen, gleiche Oberfläche, Herkunftsprüfung, eigene Ablagen, Sicherungen und Drive-Kopien, Neustart');
} finally {
  await Promise.all(servers.map(server => server.stop()));
}
