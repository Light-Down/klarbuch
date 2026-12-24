// Haiku-Helfer: Kategorie aus dem Verlauf/KI, Monats-Check, Mail-Vorfilter, gelernte Bank-Regeln.
import assert from 'node:assert/strict';
import { createAssist, categoryFromHistory, monthFindings, squash } from '../server/ai/assist.ts';
import { parseMail, createMailReceipts } from '../server/receipts/mail-receipts.ts';
import { klarbuch, memoryVault, request } from './fixtures/klarbuch.mjs';

// ---- Verlauf ----
const software = 'Software & Abos', webhosting = 'Hostinger Webhosting';
const past = (description, category, classification) => ({ description, type: 'expense', category, classification });
const rewe = past('Rewe Einkauf', 'Sonstiges', 'private'), history = [...['November', 'Oktober'].map(m => past(webhosting + ' ' + m, software, 'operating')), rewe, rewe];
const known = (description, type = 'expense') => categoryFromHistory(history, { type, description });
let found = known(webhosting + ' Dezember');
assert.deepEqual([found.category, found.source], [software, 'verlauf']);
found = known('REWE Einkauf');
assert.deepEqual([found.classification, found.count], ['private', 2]);
assert.equal(known(webhosting + ' Dezember', 'income'), null);
assert.equal(known('Objektiv Sigma 35mm'), null);

// ---- Monats-Check ohne KI ----
const expense = (id, date, description, amount, extra) =>
  ({ id, date, description, type: 'expense', amount, category: software, classification: 'operating', file_name: 'x.pdf', archived: 0, ...extra });
const entries = [
  ...['09', '10', '11'].map(m => expense('a' + m, '2026-' + m + '-03', webhosting, 1427)),
  expense('b1', '2026-12-05', 'Adobe Creative Cloud', 2399), expense('b2', '2026-12-06', 'Adobe CC Abo', 2399),
  expense('c1', '2026-12-08', 'Kamera-Gurt', 1999, { file_name: null }),
  expense('p1', '2026-12-09', 'Rewe', 5000, { file_name: null, classification: 'private' }),
];
const openTx = { date: '2026-12-02', amount: -900, party: 'Amazon', text: '', status: 'open' };
const findings = monthFindings({ month: '2026-12', entries, today: '2026-12-10', bank: [openTx], drafts: [{ status: 'ready' }] });
const byKind = Object.fromEntries(findings.map(f => [f.kind, f]));
assert.deepEqual(findings.map(f => f.kind).sort(), ['abo', 'bank', 'beleg', 'doppelt', 'entwurf']);
assert.deepEqual(byKind.beleg.entryIds, ['c1']);
assert.deepEqual(byKind.doppelt.entryIds.sort(), ['b1', 'b2']);
assert.match(byKind.abo.title, /Hostinger.*Dezember/);
// Am 2. Dezember ist Hostinger (sonst am 3.) noch nicht überfällig.
assert.ok(!monthFindings({ month: '2026-12', entries, today: '2026-12-02' }).some(f => f.kind === 'abo'));

// ---- Wege mit falscher KI ----
const calls = [], down = Error('down'), vault = memoryVault({ anthropic: 'sk-ant-test' });
let reply = null, day = '2026-12-10';
const clientFactory = ({ apiKey }) => async args => {
  calls.push({ apiKey, ...args });
  if (reply instanceof Error) throw reply;
  return { data: reply };
};
const { store, db, services, api, origin, temp, close } =
  klarbuch({ name: 'assist', receiptAiOptions: { vault }, assistOptions: { clientFactory, today: () => day }, bankOptions: { vault: memoryVault(), aiVault: memoryVault() } });
const { assist, bank } = services;
const addEntry = db.prepare("INSERT INTO entries (id,date,description,type,amount,category,note,file_name,created,classification) VALUES (?,?,?,'expense',?,?,'',?,'x','operating')");
addEntry.run('e1', '2026-11-03', webhosting, 1427, software, 'h.pdf');
addEntry.run('e2', '2026-12-04', 'Adobe Creative Cloud', 2399, 'Sonstiges', null);

const suggest = async (description, answer = reply) => {
  reply = answer;
  return (await api('/api/local/assist/category', { type: 'expense', description, categories: [software, 'Büro & Telefon', 'Sonstiges'] })).suggestion;
};
assert.equal((await suggest(webhosting + ' Januar')).source, 'verlauf');
assert.equal(calls.length, 0, 'Verlauf braucht keine KI');
found = await suggest('Telekom Mobilfunk', { category: 'Büro & Telefon', private: false, reason: 'Telefonvertrag' });
assert.deepEqual([found.category, found.source], ['Büro & Telefon', 'ki']);
assert.equal(calls.at(-1).apiKey, 'sk-ant-test');
assert.ok(JSON.stringify(calls.at(-1).payload).includes('Telekom'));
assert.equal(await suggest('Etwas Neues', { category: 'Erfunden', private: false, reason: '' }), null, 'nur Kategorien aus der Liste');
const silent = console.error; console.error = () => {};
assert.equal(await suggest('Noch was', down), null);
const before = calls.length;
vault.values.delete('anthropic');
assert.equal(await suggest('Ohne Schlüssel'), null);
assert.equal(calls.length, before);
vault.values.set('anthropic', 'sk-ant-test');
await assert.rejects(api('/api/local/assist/category', {}, { headers: { Origin: 'http://evil.invalid' } }), /akzeptiert/);

// Monats-Check mit KI: nur bekannte IDs, Fehler fallen auf die Prüfung ohne KI zurück.
const check = (query, answer) => { reply = answer; return api('/api/local/assist/month-check?month=' + query); };
const issue = { id: 'e2', issue: 'Adobe ist ein Software-Abo.', suggestion: 'Kategorie Software & Abos' };
let month = await check('2026-12&ai=1', { findings: [issue, { id: 'gibtsnicht', issue: 'x', suggestion: 'y' }] });
assert.deepEqual([month.ai.status, month.ai.count], ['ok', 1]);
assert.ok(month.items.some(i => i.kind === 'ki' && i.entryIds[0] === 'e2'));
assert.ok(month.items.some(i => i.kind === 'beleg'));
month = await check('2026-12&ai=1', down);
assert.equal(month.ai.status, 'fehler');
assert.ok(month.items.some(i => i.kind === 'beleg'));
assert.equal((await check('2026-12')).ai, null);
await assert.rejects(check('2026-13'), /Ungültiger Monat/);

// ---- Mail-Vorfilter ----
const mail = (from, subject, type, body) => ['From: ' + from, 'Subject: ' + subject, 'Content-Type: ' + type, '', body].join('\r\n');
const prefilter = (answer, ...parts) => { reply = answer; return assist.mailPrefilter(parseMail(Buffer.from(mail(...parts)))); };
const html = 'text/html; charset=utf-8', plain = ['a@b.de', 'Rechnung', 'text/plain', 'Betrag 10 EUR'];
assert.deepEqual(await prefilter({ is_receipt: false, reason: 'Newsletter' }, 'Shop <news@shop.de>', '20 % auf alles', html, '<html><body><p>Nur heute!</p></body></html>'),
  { receipt: false, reason: 'Newsletter' });
assert.ok(calls.at(-1).payload.text.includes('Nur heute'));
assert.equal((await prefilter({ is_receipt: true, reason: 'Rechnung' }, ...plain)).receipt, true);
assert.equal((await prefilter(down, ...plain)).receipt, true, 'im Zweifel einlesen');
console.error = silent;

// ---- Gelernte Bank-Regeln ----
const addTx = db.prepare(`INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,decision,created,updated)
  VALUES (?,'acc',?,?,'EUR',?,'','Rechnung',?,?,'x','x')`);
const tx = (id, date, amount, party, status, decision) => addTx.run(id, date, amount, party, status, decision ? JSON.stringify(decision) : null);
const booked = { kind: 'expense', description: webhosting, category: software, share: 100 }, hoster = 'Hostinger International';
const rules = async () => (await api('/api/local/assist/bank-rules')).suggestions;
const change = action => api('/api/local/assist/bank-rules', { action, key: squash(hoster), direction: 'out' });
const suggestion = id => JSON.parse(db.prepare('SELECT suggestion FROM bank_transactions WHERE id=?').get(id).suggestion);
tx('t1', '2026-09-03', -1427, hoster.toUpperCase(), 'booked', booked);
tx('t2', '2026-10-03', -1427, hoster, 'booked', booked);
assert.equal((await rules()).length, 0, 'erst ab drei gleichen');
tx('t3', '2026-11-03', -1427, hoster, 'booked', booked);
for (const [id, status, decision] of [['s1', 'ignored', { kind: 'private', reason: '' }], ['s2', 'ignored', { kind: 'private', reason: '' }], ['s3', 'booked', booked]])
  tx(id, '2026-10-01', -500, 'Spotify', status, decision);
tx('o1', '2026-12-03', -1427, hoster, 'open');
const [offer, ...others] = await rules();
assert.equal(others.length, 0, 'Spotify uneinheitlich, kein Vorschlag');
assert.deepEqual([offer.key, offer.count, offer.category], [squash(hoster), 3, software]);
assert.equal((await change('accept')).applied, 1);
assert.equal(suggestion('o1').rule, offer.key);
assert.equal((await rules()).length, 0);
// Neuer Umsatz bekommt den Regel-Vorschlag ohne KI (suggest läuft über ruleSuggestion || learnedRule).
tx('o2', '2027-01-03', -1500, hoster, 'open');
await bank.suggest(['o2']);
const { kind, source, auto, description } = suggestion('o2');
assert.deepEqual({ kind, source, auto, description }, { kind: 'expense', source: 'regel', auto: true, description: webhosting });
assert.equal(assist.learnedRule({ amount: 1427, party: hoster, text: '' }), null, 'Regel gilt nur für Abbuchungen');
await assert.rejects(change('accept'), /nicht mehr aktuell/);
assert.equal((await change('delete')).ok, true);
assert.equal(assist.learnedRule({ amount: -1, party: hoster, text: '' }), null);
assert.equal((await rules()).length, 1);
await change('dismiss');
assert.equal((await rules()).length, 0);

// ---- Abholschleife: Newsletter ohne Anhang wird aussortiert, Mail mit PDF geht ohne Rückfrage durch ----
const pdf = Buffer.from('%PDF-1.4\n' + 'x'.repeat(400)), ingested = [], asked = [];
const attachment = ['--A', 'Content-Type: text/plain', '', 'Siehe Anhang', '--A', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="r.pdf"',
  'Content-Transfer-Encoding: base64', '', pdf.toString('base64'), '--A--', ''].join('\r\n');
const inbox = [
  mail('Shop <news@shop.de>', 'Sale', html, '<p>' + 'Nur heute! '.repeat(30) + '</p>'),
  mail('Hostinger <b@h.com>', 'Invoice', 'multipart/mixed; boundary="A"\r\nMIME-Version: 1.0', attachment),
].map(raw => Buffer.from(raw));
const imapFactory = () => ({
  async open() {}, async login() {}, async close() {}, select: async () => ({ uidValidity: 1 }),
  search: async from => inbox.map((_, i) => i + 1).filter(uid => uid >= from), fetch: async uid => inbox[uid - 1],
});
const mails = createMailReceipts({
  store, workDir: temp, vault: memoryVault(), imapFactory, renderPdf: async () => pdf, receiptAi: { ingest: file => ingested.push(file.name) > 0 },
  prefilter: async message => { asked.push(message.subject); return { receipt: false, reason: 'Werbung' }; },
});
const settings = { user: 'm@example.com', folder: 'Klarbuch', enabled: true, password: 'abcdabcdabcdabcd' };
assert.equal((await mails.route(request(origin + '/api/local/mail-receipts/settings', settings))).status, 200);
const run = await mails.run();
assert.deepEqual([run.mails, run.imported, run.skipped], [2, 1, 1]);
assert.deepEqual(asked, ['Sale'], 'nur die Mail ohne Anhang wird gefragt');
assert.deepEqual(ingested, ['r.pdf']);
const { lastResult } = await mails.status();
assert.deepEqual([lastResult.skipped, lastResult.skippedList[0].reason], [1, 'Werbung']);

// ---- Tageslimit: Vorschläge entfallen, Mails warten bis morgen ----
const limited = createAssist({ store, apiKey: async () => 'k', clientFactory, today: () => day }), letter = parseMail(Buffer.from(mail(...plain)));
reply = { is_receipt: true, reason: '' }; calls.length = 0;
for (let i = 0; i < 300; i++) await limited.mailPrefilter(letter);
assert.deepEqual(await limited.mailPrefilter(letter), { later: true });
assert.equal(calls.length, 300);
day = '2026-12-11';
assert.equal((await limited.mailPrefilter(letter)).receipt, true);
close();
console.log('PASS: Kategorie aus Verlauf und KI, Monats-Check (Belege, Dubletten, Abos, Bank, Entwürfe, KI-Prüfung), Mail-Vorfilter, gelernte Bank-Regeln');
