import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createHash, randomUUID, type BinaryLike } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { errorInfo, today } from '../app/common.ts';

/** Eine Zeile aus der Datenbank. Wer die Spalten kennt, gibt einen genaueren Typ an: first<Entry>(). */
export type Row = Record<string, any>;
export interface Batch { results?: Row[]; meta?: { changes: number } }
export interface DbStatement {
  bind(...values: unknown[]): DbStatement;
  first<T = Row>(): Promise<T | null>;
  all<T = Row>(): Promise<{ results: T[] }>;
  run(): Promise<Batch>;
  execute(): Batch;
}
export interface Db { prepare(sql: string): DbStatement; batch(statements: DbStatement[]): Promise<Batch[]> }
interface FileMeta { contentType?: string }
export interface FileStore {
  put(key: string, bytes: ArrayBuffer | ArrayLike<number>, options?: { httpMetadata?: FileMeta }): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; httpMetadata: FileMeta; size: number } | null>;
  head(key: string): Promise<{ size: number } | null>;
  delete(key: string): Promise<void>;
}
export type Store = ReturnType<typeof createStore>;

export const tables = ['entries', 'invoices', 'payments', 'assets', 'documents', 'audit_events', 'settings', 'invoice_sequence'] as const;
export type Tables = Record<(typeof tables)[number], Row[]>;
const readTables = (db: DatabaseSync) => Object.fromEntries(tables.map(t => [t, db.prepare('SELECT * FROM ' + t).all()])) as Tables;

export const sha = (bytes: BinaryLike) => createHash('sha256').update(bytes).digest('hex');
export const safeName = (value: unknown) => String(value || 'Datei').normalize('NFC').replace(/[^a-zA-Z0-9äöüÄÖÜß._-]/g, '_').slice(0, 150);
export const berlinDate = () => today();
const berlinTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export const stamp = () => [today(), berlinTime.format(new Date()).replaceAll(':', ''), randomUUID().slice(0, 8)].join('_');
export function atomicJson(file: string, data: unknown) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
  fs.renameSync(temp, file);
}
export const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

export function migrate(db: DatabaseSync, root: string) {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY, hash TEXT NOT NULL)');
  for (const name of fs.readdirSync(path.join(root, 'drizzle')).filter(n => n.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(root, 'drizzle', name), 'utf8'), hash = sha(sql);
    const applied = db.prepare('SELECT hash FROM local_migrations WHERE name=?').get(name);
    if (applied) {
      if (applied.hash !== hash) throw Error('Bereits angewandte Migration verändert: ' + name);
      continue;
    }
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO local_migrations VALUES (?,?)').run(name, hash);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** Alle Belegdateien, auf die Buchungen, Unterlagen oder das Protokoll verweisen. */
export function referencedFiles(data: Tables) {
  const files = new Map<string, { name: string; date: string; type?: string }>();
  const collect = (row: Row | null) => {
    if (!row?.file_key || row.file_key.startsWith('invoice:')) return;
    files.set(row.file_key, {
      name: row.file_name || row.name || 'Beleg',
      date: row.date || row.created?.slice(0, 10) || today(),
      type: row.content_type,
    });
  };
  data.entries.forEach(collect);
  data.documents.forEach(collect);
  for (const event of data.audit_events) for (const state of [event.before_json, event.after_json]) if (state) collect(JSON.parse(state));
  return files;
}

export function validateDatabase(db: DatabaseSync, filesDir: string) {
  const check = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
  check(db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok', 'Die Datenbankprüfung ist fehlgeschlagen.');
  const data = readTables(db);
  const invoiceIds = new Set(data.invoices.map(x => x.id)), entryIds = new Set(data.entries.map(x => x.id));
  let maxNumber = 0;
  for (const row of data.invoices) {
    const invoice = JSON.parse(row.data);
    check(Array.isArray(invoice.items), 'Ungültige Rechnungsdaten.');
    check(!row.parent_id || invoiceIds.has(row.parent_id), 'Rechnungsbezug fehlt.');
    for (const id of invoice.advanceIds || []) check(invoiceIds.has(id), 'Anzahlung fehlt.');
    if (!invoice.historical) maxNumber = Math.max(maxNumber, Number(String(row.number?.split('-').at(-1) || '').replace(/^[A-Z]/, '')) || 0);
  }
  for (const row of data.entries) check(!row.file_key?.startsWith('invoice:') || invoiceIds.has(row.file_key.slice(8)), 'Rechnungsbeleg fehlt.');
  for (const row of data.payments) check(invoiceIds.has(row.invoice_id) && entryIds.has(row.entry_id), 'Zahlungsbezug fehlt.');
  for (const row of data.assets) check(!row.entry_id || entryIds.has(row.entry_id), 'Anschaffungsbezug fehlt.');
  for (const row of data.settings) JSON.parse(row.value);
  for (const key of referencedFiles(data).keys()) {
    check(/^receipts\/[a-zA-Z0-9-]+$/.test(key), 'Ungültiger Belegschlüssel.');
    const file = path.join(filesDir, key.replace('/', '_'));
    check(fs.existsSync(file) && fs.existsSync(file + '.json'), 'Originalbeleg fehlt: ' + key);
    readJson(file + '.json');
  }
  check(!db.prepare('SELECT COUNT(*) n FROM operation_guards').get()?.n, 'Unvollständiger Buchungsvorgang in der Sicherung.');
  const sequence = Number(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get()?.seq || 0);
  check(sequence >= maxNumber, 'Der Rechnungsnummernzähler ist unvollständig.');
  return data;
}

// Für Module, die sich die Datenbank beim Start merken: immer die gerade gültige Verbindung. Nach dem Wiederherstellen einer
// Sicherung ist das die neue, beim Lesen neben der Warteschlange (server/app/read-beside.ts) die schreibgeschützte.
export const currentDb = (store: { readonly sqlite: DatabaseSync }) => ({
  prepare: (sql: string) => store.sqlite.prepare(sql),
  exec: (sql: string) => store.sqlite.exec(sql),
});

export const hasTable = (db: { prepare(sql: string): { get(...values: any[]): unknown } }, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

export function createStore(root: string, dataRoot: string) {
  const folder = (...parts: string[]) => {
    const dir = path.join(...parts);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  };
  const states = folder(dataRoot, 'states'), pointer = path.join(dataRoot, 'current.json');
  let state!: string, sqlite!: DatabaseSync;
  function openState(id: string) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Ungültiger lokaler Datenstand.');
    state = path.join(states, id);
    folder(state, 'files');
    folder(state, 'issued');
    const file = path.join(state, 'klarbuch.sqlite');
    sqlite = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    migrate(sqlite, root);
    sqlite.exec('PRAGMA journal_mode=WAL');
  }
  if (fs.existsSync(pointer)) openState(readJson(pointer).id);
  else {
    if (fs.existsSync(path.join(root, '.local-data', 'klarbuch.sqlite')))
      throw Error('Es gibt ältere lokale Daten in .local-data. Diese zuerst sichern und kontrolliert übernehmen; nichts wurde ersetzt.');
    const id = randomUUID();
    openState(id);
    atomicJson(pointer, { id });
  }

  // Lesen neben der Warteschlange (server/app/read-beside.ts): Innerhalb von readOnly(fn) zeigen store.sqlite und store.DB auf eine
  // eigene, schreibgeschützte Verbindung mit einem festen Stand. Überall sonst ist es wie immer die Hauptverbindung.
  const reading = new AsyncLocalStorage<{ db: DatabaseSync | null }>(), idle: DatabaseSync[] = [];
  const current = () => reading.getStore()?.db || sqlite;
  const closeReaders = () => { while (idle.length) idle.pop()!.close(); };
  async function readOnly<T>(fn: () => Promise<T>) {
    const from = state, db = idle.pop() || new DatabaseSync(path.join(from, 'klarbuch.sqlite'), { readOnly: true, timeout: 5000 });
    const scope: { db: DatabaseSync | null } = { db };
    try {
      db.exec('BEGIN');
      return await reading.run(scope, fn);
    } finally {
      // scope leeren: Was nach dem Ende noch weiterläuft, bekommt wieder die Hauptverbindung und nie eine zurückgegebene.
      scope.db = null;
      try {
        if (db.isTransaction) db.exec('ROLLBACK');
      } finally {
        if (sqlite.isOpen && state === from && idle.length < 4 && !db.isTransaction) idle.push(db);
        else db.close();
      }
    }
  }

  const DB: Db = {
    prepare(sql) {
      let values: SQLInputValue[] = [];
      const statement: DbStatement = {
        bind(...next) {
          values = next as SQLInputValue[];
          return statement;
        },
        first: async <T>() => (current().prepare(sql).get(...values) || null) as T | null,
        all: async <T>() => ({ results: current().prepare(sql).all(...values) as T[] }),
        run: async () => statement.execute(),
        execute() {
          const query = current().prepare(sql);
          if (query.columns().length) return { results: query.all(...values) };
          return { meta: { changes: Number(query.run(...values).changes) } };
        },
      };
      return statement;
    },
    async batch(statements) {
      current().exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        current().exec('COMMIT');
        return results;
      } catch (e) {
        current().exec('ROLLBACK');
        throw e;
      }
    },
  };
  const filePath = (key: string) => {
    if (!/^receipts\/[a-zA-Z0-9-]+$/.test(key)) throw Error('Ungültiger Dateischlüssel');
    return path.join(state, 'files', key.replace('/', '_'));
  };
  const BUCKET: FileStore = {
    async put(key, bytes, options = {}) {
      const file = filePath(key);
      fs.writeFileSync(file, new Uint8Array(bytes), { flag: 'wx', mode: 0o600 });
      try {
        fs.writeFileSync(file + '.json', JSON.stringify(options.httpMetadata || {}), { flag: 'wx', mode: 0o600 });
      } catch (e) {
        fs.rmSync(file);
        throw e;
      }
    },
    async get(key) {
      const file = filePath(key);
      try {
        const bytes = fs.readFileSync(file);
        return { body: new Response(bytes).body!, httpMetadata: readJson(file + '.json'), size: bytes.length };
      } catch (e) {
        if (errorInfo(e).code === 'ENOENT') return null;
        throw e;
      }
    },
    async head(key) {
      const file = filePath(key);
      return fs.existsSync(file) ? { size: fs.statSync(file).size } : null;
    },
    async delete(key) {
      fs.rmSync(filePath(key), { force: true });
      fs.rmSync(filePath(key) + '.json', { force: true });
    },
  };
  return {
    DB, BUCKET, dataRoot, states, readOnly, filePath,
    get state() { return state; },
    get sqlite() { return current(); },
    read: () => readTables(sqlite),
    /** Wechselt auf einen anderen Datenstand (Wiederherstellen); scheitert das, bleibt der bisherige offen. */
    activate(id: string) {
      const oldId = path.basename(state);
      closeReaders();
      sqlite.close();
      try {
        openState(id);
        atomicJson(pointer, { id });
      } catch (e) {
        if (sqlite.isOpen) sqlite.close();
        openState(oldId);
        throw e;
      }
      return oldId;
    },
    close() {
      closeReaders();
      sqlite.close();
    },
  };
}
