// Wiederherstellen in zwei Schritten: Die Sicherung wird als neuer Datenstand aufgebaut und geprüft (prepare),
// erst nach der Bestätigung wechselt Klarbuch auf ihn (restore). Der bisherige Datenstand bleibt liegen.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Environment } from '../app/environments.ts';
import { fail, now } from '../app/common.ts';
import { invoiceIdentity, type Archive } from './archive.ts';
import type { Backup } from './backup.ts';
import { copyExact, fileSha, makeDir, writeNew } from './files.ts';
import { atomicJson, migrate, readJson, referencedFiles, sha, stamp, tables, validateDatabase, type Row, type Store, type Tables } from './storage.ts';
import { readZip } from './zip-read.ts';

type Entries = Map<string, Buffer>;
interface Export extends Tables { created: string; files?: { key: string; path: string; name?: string }[] }
const contentTypes: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', xml: 'application/xml',
};
const parse = (bytes?: Buffer) => (bytes ? JSON.parse(bytes.toString()) : null);

function checkManifest(manifest: Row, entries: Entries, environment: Environment) {
  if (manifest.environment && manifest.environment !== environment.id)
    fail('Die Sicherung gehört zu einer anderen Umgebung. Bitte dort wiederherstellen.');
  const files = manifest.files;
  if (manifest.format !== 'klarbuch-local' || manifest.version !== 1 || !Array.isArray(files)
    || new Set(files.map(file => file.name)).size !== files.length || entries.size !== files.length + 1)
    fail('Ungültiges Sicherungsverzeichnis.');
  for (const file of files) {
    const bytes = entries.get(file.name);
    if (bytes?.length !== file.size || sha(bytes!) !== file.sha256)
      fail('Die Sicherung wurde verändert oder ist beschädigt: ' + file.name);
  }
}
/** Füllt eine leere Datenbank aus dem Datenexport (daten.json) und legt die Belege daneben. */
function importExport(db: DatabaseSync, data: Export, entries: Entries, filesDir: string) {
  db.exec('BEGIN');
  try {
    for (const table of tables) {
      const columns = new Set(db.prepare('PRAGMA table_info(' + table + ')').all().map(column => column.name));
      for (const row of data[table]) {
        const keys = Object.keys(row);
        if (!keys.length || keys.some(key => !columns.has(key))) fail('Unbekannte Felder in ' + table + '.');
        const names = keys.map(key => '"' + key + '"').join(','), marks = keys.map(() => '?').join(',');
        db.prepare(`INSERT INTO ${table} (${names}) VALUES (${marks})`).run(...Object.values(row));
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  if (!Array.isArray(data.files)) fail('Das Belegverzeichnis fehlt.');
  const seen = new Set<string>();
  for (const file of data.files) {
    const bytes = String(file.path).startsWith('belege/') ? entries.get(file.path) : undefined;
    if (!/^receipts\/[a-zA-Z0-9-]+$/.test(file.key) || seen.has(file.key) || !bytes)
      fail('Originalbeleg fehlt oder ist mehrfach zugeordnet.');
    seen.add(file.key);
    const target = path.join(filesDir, file.key.replace('/', '_'));
    const contentType = contentTypes[file.name?.split('.').at(-1)?.toLowerCase() ?? ''] || 'application/octet-stream';
    writeNew(target, bytes);
    writeNew(target + '.json', JSON.stringify({ contentType }));
  }
}
// Native snapshot rows and portable rows must describe the same state; column and row order are immaterial.
const canonical = (rows: Row[]) =>
  JSON.stringify(rows.map(row => JSON.stringify(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))).sort());

export function createRestore({ root, store, environment, archive, archiveRoot, backup, activated }: {
  root: string; store: Store; environment: Environment; archive: Archive; archiveRoot: string; backup: Backup; activated(): void;
}) {
  const currentRevision = () => sha(JSON.stringify(store.read()));
  // A portable export has no PDF originals. Reuse an already archived local
  // original only when the complete issued invoice identity and hash match.
  function reuseIssued(row: Row, settings: Row[], issuedDir: string) {
    const source = archive.issuedPath(row), meta = source + '.json', identity = invoiceIdentity(row);
    if (!fs.existsSync(source) || !fs.existsSync(meta)) return;
    const known = readJson(meta), keep = (file: string) => copyExact(file, path.join(issuedDir, path.basename(file)));
    if (known.identity !== identity || known.sha256 !== fileSha(source)) return;
    keep(source);
    keep(meta);
    const display = settings.find(x => x.key === 'delivery/pdf-display/' + row.id);
    if (!display) return;
    const record = JSON.parse(display.value);
    if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(record.file) || record.identity !== identity || record.originalHash !== known.sha256)
      fail('Die PDF-Darstellung passt nicht zur Rechnung.');
    const file = path.join(store.state, 'issued', record.file);
    if (!fs.existsSync(file) || fileSha(file) !== record.sha256)
      fail('Die korrigierte PDF-Darstellung fehlt. Bitte eine vollständige lokale Sicherung verwenden.');
    keep(file);
    if (fs.existsSync(file + '.json')) keep(file + '.json');
  }

  let preview: { id: string; token: string; summary: Row; files: [string, Buffer][]; revision: string } | null = null;
  async function prepare(bytes: Uint8Array) {
    const entries: Entries = readZip(bytes), data = parse(entries.get('daten.json')) as Export & Row | null;
    if (data?.format !== 'klarbuch-backup' || data.version !== 1 || tables.some(table => !Array.isArray(data[table])))
      fail('Das ist keine unterstützte Klarbuch-Sicherung.');
    const manifest = parse(entries.get('manifest.json'));
    if (manifest) checkManifest(manifest, entries, environment);
    const id = randomUUID(), state = path.join(store.states, id), file = path.join(state, 'klarbuch.sqlite');
    const filesDir = path.join(state, 'files'), issuedDir = path.join(state, 'issued');
    makeDir(filesDir);
    makeDir(issuedDir);
    let db: DatabaseSync | undefined;
    try {
      if (manifest) {
        const database = entries.get('lokal/klarbuch.sqlite');
        if (!database) fail('Die lokale Datenbank fehlt.');
        writeNew(file, database);
        for (const [name, content] of entries)
          if (/^lokal\/(files\/receipts_[a-zA-Z0-9-]+(\.json)?|issued\/[a-zA-Z0-9_-]+\.pdf(\.json)?)$/.test(name))
            writeNew(path.join(state, name.slice('lokal/'.length)), content);
      }
      db = new DatabaseSync(file);
      migrate(db, root);
      if (!manifest) importExport(db, data, entries, filesDir);
      const checked = validateDatabase(db, filesDir);
      if (!manifest) for (const row of checked.invoices) if (row.number) reuseIssued(row, checked.settings, issuedDir);
      if (manifest)
        for (const table of tables)
          if (canonical(checked[table]) !== canonical(data[table])) fail('Datenexport und Datenbank widersprechen sich: ' + table);
      const sum = (type: string) =>
        checked.entries.filter(x => x.type === type && !x.archived && x.classification !== 'private').reduce((s, x) => s + x.amount, 0);
      const summary = {
        created: data.created, entries: checked.entries.length, invoices: checked.invoices.length, payments: checked.payments.length,
        documents: checked.documents.length, files: referencedFiles(checked).size, income: sum('income'), expense: sum('expense'),
        native: !!manifest,
      };
      if (preview) fs.rmSync(path.join(store.states, preview.id), { recursive: true, force: true });
      const files = manifest ? [...entries].filter(([name]) => /^ablage\/\d{4}\/(Rechnungen|Belege|Berichte|Jahresabschluss)\//.test(name)) : [];
      preview = { id, token: randomUUID(), summary, files, revision: currentRevision() };
      return { token: preview.token, ...summary };
    } catch (e) {
      fs.rmSync(state, { recursive: true, force: true });
      throw e;
    } finally {
      db?.close();
    }
  }
  async function restore(token: unknown) {
    if (!preview || token !== preview.token) fail('Bitte die Sicherung zuerst prüfen.');
    if (currentRevision() !== preview.revision)
      fail('Seit der Prüfung wurden Daten geändert. Bitte die Sicherung erneut prüfen.', 409);
    await backup('vor Wiederherstellung');
    const { id, summary, files } = preview, previousState = store.activate(id);
    preview = null;
    activated();
    atomicJson(path.join(store.dataRoot, 'last-restore.json'), { at: now(), previousState, newState: id, summary });
    for (const [name, bytes] of files) {
      const target = path.join(archiveRoot, name.slice('ablage/'.length));
      if (!fs.existsSync(target)) writeNew(target, bytes);
      else if (fileSha(target) !== sha(bytes)) writeNew(target + '.wiederhergestellt-' + stamp(), bytes);
    }
    await archive.reconcile().catch(() => {}); // Der Fehler steht im Status.
    await backup('nach Wiederherstellung');
    return { ok: true, previousState, summary };
  }
  return { prepare, restore };
}
