// Der echte Server auf seinem Port: Seiten und Dateien, Herkunftsprüfung, nur ein Prozess je Datenordner,
// Sicherung beim Beenden und unveränderte Daten nach dem Neustart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../server/store/zip-read.ts';
import { startServer } from './fixtures/beispiel-server.mjs';
import { entryForm, tempDir } from './fixtures/klarbuch.mjs';

const temp = tempDir('http'), drive = path.join(temp, 'drive');
fs.mkdirSync(drive);
const start = () => startServer({ port: 8788, profile: 'main', temp, env: { KLARBUCH_DRIVE_DIR: drive } });
let server = await start();
const get = (pathname, options) => fetch(server.origin + pathname, options);
try {
  for (const old of ['/', '/alt']) {
    const moved = await get(old, { redirect: 'manual' });
    assert.equal(moved.status, 302);
    assert.equal(moved.headers.get('location'), '/neu/');
  }
  const page = await get('/neu/');
  assert.equal(page.status, 200);
  assert.ok(page.headers.get('content-security-policy').includes("connect-src 'self'"));
  const logo = await get('/brand/logo/icon-192.png'), etag = logo.headers.get('etag');
  assert.equal(logo.status, 200);
  assert.ok(etag);
  assert.ok((await logo.arrayBuffer()).byteLength > 100);
  assert.equal((await get('/brand/logo/icon-192.png', { headers: { 'If-None-Match': etag } })).status, 304);
  const guide = await get('/anleitung.pdf');
  assert.equal(guide.headers.get('content-type'), 'application/pdf');
  assert.equal((await guide.text()).slice(0, 5), '%PDF-');
  assert.ok((await (await get('/anleitung.txt')).text()).includes('Klarbuch'));

  // Schreiben nur mit der eigenen Herkunft.
  for (const headers of [{ Origin: 'https://evil.local' }, {}])
    assert.equal((await get('/api/local/backup', { method: 'POST', headers, body: '{}' })).status, 403);
  const row = await server.api('/api/entries', entryForm({ description: 'Server-Persistenztest', amount: 2.5 }));
  assert.equal(row.amount, 250);

  await assert.rejects(start, /bereits/);
  assert.equal((await server.api('/api/entries')).length, 1);

  // Beenden, bevor die verzögerte Sicherung läuft: Sie wird dabei nachgeholt.
  assert.equal(await server.stop(), 0);
  const { lastBackup } = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'status.json')));
  assert.equal(lastBackup.reason, 'beim Beenden');
  assert.equal(JSON.parse(readZip(fs.readFileSync(lastBackup.path)).get('daten.json')).entries[0].amount, 250);
  server = await start();
  assert.equal((await server.api('/api/entries'))[0].id, row.id);
  console.log('PASS: Start, Seiten und Dateien, Herkunftsprüfung, nur ein Prozess, Sicherung beim Beenden, Daten nach Neustart');
} finally {
  await server.stop();
}
