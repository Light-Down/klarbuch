// Vollständige Sicherungen als ZIP: Datenexport, Datenbank, Belege, Rechnungsoriginale und Ablage.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, type Hash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Environment } from '../app/environments.ts';
import { errorInfo, now, today } from '../app/common.ts';
import type { Archive, BackupInfo, Status } from './archive.ts';
import { listFiles, yearFolders } from './files.ts';
import { sha, stamp, validateDatabase, type Row, type Store } from './storage.ts';
import { readZip } from './zip-read.ts';
import { zipStream } from './zip-write.ts';

// Aufbewahrung (Sohn-Vater-Großvater): die 5 neuesten immer, dazu jeweils die neueste aus den letzten 7 Tagen,
// 4 Kalenderwochen und 12 Monaten mit Sicherung sowie eine pro Jahr. Alles andere wird gelöscht.
// Dieselbe Regel steht für den Mac-Spiegel und den Drive-Ordner in spiegel-zum-mac.sh.
export function backupsToRemove(names: string[]) {
  const week = (name: string) => {
    const day = new Date(name.slice(0, 10) + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
    const year = day.getUTCFullYear();
    return year + '-W' + Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 864e5 + 1) / 7);
  };
  const all = names.filter(name => /^\d{4}-\d{2}-\d{2}_\d{6}_[0-9a-f]+_Klarbuch(-Test)?-Sicherung\.zip$/.test(name)).sort().reverse();
  const keep = new Set(all.slice(0, 5));
  const rules: [(name: string) => string, number][] = [
    [name => name.slice(0, 10), 7], [week, 4], [name => name.slice(0, 7), 12], [name => name.slice(0, 4), Infinity],
  ];
  for (const [period, limit] of rules) {
    const seen = new Set<string>();
    for (const name of all) {
      if (seen.has(period(name)) || seen.size >= limit) continue;
      seen.add(period(name));
      keep.add(name);
    }
  }
  return all.filter(name => !keep.has(name));
}

// Laufzeit-Zeitstempel (letzter Mail-Abruf, letzter Bank-Termin) sind keine Änderung der Buchhaltung und lösen keine Sicherung aus.
const VOLATILE: Record<string, string[]> = {
  'mail-receipts/config': ['lastRun', 'lastError', 'lastResult'],
  'bank/config': ['lastSlot', 'lastFetch', 'lastFetchKind', 'fetchDay', 'fetchCount'],
};
function steady(row: Row): Row {
  if (!VOLATILE[row.key]) return row;
  try {
    const value = JSON.parse(row.value);
    for (const field of VOLATILE[row.key]) delete value[field];
    return { ...row, value: JSON.stringify(value) };
  } catch {
    return row;
  }
}

export type Backup = ReturnType<typeof createBackup>['backup'];
export function createBackup({ store, environment, archive, archiveRoot, driveRoot, tempRoot, status, save, exportData }: {
  store: Store; environment: Environment; archive: Archive; archiveRoot: string; driveRoot: string | null; tempRoot: string;
  status: Status; save(): void; exportData(): Promise<Response>;
}) {
  // Fingerabdruck für „Sicherung nötig?“ über Daten und Ablage. Der Datenbankteil (inkl. ~40 MB Protokoll) wird nur neu
  // gelesen, wenn SQLite eine Änderung meldet: total_changes() zählt alle Schreibvorgänge dieser Verbindung (store.DB und
  // store.sqlite sind dieselbe), data_version ändert sich bei Schreibvorgängen anderer Verbindungen, state wechselt bei
  // Wiederherstellung. Die Ablageliste (nur Name, Größe, Änderungszeit) wird jedes Mal frisch gelesen; sie ist klein.
  let cache: { key: string; hash: Hash } | null = null;
  const dbKey = () => {
    const one = (sql: string) => Object.values(store.sqlite.prepare(sql).get()!)[0];
    return [store.state, one('SELECT total_changes()'), one('PRAGMA data_version')].join(':');
  };
  const archived = () => yearFolders(archiveRoot).flatMap(year => listFiles(path.join(archiveRoot, year), year + '/'));
  const revision = () => {
    const key = dbKey();
    if (cache?.key !== key) {
      const data = store.read();
      data.settings = data.settings.filter(s => s.key !== 'delivery/stripe/sync').map(steady);
      cache = { key, hash: createHash('sha256').update('{"data":' + JSON.stringify(data) + ',"archive":') };
    }
    const list = archived().map(file => {
      const s = fs.statSync(file.path);
      return [file.name, s.size, s.mtimeMs];
    });
    return cache!.hash.copy().update(JSON.stringify(list) + '}').digest('hex');
  };

  // Alte Sicherungen aufräumen; Fehler hier dürfen die Sicherung nie scheitern lassen.
  function prune() {
    try {
      const base = path.join(archiveRoot, 'Backups');
      for (const year of yearFolders(base))
        for (const name of backupsToRemove(fs.readdirSync(path.join(base, year)))) fs.rmSync(path.join(base, year, name), { force: true });
      if (!driveRoot || !fs.existsSync(driveRoot)) return;
      const copies = fs.readdirSync(driveRoot).filter(name => /_Klarbuch(-Test)?-Sicherung\.zip$/.test(name)).sort();
      for (const name of copies.slice(0, -5)) fs.rmSync(path.join(driveRoot, name), { force: true });
    } catch (e) {
      status.pruneError = errorInfo(e).message;
      save();
    }
  }
  function failed(e: unknown): never {
    status.backupError = errorInfo(e).message ?? String(e);
    save();
    throw e;
  }

  /** Schnappschuss aller Inhalte im Speicher, samt Verzeichnis mit Prüfsummen (manifest.json). */
  async function snapshot(reason: string, created: string) {
    const response = await exportData();
    if (!response.ok) throw Error((await response.json()).error || 'Der Datenexport ist fehlgeschlagen.');
    const contents = [...readZip(await response.arrayBuffer())].map(([name, bytes]) => ({ name, bytes }));
    if (!contents.some(file => file.name === 'daten.json')) throw Error('Der Datenexport ist fehlgeschlagen.');
    const dir = fs.mkdtempSync(path.join(tempRoot, 'backup-')), copy = path.join(dir, 'klarbuch.sqlite');
    try {
      store.sqlite.prepare('VACUUM INTO ?').run(copy);
      const check = new DatabaseSync(copy);
      try {
        validateDatabase(check, path.join(store.state, 'files'));
      } finally {
        check.close();
      }
      contents.push({ name: 'lokal/klarbuch.sqlite', bytes: fs.readFileSync(copy) });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const stored = ['files', 'issued'].flatMap(name => listFiles(path.join(store.state, name), 'lokal/' + name + '/'));
    const filed = archived().map(file => ({ ...file, name: 'ablage/' + file.name }));
    for (const file of [...stored, ...filed]) contents.push({ name: file.name, bytes: fs.readFileSync(file.path) });
    if (contents.length > 60000 || contents.reduce((sum, file) => sum + file.bytes.length, 0) > 480 * 1024 * 1024)
      throw Error('Die Sicherung überschreitet 480 MB oder 60.000 Dateien. Bitte eine größere Sicherungslösung einrichten.');
    const files = contents.map(({ name, bytes }) => ({ name, sha256: sha(bytes), size: bytes.length }));
    const manifest = { format: 'klarbuch-local', version: 1, environment: environment.id, created, reason, files };
    contents.push({ name: 'manifest.json', bytes: Buffer.from(JSON.stringify(manifest, null, 2)) });
    return contents.map(({ name, bytes }) => ({ name, open: async () => bytes }));
  }

  // Sicherung in zwei Teilen: Der Schnappschuss (Datenexport, Datenbankkopie, Dateien einlesen) läuft dort, wo backup()
  // aufgerufen wird. Das Verpacken, Prüfen und Kopieren der ZIP (der langsame Teil) läuft mit detach:true im Hintergrund,
  // nacheinander, ohne die Anfrage-Schlange zu blockieren. So warten Klicks am Handy nicht mehr auf eine Sicherung.
  let writing: Promise<unknown> = Promise.resolve(), pendingRevision: string | null = null;
  function backup(reason?: string, options?: { detach?: false }): Promise<BackupInfo>;
  function backup(reason: string, options: { detach: true }): Promise<{ pending: true; reason: string }>;
  async function backup(reason = 'manuell', { detach = false } = {}) {
    try {
      const year = today().slice(0, 4), at = now();
      archive.structure(year);
      const files = await snapshot(reason, at), rev = revision();
      const target = path.join(archiveRoot, 'Backups', year,
        stamp() + (environment.testing ? '_Klarbuch-Test-Sicherung.zip' : '_Klarbuch-Sicherung.zip'));
      const write = async () => {
        const temp = target + '.tmp';
        try {
          await pipeline(Readable.fromWeb(zipStream(files) as never), fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
          readZip(fs.readFileSync(temp));
          fs.linkSync(temp, target);
          status.lastBackup = { path: target, at, reason, revision: rev };
          status.backupError = null;
          save();
          archive.mirror(target);
          prune();
          return status.lastBackup;
        } catch (e) {
          return failed(e);
        } finally {
          fs.rmSync(temp, { force: true });
          if (pendingRevision === rev) pendingRevision = null;
        }
      };
      // Auch ohne detach wartet die Sicherung auf eine noch laufende Hintergrund-Sicherung (keine zwei ZIPs gleichzeitig).
      const job = writing.then(write);
      writing = job.catch(() => {});
      if (!detach) return await job;
      pendingRevision = rev;
      job.catch(e => console.error('Klarbuch Sicherung im Hintergrund fehlgeschlagen:', errorInfo(e).message || e));
      return { pending: true, reason };
    } catch (e) {
      return failed(e);
    }
  }
  return {
    backup, dbKey,
    needsBackup() {
      const rev = revision();
      return status.lastBackup?.revision !== rev && pendingRevision !== rev;
    },
    backupIdle: () => writing,
  };
}
