// @ts-nocheck
// Echte Daten in der Testumgebung: übernimmt den Datenstand der Buchhaltung lesend in die laufende Testumgebung.
// Die Buchhaltung wird dabei nicht verändert (SQLite-Momentaufnahme, Dateien werden nur kopiert). Vorher entsteht
// eine Sicherung der bisherigen Testdaten. Zugänge und Abgleichsstände der Testumgebung bleiben erhalten, die der
// Buchhaltung kommen nicht mit – mit zwei Ausnahmen (SHARED_SECRETS): Der Anthropic-Schlüssel und das Gmail-App-Passwort
// für den Belegabruf werden mitgenommen, samt KI- und Mail-Einstellung (inkl. lastUid), damit Belege, KI-Auslesen und
// Gmail-Abruf in der Testumgebung genauso funktionieren. Beides liest nur (Anthropic-Aufrufe, IMAP BODY.PEEK) und
// schreibt ausschließlich in die Testdaten. Solange der Merker 'live-copy/info' gesetzt ist, sind in der Testumgebung der
// Mailversand, der Online-Abgleich und Meldungen an die Website gesperrt (siehe isLiveCopy).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { validateDatabase, sha, safeName, stamp } from './storage.ts';
import { settingsStore, secretVault } from './secrets.ts';
import { json, fail } from '../app/common.ts';

export const LIVE_COPY_KEY = 'live-copy/info';
// Verbindungen, Zugänge und Abgleichsstände: Hier gilt weiter der Stand der Testumgebung.
export const KEEP_TEST = ['bank/config', 'delivery/stripe/', 'online/', 'contract-sync/status', 'contract-sync/cursor', 'crm/website-cursor/', 'archive/drive-pdf/', 'stripe-sandbox/import/'];
// Kommt aus keiner der beiden Seiten mit: Zahlungslinks gehören zum Live-Stripe-Konto, Prüfergebnisse zu den Live-Zugängen.
export const DROP = ['delivery/link/', 'delivery/profile-check/', 'stripe-sandbox/evidence/', LIVE_COPY_KEY];
// Eigene Tabellen der Testumgebung, die die Buchhaltung (noch) nicht führt oder die Entscheidungen aus der Testumgebung halten.
// Zugänge, die aus der Buchhaltung mitkommen: [Zugangsspeicher, Eintrag]. Bank, Stripe, SMTP, Vertragsabgleich und
// Online-Abgleich gehören nicht dazu.
export const SHARED_SECRETS = [['receipt-ai', 'anthropic'], ['mail-receipts', 'app-password']];
const KEEP_TABLES = /^(finance_|local_migrations$|sqlite_)/;
const starts = (key, list) => list.some(p => key === p || (p.endsWith('/') && key.startsWith(p)));

export const isLiveCopy = (store, environment) => !!environment?.testing && !!store.sqlite.prepare('SELECT 1 FROM settings WHERE key=?').get(LIVE_COPY_KEY);
export const blockIfLiveCopy = (store, environment, what) => { if (isLiveCopy(store, environment)) fail('Diese Testumgebung zeigt echte Daten. ' + what + ' ist hier abgeschaltet.', 409); };

export function liveSource(env = process.env, platform = process.platform) {
  if (env.KLARBUCH_LIVE_DATA_DIR) return path.resolve(env.KLARBUCH_LIVE_DATA_DIR);
  return platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Klarbuch') : null;
}

export function createLiveCopy({ store, environment, source = null, archiveRoot = null, driveRoot = null, backup = async () => {}, reconcile = async () => {}, afterCopy = async () => {}, workDir = os.tmpdir(), vault = secretVault }) {
  const settings = settingsStore(store);
  let running = false;
  const active = () => !!environment.testing && !!source;
  function locate() {
    if (!active()) fail('In dieser Umgebung gibt es keine Übernahme echter Daten.', 404);
    if (path.resolve(source) === path.resolve(store.dataRoot)) fail('Quelle und Ziel sind derselbe Datenordner.', 409);
    let id; try { id = JSON.parse(fs.readFileSync(path.join(source, 'current.json'), 'utf8')).id; } catch { fail('Der Datenstand der Buchhaltung wurde nicht gefunden.', 404); }
    if (!/^[a-zA-Z0-9-]+$/.test(id || '')) fail('Der Datenstand der Buchhaltung ist nicht lesbar.', 409);
    const state = path.join(source, 'states', id), file = path.join(state, 'klarbuch.sqlite');
    if (!fs.existsSync(file)) fail('Die Datenbank der Buchhaltung wurde nicht gefunden.', 404);
    const at = Math.max(...[file, file + '-wal'].filter(f => fs.existsSync(f) && fs.statSync(f).size).map(f => fs.statSync(f).mtimeMs));
    return { state, file, at: new Date(at).toISOString() };
  }
  function status() {
    const info = settings.get(LIVE_COPY_KEY);
    if (!active()) return { available: false, running, info };
    try { return { available: true, running, info, sourceAt: locate().at }; } catch (e) { return { available: false, running, info, reason: e.message }; }
  }
  // Konsistente Momentaufnahme, auch während die Buchhaltung schreibt.
  function snapshot(src, target) {
    let db; const wal = src.file + '-wal';
    try {
      // Ohne Journal ist die Datei für sich vollständig: einfach kopieren, dann entsteht im Quellordner nichts Neues.
      if (!fs.existsSync(wal)) fs.copyFileSync(src.file, target);
      else { db = new DatabaseSync(src.file, { readOnly: true }); db.exec("VACUUM INTO '" + target.replaceAll("'", "''") + "'"); }
    } catch {
      // Spiegel ohne Schreibrecht oder ohne Hilfsdateien: Datei samt Journal kopieren und dort öffnen.
      fs.rmSync(target, { force: true }); fs.copyFileSync(src.file, target);
      if (fs.existsSync(src.file + '-wal')) fs.copyFileSync(src.file + '-wal', target + '-wal');
    } finally { try { db?.close(); } catch {} }
    const check = new DatabaseSync(target);
    try { if (check.prepare('PRAGMA quick_check').get().quick_check !== 'ok') fail('Die Datenbank der Buchhaltung ist gerade nicht lesbar. Bitte gleich noch einmal versuchen.', 409); check.exec('PRAGMA journal_mode=DELETE'); }
    finally { check.close(); }
  }
  function copyDir(from, to) {
    let n = 0; if (!fs.existsSync(from)) return n; fs.mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(from)) {
      const a = path.join(from, name), b = path.join(to, name), s = fs.statSync(a); if (!s.isFile()) continue;
      if (fs.existsSync(b)) { const t = fs.statSync(b); if (t.size === s.size && sha(fs.readFileSync(a)) === sha(fs.readFileSync(b))) continue; fs.rmSync(b, { force: true }); }
      fs.copyFileSync(a, b); fs.chmodSync(b, 0o600); n++;
    }
    return n;
  }
  // Liegt in der Test-Ablage schon eine andere Rechnungs-PDF unter demselben Namen, wird sie umbenannt, nicht ersetzt.
  function clearArchive(db) {
    if (!archiveRoot) return 0; let moved = 0; const tag = '.testdaten-' + stamp();
    for (const row of db.prepare('SELECT id,number,data FROM invoices WHERE number IS NOT NULL').all()) {
      let d; try { d = JSON.parse(row.data); } catch { continue; } if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) continue;
      const relative = d.date.slice(0, 4) + '/Rechnungen/' + d.date + '_' + safeName(row.number) + (d.historical ? '_Rekonstruktion_' + row.id : '') + '.pdf';
      const original = path.join(store.state, 'issued', row.id + '.pdf'), hash = fs.existsSync(original) ? sha(fs.readFileSync(original)) : null;
      for (const base of [archiveRoot, driveRoot]) {
        if (!base) continue; const file = path.join(base, relative);
        try { if (fs.existsSync(file) && sha(fs.readFileSync(file)) !== hash) { fs.renameSync(file, file.slice(0, -4) + tag + '.pdf'); moved++; } } catch {}
      }
      db.prepare('DELETE FROM settings WHERE key=?').run('archive/drive-pdf/' + sha(relative));
    }
    return moved;
  }
  function replace(tmp, src) {
    const db = store.sqlite, cols = (schema, t) => db.prepare('SELECT name FROM pragma_table_info(?,?)').all(t, schema).map(c => c.name);
    db.exec("ATTACH DATABASE '" + tmp.replaceAll("'", "''") + "' AS live");
    try {
      const mine = new Set(db.prepare("SELECT name FROM main.sqlite_master WHERE type='table'").all().map(x => x.name));
      const theirs = db.prepare("SELECT name,sql FROM live.sqlite_master WHERE type='table'").all().filter(t => !KEEP_TABLES.test(t.name));
      for (const t of ['entries', 'invoices', 'payments', 'settings', 'audit_events']) if (!theirs.some(x => x.name === t)) fail('Im Datenstand der Buchhaltung fehlt die Tabelle ' + t + '.', 409);
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('PRAGMA defer_foreign_keys=ON');
        const keep = db.prepare('SELECT key,value FROM main.settings').all().filter(s => starts(s.key, KEEP_TEST) && !starts(s.key, DROP));
        for (const t of theirs) if (!mine.has(t.name)) { db.exec(t.sql); mine.add(t.name); }
        for (const t of theirs) {
          const shared = cols('live', t.name).filter(c => cols('main', t.name).includes(c)).map(c => '"' + c + '"').join(',');
          db.exec(`DELETE FROM main."${t.name}"`);
          db.exec(`INSERT INTO main."${t.name}" (${shared}) SELECT ${shared} FROM live."${t.name}"`);
        }
        for (const s of db.prepare('SELECT key FROM main.settings').all()) if (starts(s.key, KEEP_TEST) || starts(s.key, DROP)) db.prepare('DELETE FROM main.settings WHERE key=?').run(s.key);
        const put = db.prepare('INSERT INTO main.settings (key,value) VALUES (?,?)'); for (const s of keep) put.run(s.key, s.value);
        const seq = db.prepare("SELECT seq FROM live.sqlite_sequence WHERE name='invoice_sequence'").get()?.seq;
        if (seq != null) { if (db.prepare("UPDATE main.sqlite_sequence SET seq=? WHERE name='invoice_sequence'").run(seq).changes === 0) db.prepare("INSERT INTO main.sqlite_sequence (name,seq) VALUES ('invoice_sequence',?)").run(seq); }
        // Angefangene Sendungen der Buchhaltung gelten hier nicht als unterwegs.
        for (const r of db.prepare("SELECT key,value FROM main.settings WHERE key LIKE 'delivery/outbox/%'").all()) { let v; try { v = JSON.parse(r.value); } catch { continue; } if (['queued', 'sending'].includes(v.state)) { v.state = 'unknown'; v.error = 'Aus der Buchhaltung übernommen. In der Testumgebung wird nichts versendet.'; db.prepare('UPDATE main.settings SET value=? WHERE key=?').run(JSON.stringify(v), r.key); } }
        const count = t => mine.has(t) ? db.prepare(`SELECT COUNT(*) n FROM main."${t}"`).get().n : 0;
        const info = { at: new Date().toISOString(), sourceAt: src.at, invoices: count('invoices'), entries: count('entries'), bank: count('bank_transactions') };
        put.run(LIVE_COPY_KEY, JSON.stringify(info));
        validateDatabase(db, path.join(store.state, 'files'));
        info.renamed = clearArchive(db);
        db.exec('COMMIT'); return info;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    } finally { db.exec('DETACH DATABASE live'); }
  }
  async function pull() {
    if (running) fail('Die Übernahme läuft schon.', 409);
    const src = locate(); running = true;
    const tmp = path.join(workDir, 'live-copy-' + randomUUID() + '.sqlite');
    try {
      await backup('vor Übernahme der echten Daten');
      snapshot(src, tmp);
      const files = copyDir(path.join(src.state, 'files'), path.join(store.state, 'files')) + copyDir(path.join(src.state, 'issued'), path.join(store.state, 'issued'));
      const info = replace(tmp, src);
      // Zugänge erst nach geglückter Übernahme; Werte gehen nie in Antwort oder Protokoll, nur die Namen.
      info.secrets = [];
      for (const [scope, id] of SHARED_SECRETS) {
        try { const value = await vault(source, scope).get(id); if (value) { await vault(store.dataRoot, scope).set(id, value); info.secrets.push(scope); } }
        catch (e) { info.secretError = (info.secretError ? info.secretError + ' ' : '') + scope + ': ' + e.message; }
      }
      let warning = null; try { await afterCopy(); await reconcile({ full: true }); } catch (e) { warning = e.message; }
      return { ok: true, ...info, files, warning };
    } finally { running = false; for (const f of [tmp, tmp + '-wal', tmp + '-shm', tmp + '-journal']) fs.rmSync(f, { force: true }); }
  }
  async function route(request) {
    const u = new URL(request.url), p = u.pathname, m = request.method;
    if (p !== '/api/local/live-copy') return null;
    if (!environment.testing) fail('Unbekannte lokale Funktion.', 404);
    if (m === 'GET') return json(status());
    if (m !== 'POST' || request.headers.get('Origin') !== u.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    return json(await pull());
  }
  return { status, pull, route };
}
