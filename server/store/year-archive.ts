// @ts-nocheck
// Jahresarchiv für die Aufbewahrungspflicht (Belege 8 Jahre, Bücher 10 Jahre): entsteht am 1. Januar von selbst für das
// vergangene Jahr und liegt unter Jahresarchiv/<Jahr>/ neben den Sicherungen. Je Stand zwei Dateien:
//   …-Jahresarchiv-<Jahr>_….zip   Rechnungen, Belege, Berichte und Tabellen als normale Dateien, ohne Klarbuch lesbar
//   …-Vollsicherung-<Jahr>_….zip  die vollständige Klarbuch-Sicherung, in den Einstellungen wiederherstellbar
// Abbuchungen und Korrekturen für das alte Jahr kommen oft erst später. Darum prüft Klarbuch danach einmal im Monat, ob
// sich an den letzten beiden Jahren etwas geändert hat, und legt nur dann einen neuen Stand dazu. Vorhandene Stände werden nie
// überschrieben oder gelöscht; das Aufräumen der Sicherungen (backupsToRemove) betrifft diesen Ordner nicht.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { zipStream } from './zip-write.ts';
import { readZip } from './zip-read.ts';
import { berlinDate, sha, stamp } from './storage.ts';
import { runtimeState } from '../app/runtime.ts';

export const YEAR_ARCHIVE_DIR = 'Jahresarchiv';
const RETRY_MS = 60 * 60 * 1000;
// Eingebettete Logos sprengen die Zellen von Excel (32.767 Zeichen). Sie stehen in den PDFs und in der Vollsicherung.
const noImages = s => s.replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, '[Bild, siehe Vollsicherung]');
const cell = v => { let s = v == null ? '' : noImages(String(v)); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = "'" + s; return '"' + s.replaceAll('"', '""') + '"'; };
export const csvTable = rows => { const names = rows.length ? Object.keys(rows[0]) : ['Keine Einträge']; return '\ufeff' + [names, ...rows.map(r => names.map(n => r[n]))].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n'; };
const listFiles = (dir, prefix = '') => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1).flatMap(e => e.isDirectory() ? listFiles(path.join(dir, e.name), prefix + e.name + '/') : [{ name: prefix + e.name, path: path.join(dir, e.name) }]) : [];

// Auf dem Server ist der Drive-Ordner nur eine Zwischenstation: Ein eigener nächtlicher Dienst lädt von dort und aus den
// Archiven zu Google hoch und schreibt das Ergebnis nach hochladen.json ({at, lastSuccess, error}). Fehlt die Datei (Mac mit
// Drive-App), gilt wie bisher die Kopie in den Ordner. So steht nicht „kopiert“ da, wenn in der Cloud nichts ankommt.
export function cloudUpload(driveRoot, now = Date.now()) {
  if (!driveRoot) return {};
  let state; try { state = JSON.parse(fs.readFileSync(path.join(driveRoot, 'hochladen.json'), 'utf8')); } catch { return {}; }
  const last = Date.parse(state.lastSuccess), day = Number.isNaN(last) ? null : new Date(last).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
  // Ein ausgefallener Lauf holt sich meist selbst nach. Gewarnt wird, wenn die Nacht danach nichts angekommen ist.
  const late = day === null || now - last > 36 * 60 * 60 * 1000;
  return { driveCopy: day ? { at: state.lastSuccess } : null, driveError: late ? (day ? 'Seit dem ' + day + ' ist nichts mehr in Google Drive angekommen.' : 'In Google Drive ist noch nichts angekommen.') + ' Bitte am Server die Google-Anmeldung prüfen.' : null };
}

export function createYearArchive({ store, archiveRoot, driveRoot = null, environment, reconcile, backup, buildReport, today = berlinDate, now = () => Date.now(), hour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(now())) }) {
  const runtime = runtimeState(store.dataRoot, 'jahresarchiv'), label = environment.testing ? 'Klarbuch-Test' : 'Klarbuch';
  const all = (sql, ...args) => store.sqlite.prepare(sql).all(...args);
  const hasTable = name => !!store.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

  // Alles, was zum Jahr gehört. Rechnungen zählen nach Rechnungsdatum, Zahlungen nach Zahltag. Das Protokoll reicht vom
  // Jahresbeginn bis heute, damit spätere Korrekturen am alten Jahr nachvollziehbar bleiben.
  function collect(year) {
    const like = year + '-%', invoices = all('SELECT * FROM invoices ORDER BY created,id').filter(r => (JSON.parse(r.data).date || r.created).startsWith(year));
    return {
      Buchungen: all('SELECT * FROM entries WHERE date LIKE ? ORDER BY date,created,id', like),
      Rechnungen: invoices,
      Zahlungen: all('SELECT p.*,i.number AS invoice_number FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.date LIKE ? ORDER BY p.date,p.id', like),
      // Anschaffungen früherer Jahre werden weiter abgeschrieben und gehören deshalb dazu.
      Anschaffungen: all('SELECT * FROM assets WHERE date <= ? ORDER BY date,id', year + '-12-31'),
      Dokumente: all('SELECT * FROM documents WHERE created LIKE ? ORDER BY created,id', like),
      Kontoumsaetze: hasTable('bank_transactions') ? all('SELECT * FROM bank_transactions WHERE date LIKE ? ORDER BY date,id', like) : [],
    };
  }
  const folder = year => path.join(archiveRoot, year), isEmpty = data => !data.Buchungen.length && !data.Rechnungen.length && !data.Dokumente.length;
  // Woran „hat sich das alte Jahr geändert?“ hängt: Inhalt der Tabellen, Monatsnotizen (stehen im Monatsbericht) und die
  // abgelegten Dateien (ohne selbst erzeugte Berichte).
  const notes = year => all('SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key', 'month:' + year + '-%');
  const fingerprint = (year, data) => sha(JSON.stringify([data, notes(year), ['Rechnungen', 'Belege'].flatMap(d => listFiles(path.join(folder(year), d), d + '/')).map(f => [f.name, sha(fs.readFileSync(f.path))])]));

  function readme(year, day, files, data) {
    const de = d => d.split('-').reverse().join('.'), missing = data.Buchungen.filter(r => !r.archived && r.classification !== 'private' && !r.file_key).length;
    return ['Jahresarchiv ' + year + ', Stand ' + de(day), '',
      'Diese ZIP-Datei lässt sich ohne Klarbuch öffnen.', '',
      'Rechnungen/       ausgestellte Rechnungen als PDF', 'Belege/           Belege und Verträge im Original', 'Berichte/         Monatsberichte', 'Jahresabschluss/  Jahresübersicht und Buchungsliste',
      'Tabellen/         alle Daten des Jahres als CSV (öffnet Excel), dazu das Änderungsprotokoll', 'Pruefsummen.txt   SHA-256 je Datei. Damit lässt sich zeigen, dass nichts verändert wurde.', '',
      'Beträge in Tabellen/ stehen in Cent, Logos sind dort durch einen Hinweis ersetzt. Stornierte Buchungen haben archived = 1.', '',
      'Inhalt: ' + data.Buchungen.length + ' Buchungen, ' + data.Rechnungen.length + ' Rechnungen, ' + data.Zahlungen.length + ' Zahlungen, ' + data.Kontoumsaetze.length + ' Kontoumsätze, ' + files.length + ' Dateien.',
      'Betriebliche Buchungen ohne Beleg: ' + missing + '.', '',
      'Kommen bis Ende ' + (Number(year) + 2) + ' noch Buchungen oder Belege für ' + year + ' dazu, legt Klarbuch einen neueren Stand daneben. Dann gilt der neueste.',
      'Aufbewahren: Rechnungen und Belege bis Ende ' + (Number(year) + 8) + ', Bücher und Aufzeichnungen bis Ende ' + (Number(year) + 10) + '.', '',
      'Zum Wiederherstellen in Klarbuch dient die Datei „Vollsicherung“ mit demselben Datum.', ''].join('\r\n');
  }

  async function create(year) {
    year = String(year); await reconcile({ full: true });
    const data = collect(year), hash = fingerprint(year, data), files = [], add = (name, bytes) => { bytes = Buffer.from(bytes); files.push({ name, open: async () => new Uint8Array(bytes), size: bytes.length, sha256: sha(bytes) }); };
    for (const f of listFiles(folder(year))) add(f.name, fs.readFileSync(f.path));
    // Berichte frisch zum heutigen Stand; ohne Eintrag im Ablageordner, damit sie dort nicht jeden Monat dazukommen.
    // Ein Monat zählt auch, wenn es dort nur eine ausgestellte Rechnung gibt: Der Monatsbericht nennt sie als offen.
    const issued = data.Rechnungen.filter(r => r.number && r.kind !== 'cancellation').map(r => ({ date: JSON.parse(r.data).date || r.created }));
    const months = [...new Set([...data.Buchungen, ...data.Zahlungen, ...issued].map(r => r.date.slice(0, 7)))].sort();
    for (const [kind, period] of [...months.map(m => ['month', m]), ['annual', year], ['csv', year]]) { const r = await buildReport(kind, period); add(r.folder + '/Archivstand_' + period + '_' + r.label + '.' + r.extension, r.bytes); }
    for (const [name, rows] of Object.entries({ ...data, Protokoll: all('SELECT * FROM audit_events WHERE created >= ? ORDER BY created,id', year) })) add('Tabellen/' + name + '.csv', csvTable(rows));
    const day = today(); add('LIESMICH.txt', '\ufeff' + readme(year, day, files, data));
    add('Pruefsummen.txt', files.map(f => f.sha256 + '  ' + f.name).join('\n') + '\n');

    // Vollsicherung zuerst: Scheitert sie, bleibt kein halber Stand liegen.
    const full = await backup('Jahresarchiv ' + year);
    const dir = path.join(archiveRoot, YEAR_ARCHIVE_DIR, year), id = year + '_Stand-' + stamp(); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const targets = [path.join(dir, `${label}-Jahresarchiv-${id}.zip`), path.join(dir, `${label}-Vollsicherung-${id}.zip`)], temps = targets.map(t => t + '.tmp'), published = [];
    try {
      await pipeline(Readable.fromWeb(zipStream(files)), fs.createWriteStream(temps[0], { flags: 'wx', mode: 0o600 }));
      const back = readZip(fs.readFileSync(temps[0]));
      if (back.size !== files.length || files.some(f => !back.has(f.name) || sha(back.get(f.name)) !== f.sha256)) throw Error('Die Prüfung des Jahresarchivs ist fehlgeschlagen.');
      fs.copyFileSync(full.path, temps[1], fs.constants.COPYFILE_EXCL);
      if (sha(fs.readFileSync(temps[1])) !== sha(fs.readFileSync(full.path))) throw Error('Die Vollsicherung im Jahresarchiv stimmt nicht.');
      for (const [i, t] of targets.entries()) { fs.renameSync(temps[i], t); published.push(t); }
    } catch (e) { for (const t of published) fs.rmSync(t, { force: true }); throw e; } finally { for (const t of temps) fs.rmSync(t, { force: true }); }
    return { year, at: new Date(now()).toISOString(), day, hash, files: targets.map(t => path.basename(t)), documents: files.length };
  }

  // Kopie in den Drive-Ordner, falls einer eingerichtet ist. Wird bei jedem Takt nachgeholt, bis sie gelungen ist.
  function mirror() {
    if (!driveRoot) return;
    if (!fs.existsSync(driveRoot)) throw Error('Google-Drive-Ordner ist nicht erreichbar.');
    for (const f of listFiles(path.join(archiveRoot, YEAR_ARCHIVE_DIR)).filter(f => f.name.endsWith('.zip'))) {
      const target = path.join(driveRoot, YEAR_ARCHIVE_DIR, f.name), size = fs.statSync(f.path).size;
      if (fs.existsSync(target) && fs.statSync(target).size === size) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 }); const temp = target + '.tmp';
      try { fs.copyFileSync(f.path, temp); if (sha(fs.readFileSync(temp)) !== sha(fs.readFileSync(f.path))) throw Error('Die Drive-Kopie des Jahresarchivs stimmt nicht.'); fs.renameSync(temp, target); } finally { fs.rmSync(temp, { force: true }); }
    }
  }

  const waiting = at => !!at && now() - Date.parse(at) < RETRY_MS, stands = () => runtime.get().stands || {};
  async function tick() {
    const day = today(), month = day.slice(0, 7), previous = Number(day.slice(0, 4)) - 1;
    // Das Anlegen dauert ein bis zwei Minuten, und so lange wartet das Speichern. Deshalb am Monatsersten nur nachts bis
    // 6 Uhr (die Testumgebung versetzt ab 3 Uhr). War der Server da aus, ab dem 2. zu jeder Zeit.
    const quiet = day.slice(8) !== '01' || (hour() < 6 && hour() >= (environment.testing ? 3 : 0));
    let made = null;
    // Anlegen und Kopieren melden Fehler getrennt: Eine gelungene Kopie darf ein fehlendes Archiv nicht verdecken.
    if (quiet && runtime.get().checked !== month && !waiting(runtime.get().errorAt)) {
      try {
        // Das Jahr davor wird nur nachgeführt, wenn es schon ein Archiv hat.
        for (const year of [String(previous - 1), String(previous)]) {
          const last = stands()[year]; if (!last && year !== String(previous)) continue;
          const data = collect(year); if (isEmpty(data) || last?.hash === fingerprint(year, data)) continue;
          made = await create(year); runtime.set({ stands: { ...stands(), [year]: made } }); console.log('Klarbuch: Jahresarchiv ' + year + ' angelegt (' + made.documents + ' Dateien).');
        }
        runtime.set({ checked: month, error: null, errorAt: null });
      } catch (e) { runtime.set({ error: e.message, errorAt: new Date(now()).toISOString() }); console.error('Jahresarchiv:', e?.stack || e); }
    }
    if (!waiting(runtime.get().copyErrorAt)) {
      try { mirror(); if (runtime.get().copyError) runtime.set({ copyError: null, copyErrorAt: null }); }
      catch (e) { runtime.set({ copyError: e.message, copyErrorAt: new Date(now()).toISOString() }); console.error('Jahresarchiv, Drive-Kopie:', e?.stack || e); }
    }
    return made;
  }
  function status() {
    const { error, copyError, checked } = runtime.get(), day = today(), previous = String(Number(day.slice(0, 4)) - 1), last = stands()[Object.keys(stands()).sort().at(-1)];
    // Fällig: Der Januar läuft, aber das vergangene Jahr wurde noch nicht geprüft und hat noch kein Archiv.
    const due = day.slice(5, 7) === '01' && checked !== day.slice(0, 7) && !stands()[previous] ? previous : null;
    return { last: last ? { year: last.year, at: last.at } : null, next: String(Number(day.slice(0, 4)) + 1) + '-01-01', due, error: error || copyError || null };
  }
  return { tick, create, status };
}
