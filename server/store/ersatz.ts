// @ts-nocheck
// Rückübernahme aus dem Mac-Ersatzbetrieb.
// Der Mac schickt alles, was er seit der übernommenen Fuji-Kopie neu angelegt oder geändert hat.
// Regeln: Neue Datensätze werden eingefügt. Geänderte Datensätze werden nur übernommen, wenn sie
// auf dieser Seite seit der Kopie unverändert sind. Sonst gilt der Stand hier, und die Mac-Version
// wird im Konfliktbericht unter <dataRoot>/ersatz-konflikte/ aufgehoben. Nichts wird gelöscht.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { json, fail } from '../app/common.ts';

// Rückübernahme-Pakete enthalten Belege als Base64 (+33 %). Das allgemeine 15-MB-Limit in local-server.mjs
// reicht dafür nicht; der Server soll für diesen Pfad ERSATZ_MAX_BYTES verwenden (siehe requestLimit).
export const ERSATZ_IMPORT_PATH = '/api/local/ersatz/import';
export const ERSATZ_MAX_BYTES = 512 * 1024 * 1024;
export const requestLimit = (pathname, fallback) => pathname === ERSATZ_IMPORT_PATH ? ERSATZ_MAX_BYTES : fallback;
export const ERSATZ_TABLES = { entries: 'id', invoices: 'id', payments: 'id', assets: 'id', documents: 'id', audit_events: 'id', settings: 'key' };
const sha = b => createHash('sha256').update(b).digest('hex');
const norm = row => row ? JSON.stringify(Object.keys(row).sort().map(k => [k, row[k] ?? null])) : null;
const safeName = n => typeof n === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(n) && !n.includes('..');

export function createErsatzImport({ store, backup }) {
  function columns(table) { return store.sqlite.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name); }

  async function importPackage(pkg) {
    if (!pkg || typeof pkg !== 'object' || pkg.format !== 'klarbuch-ersatz-1' || !pkg.changes || typeof pkg.changes !== 'object' || Array.isArray(pkg.changes) || !Array.isArray(pkg.files || [])) fail('Ungültiges Rückübernahme-Paket.');
    const db = store.sqlite, result = { inserted: 0, updated: 0, unchanged: 0, files: 0, conflicts: [] };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const conflictDir = path.join(store.dataRoot, 'ersatz-konflikte', stamp);

    // Dateien vorab prüfen
    const writes = [];
    for (const f of pkg.files || []) {
      if (!f || typeof f !== 'object' || !['files', 'issued'].includes(f.dir) || !safeName(f.name) || typeof f.base64 !== 'string') fail('Ungültige Datei im Paket.');
      const bytes = Buffer.from(f.base64, 'base64');
      if (sha(bytes) !== f.sha256) fail('Datei im Paket ist beschädigt: ' + f.name);
      const target = path.join(store.state, f.dir, f.name);
      if (fs.existsSync(target)) {
        if (sha(fs.readFileSync(target)) !== f.sha256) result.conflicts.push({ type: 'file', dir: f.dir, name: f.name, keep: 'hier', macCopy: path.join(conflictDir, f.dir + '_' + f.name), bytes });
      } else writes.push({ target, bytes });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, pk] of Object.entries(ERSATZ_TABLES)) {
        const cols = columns(table), list = pkg.changes[table] || [];
        if (!Array.isArray(list)) fail('Ungültige Tabelle im Paket: ' + table);
        for (const ch of list) {
          const row = ch?.row;
          if (!row || typeof row !== 'object' || row[pk] === undefined || Object.keys(row).some(k => !cols.includes(k))) fail('Ungültiger Datensatz in ' + table + '.');
          const cur = db.prepare(`SELECT * FROM ${table} WHERE "${pk}"=?`).get(row[pk]);
          const keys = Object.keys(row);
          if (!cur) {
            if (ch.before) { result.conflicts.push({ type: 'row', table, key: row[pk], reason: 'Hier nicht vorhanden, auf dem Mac geändert', mac: row }); continue; }
            try {
              db.prepare(`INSERT INTO ${table} (${keys.map(k => '"' + k + '"').join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
              result.inserted++;
            } catch (e) { result.conflicts.push({ type: 'row', table, key: row[pk], reason: 'Konnte nicht eingefügt werden: ' + e.message, mac: row }); }
          } else if (norm(cur) === norm(row)) result.unchanged++;
          else if (ch.before && norm(cur) === norm(ch.before)) {
            db.prepare(`UPDATE ${table} SET ${keys.map(k => '"' + k + '"=?').join(',')} WHERE "${pk}"=?`).run(...keys.map(k => row[k]), row[pk]);
            result.updated++;
          } else result.conflicts.push({ type: 'row', table, key: row[pk], reason: 'Auf beiden Seiten geändert, Stand hier bleibt', here: cur, mac: row });
        }
      }
      // Gemeinsamer Zähler: nie hinter die höchste vergebene Zahl zurückfallen
      const max = Math.max(0, ...db.prepare('SELECT number FROM invoices WHERE number IS NOT NULL').all().map(r => Number(String(r.number.split('-').at(-1) || '').replace(/^[A-Z]/, '')) || 0));
      const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get();
      if (seq) db.prepare("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='invoice_sequence'").run(max);
      else if (max) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)').run('invoice_sequence', max);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }

    for (const w of writes) { fs.writeFileSync(w.target, w.bytes, { flag: 'wx', mode: 0o600 }); result.files++; }
    if (result.conflicts.length) {
      fs.mkdirSync(conflictDir, { recursive: true, mode: 0o700 });
      for (const c of result.conflicts) if (c.bytes) { fs.writeFileSync(c.macCopy, c.bytes, { mode: 0o600 }); delete c.bytes; }
      fs.writeFileSync(path.join(conflictDir, 'bericht.json'), JSON.stringify({ at: new Date().toISOString(), basis: pkg.basis || null, conflicts: result.conflicts }, null, 2), { mode: 0o600 });
      result.report = path.join(conflictDir, 'bericht.json');
    }
    result.conflicts = result.conflicts.map(({ here, mac, ...rest }) => rest);
    try { await backup('Rückübernahme aus dem Mac-Ersatzbetrieb'); } catch (e) { result.backupError = e.message; }
    return result;
  }

  return {
    importPackage,
    async route(request) {
      const u = new URL(request.url);
      if (u.pathname !== ERSATZ_IMPORT_PATH || request.method !== 'POST') return null;
      if (request.headers.get('Origin') !== u.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
      let pkg;
      try { pkg = await request.json(); } catch { fail('Ungültiges Rückübernahme-Paket.'); }
      return json(await importPackage(pkg));
    }
  };
}
