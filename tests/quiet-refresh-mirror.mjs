// K1: Abrufe ohne neue Daten lösen keine Sicherung aus; „beim Öffnen“ fragt die Bank nicht mehrfach.
// K2: Die Testumgebung übernimmt Bankdaten aus der Buchhaltung, ohne selbst bei der Bank anzufragen.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import worker from '../server/app/worker.ts'; import { createStore, berlinDate } from '../server/store/storage.ts'; import { createServices } from '../server/app/services.ts';
import { packKey } from '../server/bank/bank.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-quiet-')), today = berlinDate();
const memory = () => { const m = new Map(); return { async get(id) { return m.get(id) ?? null; }, async set(id, v) { m.set(id, v); } }; };
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const day = n => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const tx = (ref, amount, party) => ({ entry_reference: ref, transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: day(1), creditor: { name: party }, remittance_information: [ref] });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Buchhaltung (fragt die Bank ab) mit nachgebauter Bank und nachgebautem Postfach
let clock = Date.parse(today + 'T10:00:00Z'), bankTx = [], bankCalls = 0, inbox = [], mailRuns = 0;
const bankFetch = async url => { const u = new URL(url); assert.equal(u.host, 'api.enablebanking.com'); bankCalls++; return new Response(JSON.stringify({ transactions: bankTx, continuation_key: null }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
const imapFactory = () => ({ async open() {}, async login() {}, async select() { return { uidValidity: 7 }; }, async search(from) { mailRuns++; return inbox.map((_, i) => i + 1).filter(u => u >= from); }, async fetch(uid) { return inbox[uid - 1]; }, async close() {} });
const liveOrigin = 'http://127.0.0.1:8787', liveStore = createStore(root, path.join(temp, 'live')), liveVault = memory(), mailVault = memory();
await liveVault.set('private-key', packKey(pem)); await mailVault.set('app-password', 'abcdabcdabcdabcd');
const live = createServices({ root, store: liveStore, worker, origin: liveOrigin, environment: { id: 'main', testing: false }, archiveRoot: path.join(temp, 'live-archive'), driveRoot: null, paymentLinkOptions: { cliEnabled: false }, stripeOptions: { cliEnabled: false }, receiptAiOptions: { vault: memory() }, bankOptions: { vault: liveVault, aiVault: memory(), fetchImpl: bankFetch, now: () => clock }, mailOptions: { vault: mailVault, imapFactory, renderPdf: async () => Buffer.from('%PDF-1.4\n%%EOF') } });
live.structure(today.slice(0, 4));
const setting = (store, key, value) => store.sqlite.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
const stored = (store, key) => { const r = store.sqlite.prepare('SELECT value FROM settings WHERE key=?').get(key); return r ? JSON.parse(r.value) : null; };
const req = (origin, url, body) => new Request(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = async (services, origin, url, body) => { const r = await services.route(req(origin, url, body)); const v = await r.json(); if (r.status !== 200) throw Object.assign(Error(v.error || r.status), { status: r.status }); return v; };
const zips = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter(f => String(f).endsWith('.zip')).length : 0;

try {
  // Ausgangslage wie auf dem Fuji: Bank verbunden, Mail-Abruf an, alte Zeitstempel stehen noch in der Datenbank.
  setting(liveStore, 'bank/config', { session: { id: 'sess-1', validUntil: new Date(clock + 90 * 864e5).toISOString(), aspsp: { name: 'Beispielbank', country: 'DE' }, accounts: [{ uid: 'acc-1', iban: 'DE89370400440532013000', name: 'Mark' }] }, since: day(30), lastSlot: 'alt', lastFetch: new Date(clock - 5 * 3600e3).toISOString(), lastFetchKind: 'automatisch' });
  setting(liveStore, 'mail-receipts/config', { user: 'mark@example.org', folder: 'Klarbuch', enabled: true, lastUid: 0, uidValidity: 7, lastRun: new Date(Date.now() - 7 * 3600e3).toISOString(), lastError: null, lastResult: { mails: 0, imported: 0 } });
  await live.backup('Test'); const backups = path.join(temp, 'live-archive', 'Backups');
  assert.equal(live.needsBackup(), false, 'direkt nach der Sicherung ist nichts offen');
  const n0 = zips(backups); assert.ok(n0 >= 1);

  // K1: Mail-Abruf ohne neue Mails
  assert.equal(live.mailReceipts.due(), true, 'nach über 6 Stunden ist der Abruf fällig');
  const mailBefore = JSON.stringify(stored(liveStore, 'mail-receipts/config'));
  assert.deepEqual(await live.mailReceipts.run(), { mails: 0, imported: 0 });
  assert.equal(mailRuns, 1); assert.equal(live.needsBackup(), false, 'Mail-Abruf ohne neue Mails löst keine Sicherung aus');
  // Einmalig wandern die alten Zeitstempel aus der Datenbank in die Laufzeit-Datei; danach ändert ein leerer Abruf nichts mehr.
  const mailSteady = JSON.stringify(stored(liveStore, 'mail-receipts/config'));
  assert.deepEqual(JSON.parse(mailSteady), { user: 'mark@example.org', folder: 'Klarbuch', enabled: true, lastUid: 0, uidValidity: 7 });
  const changes = () => liveStore.sqlite.prepare('SELECT total_changes() n').get().n, c0 = changes();
  await live.mailReceipts.run(); assert.equal(mailRuns, 2);
  assert.equal(changes(), c0, 'ein weiterer leerer Abruf schreibt gar nicht mehr in die Datenbank');
  assert.equal(JSON.stringify(stored(liveStore, 'mail-receipts/config')), mailSteady);
  assert.equal(live.mailReceipts.due(), false, 'der nächste Abruf von allein ist erst in 6 Stunden fällig');
  assert.equal((await live.mailReceipts.status()).everyMinutes, 360);
  assert.ok((await live.mailReceipts.status()).lastRun > JSON.parse(mailBefore).lastRun, 'der neue Zeitstempel steht im Laufzeit-Zustand');
  assert.equal(live.mailReceipts.refresh(), false, 'beim Öffnen direkt danach kein weiterer Abruf'); assert.equal(mailRuns, 2);

  // Mehrfaches start() (beim Hochfahren und bei jedem „jetzt aktualisieren“) legt die Zeitgeber nur einmal an.
  const realInterval = globalThis.setInterval; let intervals = 0; globalThis.setInterval = (...a) => { intervals++; return realInterval(...a); };
  try { live.bank.start(); live.mailReceipts.start(); const once = intervals; assert.equal(once, 2, 'je ein Zeitgeber für Bank-Zeitplan und Mail-Takt'); live.bank.start(); live.mailReceipts.start(); live.bank.start(); live.mailReceipts.start(); assert.equal(intervals, once, 'keine doppelten Zeitgeber'); }
  finally { globalThis.setInterval = realInterval; live.bank.stop(); }
  // K1: Bank-Zeitplanlauf ohne neue Umsätze
  await live.bank.tick();
  assert.equal(bankCalls, 1, 'der fällige Termin fragt die Bank einmal ab');
  assert.equal(live.needsBackup(), false, 'Bank-Zeitplanlauf ohne neue Umsätze löst keine Sicherung aus');
  await live.bank.tick(); assert.equal(bankCalls, 1, 'derselbe Termin wird nicht doppelt abgerufen');
  const bankStatus = await call(live, liveOrigin, '/api/local/bank');
  assert.equal(new Date(bankStatus.lastFetch).getTime(), clock, 'letzter Abruf kommt aus dem Laufzeit-Zustand');

  // „Beim Öffnen“: Mindestabstand 15 Minuten, höchstens 4 Abrufe am Tag
  assert.equal(live.bank.refresh(), 'frisch'); assert.equal(live.refresh().bank, 'frisch'); assert.equal(bankCalls, 1);
  clock += 16 * 60e3; assert.equal(live.bank.refresh(), 'gestartet'); assert.equal(live.bank.refresh(), 'läuft'); await sleep(30); assert.equal(bankCalls, 2);
  assert.equal(live.bank.refresh(), 'frisch', 'mehrfaches Öffnen kurz hintereinander fragt nicht noch einmal');
  clock += 16 * 60e3; assert.equal(live.bank.refresh(), 'gestartet'); await sleep(30);
  clock += 16 * 60e3; assert.equal(live.bank.refresh(), 'gestartet'); await sleep(30); assert.equal(bankCalls, 4);
  clock += 16 * 60e3; assert.equal(live.bank.refresh(), 'tageslimit'); await sleep(30); assert.equal(bankCalls, 4, 'nach 4 Abrufen am Tag ist Schluss');
  assert.equal(live.needsBackup(), false, 'auch nach mehreren leeren Abrufen keine Sicherung');
  assert.equal(zips(backups), n0);
  assert.ok(!('lastFetch' in stored(liveStore, 'bank/config')) || stored(liveStore, 'bank/config').lastFetch !== new Date(clock).toISOString());

  // Echte Änderung: neue Umsätze von der Bank → Sicherung nötig
  bankTx = [tx('r1', '14.27', 'Hostinger'), tx('r2', '33.10', 'REWE Markt')];
  assert.deepEqual(Object.keys(await call(live, liveOrigin, '/api/local/bank/fetch', {})).includes('fetched'), true);
  assert.equal(liveStore.sqlite.prepare('SELECT COUNT(*) n FROM bank_transactions').get().n, 2);
  assert.equal(live.needsBackup(), true, 'neue Umsätze sind eine echte Änderung');
  await live.backup('Test'); assert.equal(live.needsBackup(), false); assert.equal(zips(backups), n0 + 1);
  // Echte Änderung: Einstellung am Mail-Abruf
  await call(live, liveOrigin, '/api/local/mail-receipts/settings', { folder: 'Belege' });
  assert.equal(live.needsBackup(), true, 'geänderte Einstellung ist eine echte Änderung');
  assert.ok(!('lastRun' in stored(liveStore, 'mail-receipts/config')), 'alte Zeitstempel sind aus der Datenbank verschwunden');
  assert.ok((await live.mailReceipts.status()).lastRun, 'und bleiben im Laufzeit-Zustand erhalten');

  // K2: Testumgebung 1 übernimmt die Bankdaten aus der Buchhaltung
  const testOrigin = 'http://127.0.0.1:8789', testStore = createStore(root, path.join(temp, 'test')); let mirrorCalls = 0, liveUp = true;
  const mirrorFetch = async (url, init) => { const u = new URL(url); assert.equal(u.origin, liveOrigin, 'die Testumgebung spricht nur mit der Buchhaltung, nie mit der Bank'); assert.equal(init?.method || 'GET', 'GET', 'nur lesend'); mirrorCalls++; if (!liveUp) throw Error('ECONNREFUSED'); return live.route(new Request(url)); };
  // Altlast: In der Testumgebung liegt noch die echte Bank-Freigabe.
  setting(testStore, 'bank/config', { session: { id: 'sess-1', accounts: [{ uid: 'acc-1', iban: 'DE89370400440532013000', name: 'Mark' }] }, lastSlot: 'alt' });
  const testVault = memory(); await testVault.set('private-key', packKey(pem));
  const test = createServices({ root, store: testStore, worker, origin: testOrigin, environment: { id: 'test', testing: true }, archiveRoot: path.join(temp, 'test-archive'), driveRoot: null, paymentLinkOptions: { cliEnabled: false }, receiptAiOptions: { vault: memory() }, bankSource: { mirror: liveOrigin }, bankOptions: { vault: testVault, aiVault: memory(), fetchImpl: mirrorFetch, now: () => clock } });
  test.structure(today.slice(0, 4));
  const callsBefore = bankCalls;
  await test.bank.tick(); assert.equal(mirrorCalls, 1, 'der Zeitplan der Testumgebung holt aus der Buchhaltung');
  const ids = s => s.sqlite.prepare('SELECT id,account,date,amount,party,text FROM bank_transactions ORDER BY id').all();
  assert.deepEqual(ids(testStore), ids(liveStore), 'beide Umgebungen haben dieselben Umsätze');
  assert.equal(stored(testStore, 'bank/config').session, null, 'die Freigabe wird in der Testumgebung nicht mehr aufbewahrt');
  const view = await call(test, testOrigin, '/api/local/bank');
  assert.equal(view.connected, true); assert.ok(view.mirrored.at); assert.equal(view.session.aspsp.name, 'Beispielbank'); assert.match(view.session.accounts[0].iban, /^DE89 … 3000$/); assert.equal(view.nextFetch, null);
  assert.equal(view.lastFetch, (await call(live, liveOrigin, '/api/local/bank')).lastFetch);
  // Neue Umsätze kommen nur über die Buchhaltung herein
  bankTx = [...bankTx, tx('r3', '9.99', 'Adobe')]; clock += 3600e3; await call(live, liveOrigin, '/api/local/bank/fetch', {});
  assert.equal((await call(test, testOrigin, '/api/local/bank/fetch', {})).mirrored, true, '„Abrufen“ in der Testumgebung übernimmt aus der Buchhaltung');
  assert.equal(ids(testStore).length, 3); assert.deepEqual(ids(testStore), ids(liveStore));
  assert.equal(test.bank.refresh(), 'gespiegelt'); await sleep(30);
  await assert.rejects(call(test, testOrigin, '/api/local/bank/connect', { aspsp: { name: 'Beispielbank', country: 'DE' } }), /fragt die Bank nicht selbst ab/);
  await assert.rejects(call(test, testOrigin, '/api/local/bank/aspsps'), /fragt die Bank nicht selbst ab/);
  await assert.rejects(call(test, testOrigin, '/api/local/bank/disconnect', {}), /in der Buchhaltung verwaltet/);
  await assert.rejects(call(test, testOrigin, '/api/local/bank/settings', { privateKey: pem }), /in der Buchhaltung eingerichtet/);
  await assert.rejects(test.bank.fetchTransactions(), /Noch kein Bankkonto|fragt die Bank nicht selbst ab/);
  await assert.rejects(call(test, testOrigin, '/api/local/bank/mirror'), e => e.status === 404, 'die Testumgebung gibt selbst nichts weiter');
  assert.equal(bankCalls, callsBefore + 1, 'die Bank wurde nur einmal gefragt, und zwar von der Buchhaltung');
  // Buchen in der Testumgebung verändert die Buchhaltung nicht
  const liveSnapshot = JSON.stringify([liveStore.sqlite.prepare('SELECT id,status,decision,result,version FROM bank_transactions ORDER BY id').all(), liveStore.sqlite.prepare('SELECT COUNT(*) n FROM entries').get()]);
  const open = (await call(test, testOrigin, '/api/local/bank')).transactions.find(t => t.status === 'open'); assert.ok(open, 'ein offener Umsatz zum Buchen');
  const booked = await call(test, testOrigin, '/api/local/bank/book', { items: [{ id: open.id, decision: { kind: 'expense', description: 'Testbuchung', category: 'Software & Abos', share: 100 } }] });
  assert.equal(booked.booked, 1, JSON.stringify(booked));
  assert.equal(testStore.sqlite.prepare("SELECT COUNT(*) n FROM entries WHERE description='Testbuchung'").get().n, 1);
  assert.equal(JSON.stringify([liveStore.sqlite.prepare('SELECT id,status,decision,result,version FROM bank_transactions ORDER BY id').all(), liveStore.sqlite.prepare('SELECT COUNT(*) n FROM entries').get()]), liveSnapshot, 'die Buchhaltung bleibt unberührt');
  await call(test, testOrigin, '/api/local/bank/fetch', {});
  assert.equal(testStore.sqlite.prepare('SELECT status FROM bank_transactions WHERE id=?').get(open.id).status !== 'open', true, 'erneutes Übernehmen setzt den Buchungsstand der Testumgebung nicht zurück');
  // Buchhaltung nicht erreichbar: verständliche Meldung, Daten bleiben
  liveUp = false; await assert.rejects(call(test, testOrigin, '/api/local/bank/fetch', {}), /Buchhaltung ist gerade nicht erreichbar/); assert.equal(ids(testStore).length, 3);

  // Testumgebung 2: kein Bankabruf, keine Bankdaten
  const offStore = createStore(root, path.join(temp, 'off')); let offCalls = 0;
  const off = createServices({ root, store: offStore, worker, origin: 'http://127.0.0.1:8794', environment: { id: 'test', testing: true }, archiveRoot: path.join(temp, 'off-archive'), driveRoot: null, paymentLinkOptions: { cliEnabled: false }, receiptAiOptions: { vault: memory() }, bankSource: 'off', bankOptions: { vault: memory(), aiVault: memory(), fetchImpl: async () => { offCalls++; throw Error('kein Netz'); }, now: () => clock } });
  setting(offStore, 'bank/config', { session: { id: 'sess-1', accounts: [{ uid: 'acc-1' }] } });
  await off.bank.tick(); assert.equal(off.bank.refresh(), 'aus'); off.bank.start(); off.bank.stop();
  await assert.rejects(call(off, 'http://127.0.0.1:8794', '/api/local/bank/fetch', {}), /keinen Bankabruf/);
  assert.equal((await call(off, 'http://127.0.0.1:8794', '/api/local/bank')).bankOff, true); assert.equal(offCalls, 0);
  offStore.close(); testStore.close();
  console.log('PASS: leere Mail- und Bankabrufe ohne Sicherung, echte Änderungen mit Sicherung, 6-Stunden-Takt, Abruf beim Öffnen mit Mindestabstand und Tageslimit, Testumgebung übernimmt Bankdaten lesend aus der Buchhaltung, Buchen dort ändert die Buchhaltung nicht, Testumgebung 2 ohne Bank.');
} finally { liveStore.close?.(); fs.rmSync(temp, { recursive: true, force: true }); }
