// Rückübernahme aus dem Mac-Ersatzbetrieb.
// Der Mac schickt alles, was er seit der übernommenen Fuji-Kopie neu angelegt oder geändert hat.
// Regeln: Neue Datensätze werden eingefügt. Geänderte Datensätze werden nur übernommen, wenn sie
// auf dieser Seite seit der Kopie unverändert sind. Sonst gilt der Stand hier, und die Mac-Version
// wird im Konfliktbericht unter <dataRoot>/ersatz-konflikte/ aufgehoben. Nichts wird gelöscht.
import fs from 'node:fs';
import path from 'node:path';
import { errorInfo, fail, json, now } from '../app/common.ts';
import type { Backup } from './backup.ts';
import { fileSha } from './files.ts';
import { sha, type Row, type Store } from './storage.ts';

// Rückübernahme-Pakete enthalten Belege als Base64 (+33 %). Das allgemeine 15-MB-Limit in server/app/main.ts
// reicht dafür nicht; der Server verwendet für diesen Pfad ERSATZ_MAX_BYTES (siehe requestLimit).
export const ERSATZ_IMPORT_PATH = '/api/local/ersatz/import';
export const ERSATZ_MAX_BYTES = 512 * 1024 * 1024;
export const requestLimit = (pathname: string, fallback: number) => (pathname === ERSATZ_IMPORT_PATH ? ERSATZ_MAX_BYTES : fallback);
export const ERSATZ_TABLES: Record<string, string> = {
  entries: 'id', invoices: 'id', payments: 'id', assets: 'id', documents: 'id', audit_events: 'id', settings: 'key',
};
interface Change { row?: Row; before?: Row | null }
interface Package {
  format: string;
  basis?: unknown;
  changes: Record<string, Change[]>;
  files?: { dir: string; name: string; base64: string; sha256: string }[];
}
interface Conflict {
  type: 'file' | 'row'; table?: string; key?: unknown; reason?: string; here?: Row; mac?: Row;
  dir?: string; name?: string; keep?: string; macCopy?: string;
}
const normal = (row: Row) => JSON.stringify(Object.keys(row).sort().map(key => [key, row[key] ?? null]));
const isObject = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value);
const safeName = (name: unknown) => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(name) && !name.includes('..');

export function createErsatzImport({ store, backup }: { store: Store; backup: Backup | ((reason: string) => Promise<unknown>) }) {
  async function importPackage(pkg: Package) {
    if (!isObject(pkg) || pkg.format !== 'klarbuch-ersatz-1' || !isObject(pkg.changes) || !Array.isArray(pkg.files || []))
      fail('Ungültiges Rückübernahme-Paket.');
    const db = store.sqlite, done = { inserted: 0, updated: 0, unchanged: 0, files: 0 }, conflicts: Conflict[] = [];
    const conflictDir = path.join(store.dataRoot, 'ersatz-konflikte', now().replace(/[:.]/g, '-'));

    // Dateien vorab prüfen
    const writes: { target: string; bytes: Buffer }[] = [], macCopies: typeof writes = [];
    for (const file of pkg.files || []) {
      if (!isObject(file) || !['files', 'issued'].includes(file.dir) || !safeName(file.name) || typeof file.base64 !== 'string')
        fail('Ungültige Datei im Paket.');
      const { dir, name } = file, bytes = Buffer.from(file.base64, 'base64'), target = path.join(store.state, dir, name);
      if (sha(bytes) !== file.sha256) fail('Datei im Paket ist beschädigt: ' + name);
      if (!fs.existsSync(target)) writes.push({ target, bytes });
      else if (fileSha(target) !== file.sha256) {
        const macCopy = path.join(conflictDir, dir + '_' + name);
        macCopies.push({ target: macCopy, bytes });
        conflicts.push({ type: 'file', dir, name, keep: 'hier', macCopy });
      }
    }

    function applyChange(table: string, pk: string, columns: unknown[], { row, before }: Change) {
      if (!row || typeof row !== 'object' || row[pk] === undefined || Object.keys(row).some(key => !columns.includes(key)))
        fail('Ungültiger Datensatz in ' + table + '.');
      const here: Row | undefined = db.prepare(`SELECT * FROM ${table} WHERE "${pk}"=?`).get(row[pk]);
      const keys = Object.keys(row), values = Object.values(row);
      const conflict = (reason: string) => conflicts.push({ type: 'row', table, key: row[pk], reason, here, mac: row });
      if (here && normal(here) === normal(row)) done.unchanged++;
      else if (here && before && normal(here) === normal(before)) {
        db.prepare(`UPDATE ${table} SET ${keys.map(key => '"' + key + '"=?').join(',')} WHERE "${pk}"=?`).run(...values, row[pk]);
        done.updated++;
      } else if (here) conflict('Auf beiden Seiten geändert, Stand hier bleibt');
      else if (before) conflict('Hier nicht vorhanden, auf dem Mac geändert');
      else {
        const names = keys.map(key => '"' + key + '"').join(','), marks = keys.map(() => '?').join(',');
        try {
          db.prepare(`INSERT INTO ${table} (${names}) VALUES (${marks})`).run(...values);
          done.inserted++;
        } catch (e) {
          conflict('Konnte nicht eingefügt werden: ' + errorInfo(e).message);
        }
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, pk] of Object.entries(ERSATZ_TABLES)) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name), list = pkg.changes[table] || [];
        if (!Array.isArray(list)) fail('Ungültige Tabelle im Paket: ' + table);
        for (const change of list) applyChange(table, pk, columns, change || {});
      }
      // Gemeinsamer Zähler: nie hinter die höchste vergebene Zahl zurückfallen
      const numbers = db.prepare('SELECT number FROM invoices WHERE number IS NOT NULL').all()
        .map(row => Number(String(row.number).split('-').at(-1)!.replace(/^[A-Z]/, '')) || 0);
      const highest = Math.max(0, ...numbers);
      if (db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get())
        db.prepare("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='invoice_sequence'").run(highest);
      else if (highest) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)').run('invoice_sequence', highest);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    for (const { target, bytes } of writes) {
      fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
      done.files++;
    }
    const result: typeof done & { conflicts: Conflict[]; report?: string; backupError?: string } = {
      ...done,
      conflicts: conflicts.map(({ here, mac, ...rest }) => rest),
    };
    if (conflicts.length) {
      fs.mkdirSync(conflictDir, { recursive: true, mode: 0o700 });
      for (const { target, bytes } of macCopies) fs.writeFileSync(target, bytes, { mode: 0o600 });
      result.report = path.join(conflictDir, 'bericht.json');
      fs.writeFileSync(result.report, JSON.stringify({ at: now(), basis: pkg.basis || null, conflicts }, null, 2), { mode: 0o600 });
    }
    try {
      await backup('Rückübernahme aus dem Mac-Ersatzbetrieb');
    } catch (e) {
      result.backupError = errorInfo(e).message;
    }
    return result;
  }

  return {
    importPackage,
    async route(request: Request) {
      const url = new URL(request.url);
      if (url.pathname !== ERSATZ_IMPORT_PATH || request.method !== 'POST') return null;
      if (request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
      return json(await importPackage(await request.json().catch(() => null)));
    },
  };
}
