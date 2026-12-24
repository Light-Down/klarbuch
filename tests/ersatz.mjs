// Rückübernahme aus dem Mac-Ersatzbetrieb (server/store/ersatz.ts), nur in Wegwerf-Ordnern.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createStore } from '../server/store/storage.ts';
import { createErsatzImport, ERSATZ_IMPORT_PATH, ERSATZ_MAX_BYTES, requestLimit } from '../server/store/ersatz.ts';

const app = path.resolve(import.meta.dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-ersatz-'));
const origin = 'http://127.0.0.1:8799';
const sha = b => createHash('sha256').update(b).digest('hex');
try {
  const store = createStore(app, path.join(temp, 'data'));
  const backups = [];
  const ersatz = createErsatzImport({ store, backup: async reason => { backups.push(reason); } });
  const db = store.sqlite;
  const setting = key => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
  const post = (body, headers = { Origin: origin, 'Content-Type': 'application/json' }) =>
    ersatz.route(new Request(origin + ERSATZ_IMPORT_PATH, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  const call = async body => { const r = await post(body); assert.equal(r.status, 200); return r.json(); };
  const status400 = async (body, pattern) => assert.rejects(() => post(body), e => e.status === 400 && pattern.test(e.message));

  // Ausgangsstand "Fuji": zwei Einstellungen, eine vorhandene Datei, Zähler bei 5.
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run('test/unveraendert', '"alt"');
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run('test/beidseitig', '"fuji"');
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run('test/nur-mac', '"basis"');
  db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('invoice_sequence',5)").run();
  const existingName = 'receipts_vorhanden';
  fs.writeFileSync(path.join(store.state, 'files', existingName), 'Fuji-Beleg');

  // Fremde Routen und GET gehen nicht an die Rückübernahme.
  assert.equal(await ersatz.route(new Request(origin + '/api/local/anderes', { method: 'POST' })), null);
  assert.equal(await ersatz.route(new Request(origin + ERSATZ_IMPORT_PATH)), null);
  await assert.rejects(() => post({ format: 'klarbuch-ersatz-1', changes: {} }, { Origin: 'http://evil.example' }), e => e.status === 403);

  // Ungültige Pakete: 400, nichts geändert.
  const before = JSON.stringify(db.prepare('SELECT * FROM settings ORDER BY key').all());
  await status400('{kaputt', /Ungültiges Rückübernahme-Paket/);
  await status400({ format: 'falsch', changes: {} }, /Ungültiges Rückübernahme-Paket/);
  await status400({ format: 'klarbuch-ersatz-1', changes: null }, /Ungültiges Rückübernahme-Paket/);
  await status400({ format: 'klarbuch-ersatz-1', changes: {}, files: [null] }, /Ungültige Datei/);
  await status400({ format: 'klarbuch-ersatz-1', changes: {}, files: [{ dir: 'files', name: '../ausbruch', base64: '', sha256: sha('') }] }, /Ungültige Datei/);
  await status400({ format: 'klarbuch-ersatz-1', changes: {}, files: [{ dir: 'files', name: 'receipts_x', base64: Buffer.from('a').toString('base64'), sha256: sha('b') }] }, /beschädigt/);
  await status400({ format: 'klarbuch-ersatz-1', changes: { settings: {} } }, /Ungültige Tabelle/);
  // Unbekannte Spalte nach einem gültigen Datensatz: Transaktion wird komplett zurückgerollt.
  await status400({ format: 'klarbuch-ersatz-1', changes: { settings: [{ row: { key: 'test/halb', value: '"x"' } }, { row: { key: 'test/boese', value: '"x"', extra: 1 } }] } }, /Ungültiger Datensatz/);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM settings ORDER BY key').all()), before, 'ungültige Pakete ändern nichts');
  assert.equal(backups.length, 0);

  // Gültiges Paket: einfügen, unverändert, sauber aktualisieren, Konflikte ablegen.
  const newFile = Buffer.from('Mac-Beleg neu'), otherFile = Buffer.from('Mac-Version');
  const pkg = {
    format: 'klarbuch-ersatz-1', basis: 'fuji-2026-12-09',
    changes: {
      settings: [
        { row: { key: 'test/neu', value: '"vom mac"' } },
        { row: { key: 'test/unveraendert', value: '"alt"' }, before: { key: 'test/unveraendert', value: '"alt"' } },
        { row: { key: 'test/nur-mac', value: '"mac"' }, before: { key: 'test/nur-mac', value: '"basis"' } },
        { row: { key: 'test/beidseitig', value: '"mac"' }, before: { key: 'test/beidseitig', value: '"basis"' } },
        { row: { key: 'test/geloescht', value: '"mac"' }, before: { key: 'test/geloescht', value: '"basis"' } }
      ],
      invoices: [{ row: { id: 'ersatz-inv-1', number: 'RE-2026-M0012', data: JSON.stringify({ items: [] }), total: 100, status: 'open', paid_date: null, created: '2026-12-09T10:00:00Z', parent_id: null, kind: 'standard', version: 1 } }]
    },
    files: [
      { dir: 'files', name: 'receipts_neu', base64: newFile.toString('base64'), sha256: sha(newFile) },
      { dir: 'files', name: existingName, base64: otherFile.toString('base64'), sha256: sha(otherFile) }
    ]
  };
  const result = await call(pkg);
  assert.equal(result.inserted, 2);
  assert.equal(result.updated, 1);
  assert.equal(result.unchanged, 1);
  assert.equal(result.files, 1);
  assert.equal(setting('test/neu'), '"vom mac"');
  assert.equal(setting('test/nur-mac'), '"mac"');
  assert.equal(setting('test/beidseitig'), '"fuji"', 'bei beidseitiger Änderung bleibt der Stand hier');
  assert.equal(setting('test/geloescht'), undefined, 'hier fehlende, auf dem Mac geänderte Zeile wird nicht neu angelegt');
  assert.equal(fs.readFileSync(path.join(store.state, 'files', 'receipts_neu'), 'utf8'), 'Mac-Beleg neu');
  assert.equal(fs.readFileSync(path.join(store.state, 'files', existingName), 'utf8'), 'Fuji-Beleg', 'vorhandene Datei wird nie überschrieben');
  assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get().seq, 12, 'Zähler folgt der höchsten M-Nummer');

  // Konfliktablage: Bericht + Mac-Kopie der Datei unter dataRoot/ersatz-konflikte/<zeit>/
  assert.equal(result.conflicts.length, 3);
  assert.ok(result.conflicts.every(c => !('here' in c) && !('mac' in c) && !('bytes' in c)), 'Antwort enthält keine Datensatzinhalte');
  assert.ok(result.report.startsWith(path.join(store.dataRoot, 'ersatz-konflikte') + path.sep));
  const report = JSON.parse(fs.readFileSync(result.report, 'utf8'));
  assert.equal(report.basis, 'fuji-2026-12-09');
  const both = report.conflicts.find(c => c.key === 'test/beidseitig');
  assert.deepEqual([both.here.value, both.mac.value], ['"fuji"', '"mac"']);
  assert.ok(report.conflicts.some(c => c.key === 'test/geloescht' && c.reason.includes('nicht vorhanden')));
  const fileConflict = report.conflicts.find(c => c.type === 'file');
  assert.equal(fs.readFileSync(fileConflict.macCopy, 'utf8'), 'Mac-Version');
  assert.equal((fs.statSync(result.report).mode & 0o777), 0o600);
  assert.deepEqual(backups, ['Rückübernahme aus dem Mac-Ersatzbetrieb']);

  // Wiederholung ist idempotent: nichts Neues, keine weiteren Dateien.
  const again = await call(pkg);
  assert.equal(again.inserted, 0);
  assert.equal(again.files, 0);
  assert.equal(again.unchanged, 4);
  assert.equal(again.conflicts.length, 3, 'dieselben Konflikte werden erneut gemeldet, nicht übernommen');

  // Größenlimit: Der Rückübernahme-Pfad braucht mehr als die allgemeinen 15 MB.
  assert.equal(requestLimit(ERSATZ_IMPORT_PATH, 15 * 1024 * 1024), ERSATZ_MAX_BYTES);
  assert.equal(requestLimit('/api/local/anderes', 15 * 1024 * 1024), 15 * 1024 * 1024);
  assert.ok(ERSATZ_MAX_BYTES > Math.ceil(100 * 1024 * 1024 * 4 / 3), 'Belege bis 100 MB passen als Base64 in ein Paket');
  console.log('ERSATZ PASS: Einfügen, unverändert, sauberes Update, Konfliktablage (Zeilen + Datei), ungültige Pakete 400 ohne Teiländerung, Zähler, Idempotenz, Limit');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
