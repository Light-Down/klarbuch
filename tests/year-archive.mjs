// Jahresarchiv: entsteht am 1. Januar von selbst, ist ohne Klarbuch lesbar und wiederherstellbar, wächst nur bei Änderungen
// und wird nie überschrieben oder aufgeräumt.
import { spawnSync } from 'node:child_process'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import worker from '../server/app/worker.ts'; import { createStore, berlinDate, sha } from '../server/store/storage.ts';
import { createServices } from '../server/app/services.ts'; import { backupsToRemove } from '../server/store/backup.ts'; import { cloudUpload, csvTable } from '../server/store/year-archive.ts'; import { readZip } from '../server/store/zip-read.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-jahr-')), origin = 'http://127.0.0.1:8787';
const memory = () => { const m = new Map(); return { async get(id) { return m.get(id) ?? null; }, async set(id, v) { m.set(id, v); } }; };
// Das alte Jahr ist das laufende: Die Uhr des Archivs steht auf dem nächsten Januar, Buchungen liegen in diesem Jahr.
const year = berlinDate().slice(0, 4), next = Number(year) + 1; let today = year + '-12-31', clock = Date.parse(next + '-01-01T00:10:00Z'), hour = 14;
const archiveRoot = path.join(temp, 'ablage'), driveRoot = path.join(temp, 'drive'), dir = path.join(archiveRoot, 'Jahresarchiv', year); fs.mkdirSync(driveRoot);
const store = createStore(root, path.join(temp, 'daten'));
const options = { root, store, worker, origin, environment: { id: 'main', testing: false }, archiveRoot, driveRoot, paymentLinkOptions: { cliEnabled: false }, stripeOptions: { cliEnabled: false }, receiptAiOptions: { vault: memory() }, bankOptions: { vault: memory(), aiVault: memory() }, yearArchiveOptions: { today: () => today, now: () => clock, hour: () => hour } };
let services = createServices(options); services.structure(year);
const entry = (id, date, text, amount, more = {}) => { const r = { id, date, description: text, type: 'expense', amount, category: 'Software', note: '', file_key: null, file_name: null, created: date + 'T10:00:00.000Z', ...more }; store.sqlite.prepare(`INSERT INTO entries (${Object.keys(r)}) VALUES (${Object.keys(r).map(() => '?')})`).run(...Object.values(r)); };
const zips = () => fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [], open = name => readZip(fs.readFileSync(path.join(dir, name)));
const archives = () => zips().filter(n => n.includes('-Jahresarchiv-'));

try {
  assert.equal(await services.yearArchive.tick(), null, 'im Dezember ohne Daten des Vorjahres entsteht nichts'); assert.deepEqual(zips(), []);
  assert.deepEqual(services.yearArchive.status(), { last: null, next: next + '-01-01', due: null, error: null });

  const receipt = Buffer.from('Beleg im Original'), file = store.filePath('receipts/beleg-1'); fs.writeFileSync(file, receipt); fs.writeFileSync(file + '.json', JSON.stringify({ contentType: 'text/plain' }));
  entry('e1', year + '-01-05', 'Beispiel GmbH', 1190, { file_key: 'receipts/beleg-1', file_name: 'Büro_März.txt' });
  entry('e2', year + '-01-06', '=GEFAHR()', 500); entry('alt', (Number(year) - 1) + '-01-15', 'Aus dem Jahr davor', 700);
  store.sqlite.prepare('INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run('t1', 'a', year + '-01-05', -1190, 'EUR', 'Beispiel GmbH', '', 'Abo', 'booked', 'x', 'x');

  // 1. Januar
  today = next + '-01-01'; assert.equal(await services.yearArchive.tick(), null, 'tagsüber am Monatsersten nicht: Das Speichern müsste so lange warten'); assert.deepEqual(zips(), []);
  assert.equal(services.yearArchive.status().due, year, 'fällig, nicht erst nächstes Jahr');
  hour = 0; const made = await services.yearArchive.tick();
  assert.equal(services.yearArchive.status().error, null); assert.equal(made.year, year); assert.equal(zips().length, 2);
  const zip = open(archives()[0]), names = [...zip.keys()];
  assert.ok(zip.get(names.find(n => n.startsWith('Belege/'))).equals(receipt), 'der Beleg liegt im Original darin');
  for (const n of ['LIESMICH.txt', 'Pruefsummen.txt', 'Tabellen/Protokoll.csv', `Berichte/Archivstand_${year}-01_Monatsbericht.pdf`, `Jahresabschluss/Archivstand_${year}_Jahresuebersicht.pdf`, `Jahresabschluss/Archivstand_${year}_Jahresbuchungen.csv`]) assert.ok(names.includes(n), n);
  assert.equal(zip.get(`Berichte/Archivstand_${year}-01_Monatsbericht.pdf`).subarray(0, 5).toString(), '%PDF-');
  const bookings = zip.get('Tabellen/Buchungen.csv').toString(); assert.match(bookings, /Beispiel GmbH/); assert.match(bookings, /"'=GEFAHR\(\)"/); assert.doesNotMatch(bookings, /Aus dem Jahr davor/);
  assert.match(zip.get('Tabellen/Kontoumsaetze.csv').toString(), /"-1190"/, 'Beträge bleiben Zahlen');
  const readme = zip.get('LIESMICH.txt').toString(); assert.match(readme, new RegExp(`bis Ende ${Number(year) + 8}, .* bis Ende ${Number(year) + 10}`)); assert.match(readme, /ohne Beleg: 1\./);
  for (const line of zip.get('Pruefsummen.txt').toString().trim().split('\n')) { const [hash, name] = line.split('  '); assert.equal(sha(zip.get(name)), hash, name); }
  // Auch mit unzip ausgepackt stimmen Namen (Umlaute) und Prüfsummen.
  const unpacked = path.join(temp, 'ausgepackt'), tool = spawnSync('unzip', ['-q', path.join(dir, archives()[0]), '-d', unpacked], { env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  if (!tool.error) { assert.equal(tool.status, 0, String(tool.stderr)); for (const [name, bytes] of zip) assert.ok(fs.readFileSync(path.join(unpacked, name)).equals(bytes), name); }
  // Die Vollsicherung lässt sich über den normalen Weg wieder einlesen.
  const full = zips().find(n => n.includes('-Vollsicherung-')), form = new FormData(); form.set('file', new File([fs.readFileSync(path.join(dir, full))], full));
  const check = await services.route(new Request(origin + '/api/local/restore/preview', { method: 'POST', headers: { Origin: origin }, body: form })), preview = await check.json(); assert.equal(check.status, 200, preview.error); assert.equal(preview.entries, 3);
  assert.deepEqual(fs.readdirSync(path.join(driveRoot, 'Jahresarchiv', year)).sort(), zips(), 'beide Dateien liegen im Drive-Ordner');
  assert.deepEqual(backupsToRemove(zips()), [], 'das Aufräumen der Sicherungen kennt diese Dateien nicht');
  assert.deepEqual(fs.readdirSync(path.join(archiveRoot, year, 'Berichte')), [], 'die Ablage selbst bleibt unverändert');
  assert.ok(!archives().some(n => [...readZip(fs.readFileSync(services.getStatus().lastBackup.path)).keys()].some(k => k.includes(n))), 'die Tagessicherung packt das Archiv nicht noch einmal ein');

  // Danach: jeder weitere Takt und auch ein Neustart legen nichts Neues an, ein neuer Monat nur bei Änderungen.
  const first = zips().map(n => [n, sha(fs.readFileSync(path.join(dir, n)))]);
  assert.equal(await services.yearArchive.tick(), null); services.stop(); services = createServices(options); assert.equal(await services.yearArchive.tick(), null);
  today = next + '-02-01'; assert.equal(await services.yearArchive.tick(), null, 'nichts geändert, kein neuer Stand');
  entry('e3', year + '-01-30', 'Späte Abbuchung', 300); assert.equal(await services.yearArchive.tick(), null, 'erst zum nächsten Monat');
  entry('neu', next + '-01-02', 'Schon im neuen Jahr', 999);
  today = next + '-03-01'; assert.ok(await services.yearArchive.tick()); assert.equal(archives().length, 2);
  const late = open(archives()[1]).get('Tabellen/Buchungen.csv').toString(); assert.match(late, /Späte Abbuchung/); assert.doesNotMatch(late, /Schon im neuen Jahr/);
  for (const [n, hash] of first) assert.equal(sha(fs.readFileSync(path.join(dir, n))), hash, 'der erste Stand bleibt unverändert');

  // Eine geänderte Monatsnotiz steht im Monatsbericht und zählt als Änderung.
  store.sqlite.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('month:' + year + '-01', JSON.stringify({ text: 'Nachtrag' }));
  today = next + '-03-02'; assert.equal(await services.yearArchive.tick(), null); today = next + '-04-01'; assert.ok(await services.yearArchive.tick(), 'neue Notiz, neuer Stand');
  assert.equal(archives().length, 3);

  // Drive nicht erreichbar: Der Fehler ist sichtbar, der nächste Versuch kommt nach einer Stunde und holt die Kopie nach.
  fs.renameSync(driveRoot, driveRoot + '-weg'); entry('e4', year + '-01-31', 'Noch später', 100); today = next + '-05-01'; await services.yearArchive.tick();
  assert.match(services.yearArchive.status().error, /Google-Drive/); assert.equal(archives().length, 4, 'das Archiv selbst ist trotzdem da');
  fs.renameSync(driveRoot + '-weg', driveRoot); await services.yearArchive.tick(); assert.ok(services.yearArchive.status().error, 'innerhalb einer Stunde kein neuer Versuch');
  clock += 61 * 60e3; await services.yearArchive.tick(); assert.equal(services.yearArchive.status().error, null); assert.equal(archives().length, 4); assert.equal(fs.readdirSync(path.join(driveRoot, 'Jahresarchiv', year)).length, 8);
  // Ergebnis des nächtlichen Hochladens: Ohne Datei bleibt alles wie bisher, sonst zählt, was wirklich ankam.
  const note = path.join(driveRoot, 'hochladen.json'), noon = Date.parse('2026-12-24T12:00:00Z'), said = (state, at = noon) => { fs.writeFileSync(note, JSON.stringify(state)); return cloudUpload(driveRoot, at); };
  assert.deepEqual(cloudUpload(driveRoot), {}); assert.deepEqual(cloudUpload(null), {});
  assert.deepEqual(said({ lastSuccess: '2026-12-24T02:40:00Z', error: null }), { driveCopy: { at: '2026-12-24T02:40:00Z' }, driveError: null });
  assert.equal(said({ lastSuccess: '2026-12-23T02:40:00Z', error: 'x' }).driveError, null, 'ein einzelner Ausfall warnt noch nicht');
  assert.match(said({ lastSuccess: '2026-12-17T02:41:00Z', error: 'x' }).driveError, /^Seit dem 17\.12\.2026 ist nichts mehr/); assert.match(said({ error: 'x' }).driveError, /noch nichts angekommen/);
  services.getStatus().driveError = null; const shown = await (await services.route(new Request(origin + '/api/local/status'))).json(); assert.match(shown.driveError, /noch nichts angekommen/); assert.equal(shown.yearArchive.last.year, year);
  // Kommt die Tagessicherung nicht in den Drive-Ordner, verdeckt ein gelungener Upload das nicht.
  fs.writeFileSync(note, JSON.stringify({ lastSuccess: new Date().toISOString() })); services.getStatus().driveError = 'Kopie gescheitert'; const kept = await (await services.route(new Request(origin + '/api/local/status'))).json(); assert.equal(kept.driveError, 'Kopie gescheitert'); services.getStatus().driveError = null; fs.rmSync(note);

  // Ein Jahr später: Das neue Jahr bekommt sein Archiv, und eine späte Korrektur am vorletzten Jahr erreicht dessen Archiv noch.
  entry('e5', year + '-02-10', 'Korrektur im zweiten Jahr', 50); today = (next + 1) + '-01-01'; hour = 0; await services.yearArchive.tick();
  assert.equal(services.yearArchive.status().error, null); assert.equal(archives().length, 5); assert.equal(fs.readdirSync(path.join(archiveRoot, 'Jahresarchiv', String(next))).length, 2); assert.equal(services.yearArchive.status().last.year, String(next));

  // Server war am 1. Januar aus: Das Archiv kommt beim nächsten Lauf. Scheitert die Sicherung, bleibt nichts Halbes liegen.
  fs.rmSync(path.join(store.dataRoot, 'laufzeit', 'jahresarchiv.json')); services.stop(); today = next + '-01-09'; hour = 14; const count = zips().length;
  services = createServices({ ...options, yearArchiveOptions: { ...options.yearArchiveOptions, backup: async () => { throw Error('Platte voll'); } } }); await services.yearArchive.tick(); assert.equal(services.yearArchive.status().error, 'Platte voll'); assert.equal(zips().length, count);
  services.stop(); clock += 61 * 60e3; services = createServices(options); assert.ok(await services.yearArchive.tick()); assert.equal(services.yearArchive.status().error, null);
  // Scheitert das Veröffentlichen der zweiten Datei, verschwindet auch die erste. Der Fehler bleibt, bis wirklich angelegt wurde.
  entry('e6', year + '-02-11', 'Letzte', 60); today = next + '-02-01'; hour = 5; const before = zips(), rename = fs.renameSync;
  fs.renameSync = (a, b) => { if (String(b).includes('Klarbuch-Vollsicherung-')) throw Error('Umbenennen gescheitert'); return rename(a, b); };
  try { await services.yearArchive.tick(); } finally { fs.renameSync = rename; } assert.deepEqual(zips(), before); assert.equal(services.yearArchive.status().error, 'Umbenennen gescheitert');
  clock += 61 * 60e3; hour = 6; await services.yearArchive.tick(); assert.equal(services.yearArchive.status().error, 'Umbenennen gescheitert', 'ohne neuen Versuch bleibt der Fehler stehen');
  hour = 0; assert.ok(await services.yearArchive.tick()); assert.equal(services.yearArchive.status().error, null); assert.equal(zips().length, before.length + 2);
  assert.equal(csvTable([{ a: '{"logo":"data:image/png;base64,AAA+/="}' }]), '\ufeff"a"\r\n"{""logo"":""[Bild, siehe Vollsicherung]""}"\r\n');
  assert.equal(csvTable([{ a: '5,00', b: 'x"y' }]), '\ufeff"a";"b"\r\n"5,00";"x""y"\r\n');
  console.log('PASS: Jahresarchiv am 1. Januar, lesbar und wiederherstellbar, Nachträge nur bei Änderungen, nie überschrieben, Drive-Kopie wird nachgeholt.');
} finally { services.stop(); store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
