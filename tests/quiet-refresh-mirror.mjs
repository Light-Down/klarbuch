// K1: Abrufe ohne neue Daten lösen keine Sicherung aus; „beim Öffnen“ fragt die Bank nicht mehrfach.
// K2: Die Testumgebung übernimmt Bankdaten aus der Buchhaltung, ohne selbst bei der Bank anzufragen.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { packKey } from '../server/bank/connection.ts';
import { account, bankTx, json, pem, day, today } from './fixtures/bank.mjs';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const tx = (ref, amount, party) => bankTx({ ref, amount, party, text: ref });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Buchhaltung (fragt die Bank ab) mit nachgebauter Bank und nachgebautem Postfach
let clock = Date.parse(today + 'T10:00:00Z'), bankList = [], bankCalls = 0, inbox = [], mailRuns = 0;
const bankFetch = async url => { const u = new URL(url); assert.equal(u.host, 'api.enablebanking.com'); bankCalls++; return json({ transactions: bankList, continuation_key: null }); };
const imapFactory = () => ({ async open() {}, async login() {}, async select() { return { uidValidity: 7 }; }, async search(from) { mailRuns++; return inbox.map((_, i) => i + 1).filter(u => u >= from); }, async fetch(uid) { return inbox[uid - 1]; }, async close() {} });
const liveOrigin = 'http://127.0.0.1:8787';
const { services: live, api: callLive, db: liveDb, settings: liveSettings, archiveRoot: liveArchive, close: closeLive } = klarbuch({
  name: 'quiet-live', origin: liveOrigin, environment: { id: 'main', testing: false }, stripeOptions: { cliEnabled: false }, receiptAiOptions: { vault: memoryVault() },
  bankOptions: { vault: memoryVault({ 'private-key': packKey(pem) }), aiVault: memoryVault(), fetchImpl: bankFetch, now: () => clock },
  mailOptions: { vault: memoryVault({ 'app-password': 'abcdabcdabcdabcd' }), imapFactory, renderPdf: async () => Buffer.from('%PDF-1.4\n%%EOF') },
});
live.structure(today.slice(0, 4));
const zips = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter(f => String(f).endsWith('.zip')).length : 0;

try {
  // Ausgangslage wie auf dem Fuji: Bank verbunden, Mail-Abruf an, alte Zeitstempel stehen noch in der Datenbank.
  liveSettings.set('bank/config', { session: { id: 'sess-1', validUntil: new Date(clock + 90 * 864e5).toISOString(), aspsp: { name: 'Beispielbank', country: 'DE' }, accounts: [account] }, since: day(30), lastSlot: 'alt', lastFetch: new Date(clock - 5 * 3600e3).toISOString(), lastFetchKind: 'automatisch' });
  liveSettings.set('mail-receipts/config', { user: 'mark@example.org', folder: 'Klarbuch', enabled: true, lastUid: 0, uidValidity: 7, lastRun: new Date(Date.now() - 7 * 3600e3).toISOString(), lastError: null, lastResult: { mails: 0, imported: 0 } });
  await live.backup('Test'); const backups = path.join(liveArchive, 'Backups');
  assert.equal(live.needsBackup(), false, 'direkt nach der Sicherung ist nichts offen');
  const n0 = zips(backups); assert.ok(n0 >= 1);

  // K1: Mail-Abruf ohne neue Mails
  assert.equal(live.mailReceipts.due(), true, 'nach über 6 Stunden ist der Abruf fällig');
  const mailBefore = JSON.stringify(liveSettings.get('mail-receipts/config'));
  assert.deepEqual(await live.mailReceipts.run(), { mails: 0, imported: 0 });
  assert.equal(mailRuns, 1); assert.equal(live.needsBackup(), false, 'Mail-Abruf ohne neue Mails löst keine Sicherung aus');
  // Einmalig wandern die alten Zeitstempel aus der Datenbank in die Laufzeit-Datei; danach ändert ein leerer Abruf nichts mehr.
  const mailSteady = JSON.stringify(liveSettings.get('mail-receipts/config'));
  assert.deepEqual(JSON.parse(mailSteady), { user: 'mark@example.org', folder: 'Klarbuch', enabled: true, lastUid: 0, uidValidity: 7 });
  const changes = () => liveDb.prepare('SELECT total_changes() n').get().n, c0 = changes();
  await live.mailReceipts.run(); assert.equal(mailRuns, 2);
  assert.equal(changes(), c0, 'ein weiterer leerer Abruf schreibt gar nicht mehr in die Datenbank');
  assert.equal(JSON.stringify(liveSettings.get('mail-receipts/config')), mailSteady);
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
  const bankStatus = await callLive('/api/local/bank');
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
  assert.ok(!('lastFetch' in liveSettings.get('bank/config')) || liveSettings.get('bank/config').lastFetch !== new Date(clock).toISOString());

  // Echte Änderung: neue Umsätze von der Bank → Sicherung nötig
  bankList = [tx('r1', '14.27', 'Hostinger'), tx('r2', '33.10', 'REWE Markt')];
  assert.deepEqual(Object.keys(await callLive('/api/local/bank/fetch', {})).includes('fetched'), true);
  assert.equal(liveDb.prepare('SELECT COUNT(*) n FROM bank_transactions').get().n, 2);
  assert.equal(live.needsBackup(), true, 'neue Umsätze sind eine echte Änderung');
  await live.backup('Test'); assert.equal(live.needsBackup(), false); assert.equal(zips(backups), n0 + 1);
  // Echte Änderung: Einstellung am Mail-Abruf
  await callLive('/api/local/mail-receipts/settings', { folder: 'Belege' });
  assert.equal(live.needsBackup(), true, 'geänderte Einstellung ist eine echte Änderung');
  assert.ok(!('lastRun' in liveSettings.get('mail-receipts/config')), 'alte Zeitstempel sind aus der Datenbank verschwunden');
  assert.ok((await live.mailReceipts.status()).lastRun, 'und bleiben im Laufzeit-Zustand erhalten');

  // K2: Testumgebung 1 übernimmt die Bankdaten aus der Buchhaltung
  const testVault = memoryVault({ 'private-key': packKey(pem) }); let mirrorCalls = 0, liveUp = true;
  const mirrorFetch = async (url, init) => { const u = new URL(url); assert.equal(u.origin, liveOrigin, 'die Testumgebung spricht nur mit der Buchhaltung, nie mit der Bank'); assert.equal(init?.method || 'GET', 'GET', 'nur lesend'); mirrorCalls++; if (!liveUp) throw Error('ECONNREFUSED'); return live.route(new Request(url)); };
  const { services: test, api: callTest, db: testDb, settings: testSettings, close: closeTest } = klarbuch({
    name: 'quiet-test', receiptAiOptions: { vault: memoryVault() }, bankSource: { mirror: liveOrigin },
    bankOptions: { vault: testVault, aiVault: memoryVault(), fetchImpl: mirrorFetch, now: () => clock },
  });
  // Altlast: In der Testumgebung liegt noch die echte Bank-Freigabe.
  testSettings.set('bank/config', { session: { id: 'sess-1', accounts: [account] }, lastSlot: 'alt' });
  test.structure(today.slice(0, 4));
  const callsBefore = bankCalls;
  await test.bank.tick(); assert.equal(mirrorCalls, 1, 'der Zeitplan der Testumgebung holt aus der Buchhaltung');
  const ids = db => db.prepare('SELECT id,account,date,amount,party,text FROM bank_transactions ORDER BY id').all();
  assert.deepEqual(ids(testDb), ids(liveDb), 'beide Umgebungen haben dieselben Umsätze');
  assert.equal(testSettings.get('bank/config').session, null, 'die Freigabe wird in der Testumgebung nicht mehr aufbewahrt');
  const view = await callTest('/api/local/bank');
  assert.equal(view.connected, true); assert.ok(view.mirrored.at); assert.equal(view.session.aspsp.name, 'Beispielbank'); assert.match(view.session.accounts[0].iban, /^DE89 … 3000$/); assert.equal(view.nextFetch, null);
  assert.equal(view.lastFetch, (await callLive('/api/local/bank')).lastFetch);
  // Neue Umsätze kommen nur über die Buchhaltung herein
  bankList = [...bankList, tx('r3', '9.99', 'Adobe')]; clock += 3600e3; await callLive('/api/local/bank/fetch', {});
  assert.equal((await callTest('/api/local/bank/fetch', {})).mirrored, true, '„Abrufen“ in der Testumgebung übernimmt aus der Buchhaltung');
  assert.equal(ids(testDb).length, 3); assert.deepEqual(ids(testDb), ids(liveDb));
  assert.equal(test.bank.refresh(), 'gespiegelt'); await sleep(30);
  await assert.rejects(callTest('/api/local/bank/connect', { aspsp: { name: 'Beispielbank', country: 'DE' } }), /fragt die Bank nicht selbst ab/);
  await assert.rejects(callTest('/api/local/bank/aspsps'), /fragt die Bank nicht selbst ab/);
  await assert.rejects(callTest('/api/local/bank/disconnect', {}), /in der Buchhaltung verwaltet/);
  await assert.rejects(callTest('/api/local/bank/settings', { privateKey: pem }), /in der Buchhaltung eingerichtet/);
  await assert.rejects(test.bank.fetchTransactions(), /Noch kein Bankkonto|fragt die Bank nicht selbst ab/);
  await assert.rejects(callTest('/api/local/bank/mirror'), e => e.status === 404, 'die Testumgebung gibt selbst nichts weiter');
  assert.equal(bankCalls, callsBefore + 1, 'die Bank wurde nur einmal gefragt, und zwar von der Buchhaltung');
  // Buchen in der Testumgebung verändert die Buchhaltung nicht
  const snapshot = () => JSON.stringify([liveDb.prepare('SELECT id,status,decision,result,version FROM bank_transactions ORDER BY id').all(), liveDb.prepare('SELECT COUNT(*) n FROM entries').get()]), before = snapshot();
  const open = (await callTest('/api/local/bank')).transactions.find(t => t.status === 'open'); assert.ok(open, 'ein offener Umsatz zum Buchen');
  const booked = await callTest('/api/local/bank/book', { items: [{ id: open.id, decision: { kind: 'expense', description: 'Testbuchung', category: 'Software & Abos', share: 100 } }] });
  assert.equal(booked.booked, 1, JSON.stringify(booked));
  assert.equal(testDb.prepare("SELECT COUNT(*) n FROM entries WHERE description='Testbuchung'").get().n, 1);
  assert.equal(snapshot(), before, 'die Buchhaltung bleibt unberührt');
  await callTest('/api/local/bank/fetch', {});
  assert.equal(testDb.prepare('SELECT status FROM bank_transactions WHERE id=?').get(open.id).status !== 'open', true, 'erneutes Übernehmen setzt den Buchungsstand der Testumgebung nicht zurück');
  // Buchhaltung nicht erreichbar: verständliche Meldung, Daten bleiben
  liveUp = false; await assert.rejects(callTest('/api/local/bank/fetch', {}), /Buchhaltung ist gerade nicht erreichbar/); assert.equal(ids(testDb).length, 3);

  // Testumgebung 2: kein Bankabruf, keine Bankdaten
  let offCalls = 0;
  const { services: off, api: callOff, settings: offSettings, close: closeOff } = klarbuch({
    name: 'quiet-off', origin: 'http://127.0.0.1:8794', receiptAiOptions: { vault: memoryVault() }, bankSource: 'off',
    bankOptions: { vault: memoryVault(), aiVault: memoryVault(), fetchImpl: async () => { offCalls++; throw Error('kein Netz'); }, now: () => clock },
  });
  offSettings.set('bank/config', { session: { id: 'sess-1', accounts: [{ uid: 'acc-1' }] } });
  await off.bank.tick(); assert.equal(off.bank.refresh(), 'aus'); off.bank.start(); off.bank.stop();
  await assert.rejects(callOff('/api/local/bank/fetch', {}), /keinen Bankabruf/);
  assert.equal((await callOff('/api/local/bank')).bankOff, true); assert.equal(offCalls, 0);
  closeOff(); closeTest();
  console.log('PASS: leere Mail- und Bankabrufe ohne Sicherung, echte Änderungen mit Sicherung, 6-Stunden-Takt, Abruf beim Öffnen mit Mindestabstand und Tageslimit, Testumgebung übernimmt Bankdaten lesend aus der Buchhaltung, Buchen dort ändert die Buchhaltung nicht, Testumgebung 2 ohne Bank.');
} finally { closeLive(); }
