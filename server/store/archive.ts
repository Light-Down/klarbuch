// Ablage: Belege und Rechnungen als normale Dateien unter <Jahr>/, dazu die Kopie im Drive-Ordner.
import fs from 'node:fs';
import path from 'node:path';
import { errorInfo, now, today } from '../app/common.ts';
import { invoiceHtml } from '../invoices/html.ts';
import { copyExact, fileSha, listFiles, makeDir, writeNew, yearFolders } from './files.ts';
import { PDF_RENDERER_VERSION, renderPdf } from './pdf.ts';
import type { Settings } from './secrets.ts';
import { atomicJson, readJson, referencedFiles, safeName, sha, type Row, type Store, type Tables } from './storage.ts';

export interface BackupInfo { path: string; at: string; reason: string; revision: string }
export interface Status {
  lastBackup: BackupInfo | null;
  backupError: string | null;
  archiveError: string | null;
  driveCopy: { path?: string; at: string; sha256?: string } | null;
  driveError: string | null;
  driveArchive?: { copied: number; pending: number; error: string | null; label: string };
  pruneError?: string;
  autoBookError?: string | null;
}
/** Stand von Sicherung und Ablage, gemerkt in status.json neben der Datenbank. */
export function openStatus(dataRoot: string) {
  const file = path.join(dataRoot, 'status.json');
  const status: Status = fs.existsSync(file)
    ? readJson(file)
    : { lastBackup: null, backupError: null, archiveError: null, driveCopy: null, driveError: null };
  return { status, save: () => atomicJson(file, status) };
}
/** Prüfsumme über alles, was eine ausgestellte Rechnung ausmacht. */
export const invoiceIdentity = (row: Row) =>
  sha(JSON.stringify({ number: row.number, kind: row.kind, total: row.total, data: row.data }));
export type Archive = ReturnType<typeof createArchive>;

const DRIVE_PDF = 'archive/drive-pdf/';
export function createArchive({ store, settings, archiveRoot, driveRoot, tempRoot, status, save, invoiceCopies }: {
  store: Store; settings: Settings; archiveRoot: string; driveRoot: string | null; tempRoot: string;
  status: Status; save(): void; invoiceCopies(): Promise<unknown>;
}) {
  // Prüf-Merker: Dateien, deren Größe, Änderungszeit und Inode seit der letzten erfolgreichen Prüfsummen-Prüfung
  // gleich geblieben sind, werden nicht erneut gelesen und gehasht. Volle Prüfung einmal am Tag (erster Lauf
  // nach Datumswechsel), bei manueller Sicherung und bei „Ablage erneut prüfen“.
  const verified = new Map<string, string>();
  let verifiedDay = '', fullCheck = false;
  const signature = (files: string[]) =>
    files.map(file => {
      const s = fs.statSync(file, { throwIfNoEntry: false });
      return s ? s.size + ':' + s.mtimeMs + ':' + s.ino : 'fehlt';
    }).join('|');
  const unchanged = (id: string, ...files: string[]) => !fullCheck && verified.get(id) === signature(files);
  const remember = (id: string, ...files: string[]) => verified.set(id, signature(files));
  function copyChecked(source: string, target: string) {
    if (unchanged('copy:' + target, source, target)) return;
    copyExact(source, target);
    remember('copy:' + target, source, target);
  }

  function structure(year: string) {
    if (!/^\d{4}$/.test(year)) throw Error('Ungültiges Ablagejahr.');
    for (const name of ['Rechnungen', 'Belege', 'Berichte', 'Jahresabschluss']) makeDir(path.join(archiveRoot, year, name));
    makeDir(path.join(archiveRoot, 'Backups', year));
  }
  const issuedPath = (row: Row) => path.join(store.state, 'issued', safeName(row.id) + '.pdf');

  /** Das PDF einer ausgestellten Rechnung entsteht einmal. Danach wird nur noch geprüft, dass es unverändert ist. */
  async function issuedPdf(row: Row) {
    const source = issuedPath(row), meta = source + '.json', identity = invoiceIdentity(row), id = 'issued:' + row.id + ':' + identity;
    if (!fs.existsSync(source)) {
      const bytes = await renderPdf(invoiceHtml(row), tempRoot);
      writeNew(source, bytes);
      writeNew(meta, JSON.stringify({ identity, sha256: sha(bytes), rendererVersion: PDF_RENDERER_VERSION, created: now() }));
    } else if (!unchanged(id, source, meta)) {
      const known = fs.existsSync(meta) ? readJson(meta) : {};
      if (known.identity !== identity || known.sha256 !== fileSha(source))
        throw Error('Das archivierte Rechnungsoriginal stimmt nicht: ' + row.number);
      remember(id, source, meta);
    }
    return source;
  }
  async function reconcile({ full = false } = {}) {
    const day = today();
    fullCheck = full || verifiedDay !== day;
    if (fullCheck) verified.clear();
    try {
      // Nur was die Ablage braucht: Buchungen, Dokumente, ausgestellte Rechnungen und die Protokolleinträge,
      // die überhaupt eine Belegdatei nennen (statt das ganze Protokoll zu lesen und zu parsen).
      const all = (sql: string): Row[] => store.sqlite.prepare(sql).all();
      const data = {
        entries: all('SELECT * FROM entries'),
        documents: all('SELECT * FROM documents'),
        invoices: all('SELECT * FROM invoices WHERE number IS NOT NULL'),
        audit_events: all(
          `SELECT before_json,after_json FROM audit_events WHERE before_json LIKE '%"file_key"%' OR after_json LIKE '%"file_key"%'`),
      };
      structure(day.slice(0, 4));
      for (const [key, file] of referencedFiles(data as Tables)) {
        const year = file.date.slice(0, 4), name = [file.date, key.slice(9), safeName(file.name)].join('_');
        structure(year);
        copyChecked(store.filePath(key), path.join(archiveRoot, year, 'Belege', name));
      }
      for (const row of data.invoices.filter(x => x.number)) {
        const { date, historical } = JSON.parse(row.data), source = await issuedPdf(row), year = date.slice(0, 4);
        structure(year);
        const name = date + '_' + safeName(row.number) + (historical ? '_Rekonstruktion_' + row.id : '') + '.pdf';
        copyChecked(source, path.join(archiveRoot, year, 'Rechnungen', name));
      }
      await invoiceCopies();
      if (status.archiveError !== null) {
        status.archiveError = null;
        save();
      }
      retryDrivePdfs();
      if (fullCheck) verifiedDay = day;
    } catch (e) {
      status.archiveError = errorInfo(e).message ?? String(e);
      save();
      verified.clear();
      throw e;
    } finally {
      fullCheck = false;
    }
  }

  /** Legt jede archivierte Rechnung auch in den Drive-Ordner. Was nicht klappt, bleibt gemerkt und wird nachgeholt. */
  function retryDrivePdfs() {
    for (const year of yearFolders(archiveRoot))
      for (const file of listFiles(path.join(archiveRoot, year, 'Rechnungen'), year + '/Rechnungen/')) {
        if (!file.name.endsWith('.pdf') || unchanged('pdf:' + file.path, file.path)) continue;
        const sha256 = fileSha(file.path), key = DRIVE_PDF + sha(file.name), old = settings.get(key);
        if (!old) settings.set(key, { relative: file.name, sha256, state: 'pending', at: now() });
        else if (old.sha256 !== sha256) throw Error('Eine archivierte PDF wurde verändert: ' + file.name);
        remember('pdf:' + file.path, file.path);
      }
    let error: string | null = null, copied = 0, pending = 0;
    for (const { key, relative, sha256, at, ...pdf } of settings.list(DRIVE_PDF)) {
      try {
        if (!/^\d{4}\/Rechnungen\/.+\.pdf$/.test(relative) || /\\/.test(relative)
          || relative.split('/').some((part: string) => ['', '.', '..'].includes(part))) throw Error('Ungültiger PDF-Ablagepfad.');
        if (!driveRoot || !fs.statSync(driveRoot, { throwIfNoEntry: false })?.isDirectory())
          throw Error('Google-Drive-Ordner ist nicht erreichbar.');
        const source = path.join(archiveRoot, relative), target = path.join(driveRoot, relative), id = 'drive:' + key + ':' + sha256;
        if (pdf.state !== 'copied' || !unchanged(id, source, target)) {
          if (fileSha(source) !== sha256) throw Error('Die lokale PDF-Prüfsumme stimmt nicht.');
          copyExact(source, target);
          if (fileSha(target) !== sha256) throw Error('Die Drive-Kopie stimmt nicht.');
          if (pdf.state !== 'copied') settings.set(key, { relative, sha256, state: 'copied', at, copiedAt: now() });
          remember(id, source, target);
        }
        copied++;
      } catch (e) {
        pending++;
        error = errorInfo(e).message ?? String(e);
        if (pdf.state !== 'pending' || pdf.error !== error) settings.set(key, { relative, sha256, state: 'pending', at, error });
      }
    }
    const driveArchive = { copied, pending, error, label: pending ? 'Drive-Kopie ausstehend' : 'Im Drive-Ordner abgelegt' };
    if (JSON.stringify(status.driveArchive) === JSON.stringify(driveArchive)) return;
    status.driveArchive = driveArchive;
    save();
  }
  /** Kopiert eine Sicherung in den Drive-Ordner; ein Fehler steht danach im Status. */
  function mirror(file: string) {
    status.driveError = null;
    try {
      if (!driveRoot) throw Error('Google-Drive-Ordner nicht konfiguriert.');
      if (!fs.existsSync(driveRoot)) throw Error('Google-Drive-Ordner ist nicht erreichbar.');
      makeDir(driveRoot);
      const target = path.join(driveRoot, path.basename(file));
      copyExact(file, target);
      status.driveCopy = { path: target, at: now(), sha256: fileSha(target) };
    } catch (e) {
      status.driveError = errorInfo(e).message ?? String(e);
    }
    save();
  }
  return { structure, issuedPath, reconcile, retryDrivePdfs, mirror, checkedToday: () => verifiedDay === today() };
}
