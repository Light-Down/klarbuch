// Module, die sich die Datenbank beim Start merken, arbeiten nach dem Wiederherstellen einer Sicherung mit dem neuen Stand
// weiter und können beim Lesen neben der Warteschlange nichts schreiben.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from '../fixtures/beispiel-server.mjs';
import { createStore, currentDb } from '../../server/store/storage.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-datenbank-'));
try {
  const store = createStore(root, path.join(temp, 'data')), db = currentDb(store);
  const put = value => db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('probe', value), get = () => db.prepare('SELECT value FROM settings WHERE key=?').get('probe')?.value;
  put('"alt"');
  await store.readOnly(async () => { assert.equal(get(), '"alt"'); assert.throws(() => put('"verboten"'), error => error.errcode === 8); });
  assert.equal(get(), '"alt"');
  store.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.cpSync(store.state, path.join(store.states, 'zweiter-stand'), { recursive: true });
  put('"danach"'); store.activate('zweiter-stand');
  assert.equal(get(), '"alt"', 'nach dem Wiederherstellen gilt der neue Stand'); put('"neu"'); assert.equal(get(), '"neu"');
  store.close();
  // Kein Modul merkt sich die Verbindung selbst. local-logo arbeitet einmalig beim Start.
  for (const file of fs.readdirSync(path.join(root, 'server'), { recursive: true }).filter(name => name.endsWith('.ts') && !name.endsWith('logo.ts'))) assert.doesNotMatch(fs.readFileSync(path.join(root, 'server', file), 'utf8'), /^ {1,2}const db ?= ?store\.sqlite/m, file);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
console.log('PASS: gemerkte Datenbank nach Wiederherstellung und beim Lesen neben der Warteschlange');
