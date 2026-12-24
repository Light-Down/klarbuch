// Echte Daten in der Testumgebung: Übernahme aus einem Live-Datenordner, ohne Netz.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import worker from '../server/app/worker.ts'; import { createStore, berlinDate, sha } from '../server/store/storage.ts'; import { createServices } from '../server/app/services.ts';
import { settingsStore } from '../server/store/secrets.ts'; import { isLiveCopy, liveSource, LIVE_COPY_KEY } from '../server/store/live-copy.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-livecopy-')), today = berlinDate();
const make = (name, environment, origin, extra = {}) => {
  const store = createStore(root, path.join(temp, name, 'data')), env = { DB: store.DB, BUCKET: store.BUCKET };
  const services = createServices({ root, store, worker, origin, environment, archiveRoot: path.join(temp, name, 'archive'), driveRoot: null, bankSource: 'off', paymentLinkOptions: { cliEnabled: false }, financeOptions: { apiKey: async () => null }, ...extra });
  services.structure(today.slice(0, 4));
  const api = async (url, method = 'GET', body) => { const r = await worker.fetch(new Request(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env); const v = await r.json(); assert.equal(r.status, 200, v.error); return v; };
  const call = async (url, body, o = origin) => { const r = await services.route(new Request(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { ...(o ? { Origin: o } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })); const v = await r.json(); if (r.status !== 200) throw Object.assign(Error(v.error), { status: r.status }); return v; };
  const entry = async o => { const f = new FormData(); for (const [k, v] of Object.entries({ date: today, type: 'expense', category: 'Software & Abos', classification: 'operating', note: '', ...o })) f.set(k, v); const r = await worker.fetch(new Request(origin + '/api/entries', { method: 'POST', headers: { Origin: origin }, body: f }), env); const v = await r.json(); assert.equal(r.status, 200, v.error); return v; };
  return { store, services, api, call, entry, settings: settingsStore(store), archive: path.join(temp, name, 'archive') };
};
const invoiceData = customer => ({ sender: 'Mark', address: 'Str. 1\n12345 Ort', taxId: '1', iban: '', email: '', customer, customerAddress: 'Str. 2\n12345 Ort', date: today, serviceDate: today, dueDate: today, note: '', items: [{ description: 'Fotos', quantity: 1, unit: 'Pauschale', price: 50000 }], advanceIds: [] });
const tx = (db, id, party, amount) => db.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,'EUR',?,'','', 'open',?,?)").run(id, 'acc', today, amount, party, today, today);

let transports = 0;
// Zugangsspeicher im Speicher statt Schlüsselbund: je Datenordner und Bereich ein eigener Speicher.
const vaults = new Map(), vault = (dir, scope) => { const k = path.resolve(dir) + '|' + scope; if (!vaults.has(k)) { const m = new Map(); vaults.set(k, { m, async get(id) { return m.get(id) ?? null; }, async set(id, v) { m.set(id, v); } }); } return vaults.get(k); };
const pdfMail = Buffer.from(['From: Adobe <mail@adobe.com>', 'Subject: Rechnung', 'Message-ID: <neu@adobe>', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="A"', '', '--A', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="Rechnung.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4\n% neu ' + 'x'.repeat(400) + '\n%%EOF').toString('base64'), '--A--', ''].join('\r\n'));
const imapAsked = [], imapFactory = () => ({ async open() {}, async login() {}, async select() { return { uidValidity: 7 }; }, async search(from) { imapAsked.push(from); return [42].filter(u => u >= from); }, async fetch() { return pdfMail; }, async close() {} });
const extracted = { is_receipt: true, direction: 'expense', document_type: 'Rechnung', vendor: 'Adobe', invoice_number: 'N1', invoice_date: today, currency: 'EUR', gross_total: 15.46, net_total: 12.99, vat_total: 2.47, vat_rate: 19, description: 'Adobe Abo', category: 'Software & Abos', business_share: 100, confidence: 'high' };
const live = make('live', { id: 'main', label: 'Buchhaltung', testing: false }, 'http://127.0.0.1:8787');
const testData = path.join(temp, 'test', 'data');
const test = make('test', { id: 'test', label: 'Testumgebung', testing: true }, 'http://127.0.0.1:8789', { liveSource: path.join(temp, 'live', 'data'), liveCopyOptions: { vault }, receiptAiOptions: { vault: vault(testData, 'receipt-ai'), extractorFactory: () => async () => ({ result: extracted, model: 'claude-haiku-5-5', usage: {} }) }, mailOptions: { vault: vault(testData, 'mail-receipts'), imapFactory, renderPdf: async () => { throw Error('kein HTML erwartet'); } }, deliveryOptions: { transportFactory: () => { transports++; return { verify: async () => true, close() {} }; } } });
const other = make('test2', { id: 'test', label: 'Testumgebung 2', testing: true }, 'http://127.0.0.1:8794');
try {
  // Buchhaltung: Rechnung, Buchung mit Beleg, Bankumsätze, Zugänge und Schalter
  let inv = await live.api('/api/invoices', 'POST', { data: invoiceData('Erika Beispiel'), kind: 'standard' }); inv = await live.api('/api/invoices/' + inv.id + '/issue', 'POST', {});
  await live.services.reconcile();
  const receipt = new File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10])], 'beleg.pdf', { type: 'application/pdf' });
  const liveEntry = await live.entry({ description: 'Echte Ausgabe', amount: '12.50', file: receipt });
  tx(live.store.sqlite, 'a'.repeat(32), 'Netflix', -1399); tx(live.store.sqlite, 'b'.repeat(32), 'Erika Beispiel', 50000);
  live.settings.set('bank/config', { session: { id: 'live-session' }, autoBook: true });
  live.settings.set('mail-receipts/config', { enabled: true, user: 'echt@example.org', folder: 'Klarbuch', lastUid: 41, uidValidity: 7 });
  live.settings.set('receipt-ai/config', { model: 'claude-haiku-5-5' });
  const liveData = path.join(temp, 'live', 'data');
  await vault(liveData, 'receipt-ai').set('anthropic', 'sk-ant-live-schluessel'); await vault(liveData, 'mail-receipts').set('app-password', 'abcdefghijklmnop');
  await vault(liveData, 'smtp').set('profil', 'smtp-geheim'); await vault(liveData, 'enable-banking').set('private-key', 'bank-geheim');
  await vault(liveData, 'contract-sync').set('production', 'vertrag-geheim'); await vault(liveData, 'stripe-links').set('live', 'stripe-geheim');
  live.settings.set('delivery/link/' + inv.id, { invoiceId: inv.id, linkId: 'plink_live', account: 'acct_live', state: 'active' });
  live.settings.set('delivery/outbox/t1', { token: 't1', invoiceId: inv.id, state: 'queued', to: 'kunde@example.org' });
  live.settings.set('contract-sync/cursor', { position: 99 }); live.settings.set('sender', { name: 'Echt' });
  live.settings.set('contract-sync/contract/' + 'c'.repeat(32), { id: 'c'.repeat(32), reference: 'MM-1', invoiceId: inv.id });

  // Testumgebung: eigene Rechnung mit derselben Nummer, eigener Bankstand, eigene Finanzplanung
  let old = await test.api('/api/invoices', 'POST', { data: invoiceData('Test Kunde'), kind: 'standard' }); old = await test.api('/api/invoices/' + old.id + '/issue', 'POST', {});
  await test.services.reconcile();
  assert.equal(old.number, inv.number, 'beide Seiten haben dieselbe Rechnungsnummer');
  test.settings.set('bank/config', { mirror: { at: 'x' }, autoBook: false });
  test.settings.set('receipt-ai/config', { model: 'claude-sonnet-5-5' });
  test.settings.set('contract-sync/cursor', { position: 3 }); test.settings.set('online/status', { ledgerId: 'test' });
  test.store.sqlite.prepare("INSERT INTO finance_plans (id,name,amount,due,start,created,updated) VALUES ('p1','TÜV',65000,'2027-03-01',?,?,?)").run(today, today, today);
  tx(test.store.sqlite, 'd'.repeat(32), 'Nur im Test', -100);

  // Status und Sperren
  assert.equal((await other.call('/api/local/live-copy')).available, false, 'Testumgebung 2 hat keine Quelle');
  await assert.rejects(() => other.call('/api/local/live-copy', {}), /keine Übernahme/);
  await assert.rejects(() => live.call('/api/local/live-copy', {}), e => e.status === 404, 'die Buchhaltung selbst bietet nichts an');
  await assert.rejects(() => test.call('/api/local/live-copy', {}, 'https://evil.example'), /akzeptiert/);
  let s = await test.call('/api/local/live-copy'); assert.equal(s.available, true); assert.equal(s.info, null); assert.ok(s.sourceAt);
  assert.equal(isLiveCopy(test.store, { testing: true }), false);
  assert.equal(liveSource({ KLARBUCH_LIVE_DATA_DIR: '/x/y' }, 'linux'), '/x/y'); assert.equal(liveSource({}, 'linux'), null); assert.match(liveSource({}, 'darwin'), /Application Support\/Klarbuch$/);

  // Übernahme
  const liveBefore = sha(JSON.stringify(live.store.read()));
  const out = await test.call('/api/local/live-copy', {});
  assert.equal(out.ok, true); assert.equal(out.warning, null, out.warning); assert.equal(out.invoices, 1); assert.equal(out.bank, 2); assert.equal(out.renamed, 1, 'alte Test-PDF mit gleichem Namen umbenannt');
  assert.equal(sha(JSON.stringify(live.store.read())), liveBefore, 'die Buchhaltung bleibt unverändert');
  const invoices = await test.api('/api/invoices'); assert.equal(invoices.length, 1); assert.equal(invoices[0].id, inv.id); assert.equal(JSON.parse(test.store.sqlite.prepare('SELECT data FROM invoices').get().data).customer, 'Erika Beispiel');
  const entries = await test.api('/api/entries'); assert.ok(entries.some(e => e.id === liveEntry.id && e.description === 'Echte Ausgabe'));
  assert.ok(fs.existsSync(test.store.filePath(entries.find(e => e.id === liveEntry.id).file_key)), 'Beleg kopiert');
  assert.deepEqual(test.store.sqlite.prepare('SELECT party FROM bank_transactions ORDER BY party').all().map(x => x.party), ['Erika Beispiel', 'Netflix']);
  assert.deepEqual(test.settings.get('bank/config'), { mirror: { at: 'x' }, autoBook: false }, 'Bankverbindung der Testumgebung bleibt');
  // Belege, KI und Gmail-Abruf kommen mit: Einstellungen samt lastUid und die beiden Zugänge, sonst keine.
  assert.deepEqual(test.settings.get('mail-receipts/config'), live.settings.get('mail-receipts/config'), 'Mail-Abruf samt lastUid kommt mit');
  assert.equal(test.settings.get('receipt-ai/config').model, 'claude-haiku-5-5');
  assert.deepEqual(out.secrets, ['receipt-ai', 'mail-receipts']); assert.ok(!JSON.stringify(out).includes('sk-ant-live'), 'kein Schlüssel in der Antwort');
  assert.equal(await vault(testData, 'receipt-ai').get('anthropic'), 'sk-ant-live-schluessel'); assert.equal(await vault(testData, 'mail-receipts').get('app-password'), 'abcdefghijklmnop');
  for (const [scope, id] of [['smtp', 'profil'], ['enable-banking', 'private-key'], ['contract-sync', 'production'], ['stripe-links', 'live']]) assert.equal(await vault(testData, scope).get(id), null, scope + ' bleibt in der Buchhaltung');
  assert.equal((await test.call('/api/local/receipt-ai')).configured, true, 'KI-Schlüssel vorhanden');
  const mailStatus = await test.call('/api/local/mail-receipts'); assert.equal(mailStatus.passwordStored, true); assert.equal(mailStatus.user, 'echt@example.org');
  assert.equal(test.settings.get('contract-sync/cursor').position, 3); assert.equal(test.settings.get('online/status').ledgerId, 'test');
  assert.equal(test.settings.get('delivery/link/' + inv.id), null, 'Live-Zahlungslinks kommen nicht mit');
  assert.equal(test.settings.get('delivery/outbox/t1').state, 'unknown'); assert.equal(test.settings.get('sender').name, 'Echt');
  assert.ok(test.settings.get('contract-sync/contract/' + 'c'.repeat(32)), 'Verträge sind Daten');
  assert.equal(test.store.sqlite.prepare('SELECT name FROM finance_plans').get().name, 'TÜV', 'Finanzplanung der Testumgebung bleibt');
  assert.equal(isLiveCopy(test.store, { testing: true }), true); assert.equal(isLiveCopy(test.store, { testing: false }), false);
  s = await test.call('/api/local/live-copy'); assert.equal(s.info.invoices, 1);
  const pdfs = fs.readdirSync(path.join(test.archive, today.slice(0, 4), 'Rechnungen')); assert.equal(pdfs.filter(f => f.endsWith('.pdf')).length, 2, pdfs.join());
  assert.ok(fs.readdirSync(path.join(test.archive, 'Backups', today.slice(0, 4))).some(f => f.endsWith('.zip')), 'Sicherung der alten Testdaten');
  assert.equal(test.services.getStatus().archiveError, null);
  // Mit echten Daten: kein Versand
  const profile = { name: 'Marke', from: 'a@example.org', smtp: { host: 'smtp.example.org', port: 465, user: 'a@example.org' } };
  const saved = await test.call('/api/local/invoice-profiles', { ...profile, password: 'geheim' }); assert.equal(saved.passwordConfigured, true);
  await assert.rejects(() => test.call('/api/local/invoice-profiles/' + saved.profile.id + '/verify', {})); assert.equal(transports, 0, 'kein Postfach wird geöffnet');
  test.settings.set(LIVE_COPY_KEY + '-aus', test.settings.get(LIVE_COPY_KEY)); test.store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(LIVE_COPY_KEY);
  await test.call('/api/local/invoice-profiles/' + saved.profile.id + '/verify', {}); assert.equal(transports, 1, 'ohne echte Daten geht der Versand wie bisher');
  test.settings.set(LIVE_COPY_KEY, test.settings.get(LIVE_COPY_KEY + '-aus')); test.store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(LIVE_COPY_KEY + '-aus');
  // Gmail-Abruf in der Testumgebung: fragt erst ab lastUid+1, liest nur in die Testdaten ein, die Buchhaltung bleibt gleich.
  const transportsBefore = transports, liveDrafts = live.store.sqlite.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n, testDrafts = test.store.sqlite.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n, liveMid = sha(JSON.stringify(live.store.read()));
  await test.call('/api/local/mail-receipts/run', {});
  for (let i = 0; i < 200; i++) { const st = await test.call('/api/local/mail-receipts'); if (st.lastRun && !test.store.sqlite.prepare("SELECT 1 FROM receipt_drafts WHERE status='pending'").get()) break; await new Promise(r => setTimeout(r, 10)); }
  assert.deepEqual(imapAsked, [42], 'nur neue Mails nach der letzten Live-Abfrage');
  assert.equal(test.store.sqlite.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n, testDrafts + 1, 'Beleg landet in der Testumgebung');
  assert.equal(test.settings.get('mail-receipts/config').lastUid, 42);
  assert.equal(live.store.sqlite.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n, liveDrafts); assert.equal(live.settings.get('mail-receipts/config').lastUid, 41);
  assert.equal(sha(JSON.stringify(live.store.read())), liveMid, 'die Buchhaltung bleibt beim Mail-Abruf der Testumgebung unverändert');
  assert.equal(transports, transportsBefore, 'auch mit Zugängen kein Versand');
  // Finanzen rechnen mit den übernommenen Umsätzen
  const fin = await test.call('/api/local/finance'); assert.ok(JSON.stringify(fin).includes('Netflix'));
  // Zweite Übernahme: gleicher Stand, nichts doppelt
  const again = await test.call('/api/local/live-copy', {}); assert.equal(again.invoices, 1); assert.equal(again.bank, 2); assert.equal(again.files, 0); assert.equal(again.renamed, 0);
  assert.equal((await test.api('/api/invoices')).length, 1);
  console.log('PASS live-copy');
} finally { for (const x of [live, test, other]) { try { await x.services.stop(); } catch {} x.store.close(); } fs.rmSync(temp, { recursive: true, force: true }); }
