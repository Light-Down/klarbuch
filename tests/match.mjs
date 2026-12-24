// Abgleich Beleg ↔ Abbuchung ↔ Buchung: derselbe Kauf wird einmal gebucht, bekommt seinen Beleg und keine doppelte Frage.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import worker from '../server/app/worker.ts'; import { createStore, berlinDate } from '../server/store/storage.ts'; import { createServices } from '../server/app/services.ts';
import { packKey } from '../server/bank/bank.ts'; import { settingsStore } from '../server/store/secrets.ts';
import { grossOf, refsOf, sharedRef, findEntryForDraft, findBankForDraft, findEntryForTx, historySuggestion, dropDateRemark, merchantWords } from '../server/bank/match.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-match-')), origin = 'http://127.0.0.1:8789', today = berlinDate();
const store = createStore(root, path.join(temp, 'data')), env = { DB: store.DB, BUCKET: store.BUCKET }, db = store.sqlite;
const day = n => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const memory = () => { const m = new Map(); return { async get(id) { return m.get(id) ?? null; }, async set(id, v) { m.set(id, v); } }; };
const vault = memory(), aiVault = memory(); await aiVault.set('anthropic', 'sk-ant-test');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }); await vault.set('private-key', packKey(privateKey.export({ type: 'pkcs8', format: 'pem' })));
const pdf = label => Buffer.from('%PDF-1.4\n% ' + label + ' ' + 'x'.repeat(400) + '\n%%EOF');

// Nachgebaute Bank, nachgebaute KI für Umsätze (zählt mit, was sie gefragt wird) und fürs Belegelesen.
let bankList = []; const aiSeen = []; let aiNote = '';
const fetchImpl = async url => new Response(JSON.stringify(new URL(url).pathname.includes('/transactions') ? { transactions: bankList, continuation_key: null } : {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
const classifierFactory = () => async ({ transactions }) => { aiSeen.push(...transactions.map(t => t.id)); return { items: transactions.map(t => ({ id: t.id, kind: 'expense', invoice_number: '', description: 'KI-Vorschlag', category: 'Software & Abos', business_share: 50, reason: 'unklar', confidence: 'niedrig', note_for_mark: aiNote })) }; };
let answer; const extractorFactory = () => async () => ({ result: answer, model: 'claude-haiku-5-5', usage: {} });
const services = createServices({ root, store, worker, origin, environment: { id: 'test', testing: true }, archiveRoot: path.join(temp, 'archive'), driveRoot: null, paymentLinkOptions: { cliEnabled: false }, financeOptions: { apiKey: async () => null }, receiptAiOptions: { vault: aiVault, extractorFactory }, bankOptions: { vault, aiVault, fetchImpl, classifierFactory } });
services.structure(today.slice(0, 4));
settingsStore(store).set('bank/config', { session: { id: 'sess', accounts: [{ uid: 'acc-1', iban: 'DE89370400440532013000', name: 'Mark' }] }, since: day(40) });
const req = (url, body) => new Request(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = async (url, body) => { const r = await services.route(req(url, body)); const v = await r.json(); if (r.status !== 200) throw Error(v.error || r.status); return v; };
const entries = async () => (await (await worker.fetch(new Request(origin + '/api/entries'), env)).json()).filter(e => !e.archived);
const entry = async o => { const f = new FormData(); for (const [k, v] of Object.entries({ date: day(2), type: 'expense', category: 'Software & Abos', classification: 'operating', note: '', ...o })) f.set(k, v); const r = await worker.fetch(new Request(origin + '/api/entries', { method: 'POST', headers: { Origin: origin }, body: f }), env); const v = await r.json(); assert.equal(r.status, 200, v.error); return v.id; };
const paypal = (ref, amount, shop, date) => ({ entry_reference: ref, transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: date, creditor: { name: 'PayPal Europe S.a.r.l. et Cie S.C.A' }, remittance_information: [ref + '/. ' + shop + ' , Ihr Einkauf bei ' + shop + ' End-to-End-Ref.: ' + ref + ' Mandatsref: MANDAT0000TST Gläubiger-ID: LU96ZZZ0000000000000000058 SEPA-BASISLASTSCHRIFT wiederholend'] });
const fetchBank = async list => { bankList = list; settingsStore(store).set('bank/config', { ...settingsStore(store).get('bank/config') }); return call('/api/local/bank/fetch', {}); };
const txs = () => db.prepare('SELECT * FROM bank_transactions ORDER BY date,created').all().map(r => ({ ...r, s: r.suggestion && JSON.parse(r.suggestion), d: r.decision && JSON.parse(r.decision), res: r.result && JSON.parse(r.result) }));
const notes = () => db.prepare('SELECT kind,title,text,status,tx_id FROM ai_notes ORDER BY created').all();
const openQuestions = () => notes().filter(n => n.status === 'open');
const drafts = () => db.prepare('SELECT id,status,file_name,entry_id,draft FROM receipt_drafts ORDER BY created').all();
const receipt = (o = {}) => ({ is_receipt: true, direction: 'expense', document_type: 'Rechnung', vendor: 'Anthropic Ireland, Limited', invoice_number: '9BF0758D-20415932', invoice_date: day(3), currency: 'EUR', gross_total: 87.56, net_total: 73.58, vat_total: 13.98, vat_rate: 19, description: 'Anthropic Claude Max', category: 'Software & Abos', business_share: 100, share_reason: 'Geschäftlich', confidence: 'hoch', hints: '', ...o });
const ingest = async (label, name, result, subject = 'Your receipt #' + label) => { answer = result; const id = services.receiptAi.ingest({ bytes: pdf(label), name, type: 'application/pdf', origin: { kind: 'mail', subject, from: 'billing@example.com' } }); assert.ok(id, 'Beleg angenommen'); await services.receiptAi.settled(); for (let i = 0; i < 200 && db.prepare("SELECT 1 FROM receipt_drafts WHERE status='pending'").get(); i++) await new Promise(r => setTimeout(r, 10)); await new Promise(r => setTimeout(r, 30)); await services.matcher.run(); return id; };

try {
  // ---- Bausteine ----
  assert.deepEqual(grossOf({ amount: 7005, note: 'Bankumsatz 11.12.2026 · PayPal · 87,56 €, davon 80 % geschäftlich' }), { gross: 8756, share: 80 });
  assert.deepEqual(grossOf({ amount: 1714, note: 'KI-Beleg · Anthropic · Brutto 21,42 €, davon 80 % geschäftlich' }), { gross: 2142, share: 80 });
  assert.deepEqual(grossOf({ amount: 2142, note: '' }), { gross: 2142, share: 100 });
  assert.deepEqual(grossOf({ amount: 9999, note: '87,56 €, davon 80 % geschäftlich' }), { gross: 9999, share: 100 }, 'Vermerk passt nicht zum Betrag: der Betrag gilt');
  const bankText = '1050000000005/. ANTHROPIC. CLAUDE SUB , Ihr Einkauf bei ANTHROPIC. CLAUDE SUB End-to-End-Ref.: 1050000000005 Mandatsref: MANDAT0000TST Gläubiger-ID: LU96ZZZ0000000000000000058 SEPA-BASISLASTSCHRIFT';
  assert.ok(refsOf(bankText).has('1050000000005')); assert.ok(!refsOf(bankText).has('mandat0000tst'), 'Mandat gehört zum Händler, nicht zum Kauf'); assert.ok(![...refsOf(bankText)].some(r => r.startsWith('lu96')));
  assert.equal(sharedRef(refsOf('9BF0758D-20415932'), refsOf('Invoice-9BF0758D-20415932.pdf')), '9bf0758d20415932');
  assert.equal(sharedRef(refsOf('Your receipt from Anthropic #1111-2222-3333'), refsOf('Receipt-1111-2222-3333.pdf')), '111122223333');
  assert.equal(refsOf('am 11.12.2026 über 87,56 € Dez. 2026').size, 0, 'Datum und Betrag sind keine Nummern');
  assert.deepEqual(merchantWords({ party: 'PayPal Europe S.a.r.l. et Cie S.C.A', text: bankText }), ['claude', 'anthropic']);
  const d = { type: 'expense', gross: 8756, date: '2026-12-09', vendor: 'Anthropic Ireland, Limited', invoiceNumber: '9BF0758D-20415932' };
  const booked = { id: 'e1', type: 'expense', date: '2026-12-10', amount: 7005, description: 'Anthropic Claude Abo (PayPal-Lastschrift)', note: '87,56 €, davon 80 % geschäftlich', file_key: null };
  assert.equal(findEntryForDraft(d, [booked]).entry.id, 'e1', 'anteilig gebuchte Buchung wird am vollen Betrag erkannt');
  assert.equal(findEntryForDraft(d, [{ ...booked, description: 'Hostinger', note: booked.note }]), null, 'anderer Anbieter');
  assert.equal(findEntryForDraft(d, [{ ...booked, date: '2026-11-10' }]), null, 'Vormonat');
  assert.deepEqual(Object.keys(findEntryForDraft(d, [{ ...booked, file_key: 'k', file_name: 'Invoice-9BF0758D-20415932.pdf' }])), ['entry', 'same'], 'gleiche Nummer: derselbe Kauf');
  assert.equal(findEntryForDraft(d, [{ ...booked, file_key: 'k', file_name: 'anders.pdf' }]).taken, true, 'Buchung mit anderem Beleg: nicht selbst entscheiden');
  const tx = { id: 't1', status: 'open', date: '2026-12-11', amount: -8756, party: 'PayPal Europe S.a.r.l. et Cie S.C.A', text: bankText };
  assert.equal(findBankForDraft(d, [tx]).id, 't1'); assert.equal(findBankForDraft(d, [{ ...tx, amount: -8755 }]), null); assert.equal(findBankForDraft(d, [{ ...tx, date: '2027-01-02' }]), null, 'mehr als 21 Tage nach dem Beleg');
  // Lastschrift kommt erst 12 Tage nach dem Rechnungsdatum (so bucht z. B. ein Kabelanbieter ab): trotzdem verbunden.
  const vd = { type: 'expense', gross: 2798, date: '2026-12-07', vendor: 'Vodafone West GmbH', invoiceNumber: '00999888777' };
  const vtx = { id: 'v1', status: 'open', date: '2026-12-19', amount: -2798, party: 'Vodafone West GmbH', text: 'VODAFONE WEST GMBH KDNR.1 RGN 00999888777 SEPA-BASISLASTSCHRIFT' };
  assert.equal(findBankForDraft(vd, [vtx]).id, 'v1', 'Abbuchung 12 Tage nach dem Beleg');
  assert.equal(findBankForDraft(vd, [{ ...vtx, date: '2026-12-28' }]).id, 'v1', 'Abbuchung 21 Tage nach dem Beleg');
  assert.equal(findEntryForDraft(vd, [{ id: 've', type: 'expense', date: '2026-12-19', amount: 560, description: 'Vodafone Mobilfunk/Internet', note: '27,98 €, davon 20 % geschäftlich', file_key: null }]).entry.id, 've', 'Buchung vom Abbuchungstag bekommt den Beleg'); assert.equal(findBankForDraft(d, [{ ...tx, text: 'Ihr Einkauf bei Hostinger' }]), null);
  assert.equal(findEntryForTx(tx, [booked]).entry.id, 'e1'); assert.equal(findEntryForTx(tx, [booked], new Set(['e1'])), null, 'schon verbundene Buchung');
  assert.equal(findEntryForTx(tx, [booked, { ...booked, id: 'e2', amount: 8756, note: '' }]).double, true, 'zwei Buchungen, eine Abbuchung');
  assert.equal(findEntryForTx(tx, [booked, { ...booked, id: 'e2', amount: 8756, note: '' }], new Set(), [tx, { ...tx, id: 't2' }]).entry.id, 'e1', 'zwei Buchungen, zwei Abbuchungen: zwei Käufe');
  const past = [{ date: '2026-11-11', amount: -2142, party: tx.party, text: bankText, decision: { kind: 'expense', description: 'Anthropic Claude Abo', category: 'Software & Abos', share: 80 } }];
  assert.deepEqual([historySuggestion(tx, past).share, historySuggestion(tx, past).source, historySuggestion(tx, past).confidence], [80, 'verlauf', 'hoch']);
  assert.equal(historySuggestion(tx, [...past, { ...past[0], date: '2026-10-11', decision: { kind: 'private' } }]), null, 'uneinheitlich: kein Vorschlag aus dem Verlauf');
  assert.equal(historySuggestion({ ...tx, text: 'Ihr Einkauf bei Hostinger' }, past), null);
  const remark = 'Nutzt du das Claude-Abo geschäftlich? Außerdem ist das Buchungsdatum 2026-12-11 und liegt nach heute, also prüfe bitte, ob das Datum stimmt.';
  assert.equal(dropDateRemark(remark, '2026-12-11', '2026-12-10'), 'Nutzt du das Claude-Abo geschäftlich?');
  assert.equal(dropDateRemark(remark, '2026-12-30', '2026-12-10'), remark, 'weit in der Zukunft bleibt der Hinweis');
  assert.equal(dropDateRemark('Das Buchungsdatum liegt in der Zukunft.', '2026-12-11', '2026-12-10'), '');

  // ---- A: Abbuchung zuerst anteilig gebucht, danach kommen Rechnung und Quittung (Marks Fall vom 10.12.2026) ----
  aiNote = 'Geschäftlich oder privat?';
  let out = await fetchBank([paypal('1050000000005', '87.56', 'ANTHROPIC. CLAUDE SUB', day(1))]);
  assert.equal(out.fetched, 1); assert.equal(aiSeen.length, 1, 'ohne Verlauf und ohne Beleg fragt Klarbuch die KI');
  const t1 = txs()[0]; assert.equal(openQuestions().length, 1, 'die KI hat eine Frage notiert');
  await call('/api/local/bank/book', { items: [{ id: t1.id, decision: { kind: 'expense', description: 'Anthropic Claude Abo (PayPal-Lastschrift)', category: 'Software & Abos', share: 80 } }] });
  assert.equal(openQuestions().length, 0, 'gebucht über die Bankseite: Die Frage ist damit erledigt');
  let list = await entries(); assert.equal(list.length, 1); assert.equal(list[0].amount, 7005); assert.equal(list[0].file_name, null);
  await ingest('rechnung-max', 'Invoice-9BF0758D-20415932.pdf', receipt());
  await ingest('quittung-max', 'Receipt-2150-4608-9741.pdf', receipt({ document_type: 'Quittung' }));
  list = await entries(); assert.equal(list.length, 1, 'kein zweites Mal gebucht'); assert.equal(list[0].file_name, 'Invoice-9BF0758D-20415932.pdf', 'die Rechnung hängt an der Buchung'); assert.equal(list[0].amount, 7005, 'der gebuchte Anteil bleibt');
  assert.deepEqual(drafts().map(x => x.status), ['accepted', 'discarded'], 'Rechnung angehängt, Quittung als Zweitbeleg aussortiert');
  assert.equal(openQuestions().length, 0); assert.ok(notes().some(n => /Beleg angehängt/.test(n.title) && /80 %/.test(n.text))); assert.ok(notes().some(n => /Zweitbeleg aussortiert/.test(n.title)));

  // ---- Verlauf: nächste Abbuchung desselben Händlers ohne Beleg → Vorschlag wie zuletzt, keine KI, keine Frage ----
  out = await fetchBank([paypal('1055200000001', '21.42', 'ANTHROPIC. CLAUDE SUB', day(0))]);
  let t2 = txs().find(t => t.amount === -2142);
  assert.equal(aiSeen.length, 1, 'die KI wird nicht noch einmal gefragt'); assert.deepEqual([t2.s.source, t2.s.share, t2.s.category, t2.status], ['verlauf', 80, 'Software & Abos', 'open']); assert.equal(openQuestions().length, 0);
  await call('/api/local/bank/book', { items: [{ id: t2.id, decision: { kind: 'private', reason: 'Test' } }] });

  // ---- B: Beleg kommt zuerst per Mail, die Abbuchung zwei Tage später ----
  const adobe = receipt({ vendor: 'Adobe Systems Software Ireland', invoice_number: 'IEN2026-777', invoice_date: day(3), gross_total: 15.46, description: 'Adobe Creative Cloud Foto-Abo' });
  const before = (await entries()).length;
  await ingest('adobe', 'Adobe-Rechnung.pdf', adobe);
  assert.equal((await entries()).length, before, 'ohne Abbuchung wird noch nichts gebucht'); assert.equal(openQuestions().length, 0, 'und in den ersten Tagen auch nichts gefragt');
  assert.equal(drafts().at(-1).status, 'ready');
  out = await fetchBank([paypal('1055300000002', '15.46', 'Adobe Systems', day(1))]);
  const t3 = txs().find(t => t.amount === -1546), e3 = (await entries()).find(e => e.id === t3.res?.entryId);
  assert.equal(t3.status, 'booked'); assert.ok(e3, 'einmal gebucht'); assert.deepEqual([e3.amount, e3.file_name, e3.date], [1546, 'Adobe-Rechnung.pdf', day(3)]); assert.match(e3.note, /Bankumsatz .* über PayPal/);
  assert.equal((await entries()).length, before + 1); assert.equal(drafts().at(-1).status, 'accepted'); assert.equal(aiSeen.length, 1, 'keine KI nötig'); assert.equal(openQuestions().length, 0);
  assert.ok(notes().some(n => /Adobe.*gebucht/.test(n.title) && /gehören zusammen/.test(n.text)));

  // ---- B2: Beleg und Abbuchung beim selben Händler mit bekanntem Anteil → Anteil wie zuletzt ----
  await ingest('rechnung-pro', 'Invoice-9BF0758D-30000001.pdf', receipt({ invoice_number: '9BF0758D-30000001', gross_total: 21.42, invoice_date: day(2), description: 'Anthropic Claude Pro' }));
  out = await fetchBank([paypal('1055400000003', '21.42', 'ANTHROPIC. CLAUDE SUB', day(1))]);
  const t4 = txs().find(t => t.amount === -2142 && t.res?.draftId), e4 = (await entries()).find(e => e.id === t4.res.entryId);
  assert.deepEqual([t4.status, t4.d.share, e4.amount, grossOf(e4).gross], ['booked', 80, 1714, 2142], '80 % wie zuletzt bei diesem Anbieter');

  // ---- C: von Hand aus dem Beleg gebucht, danach kommt die Abbuchung → „schon gebucht“, nichts doppelt ----
  const host = receipt({ vendor: 'Hostinger International Ltd.', invoice_number: 'H_56378527', invoice_date: day(4), gross_total: 14.27, description: 'Hostinger Domain' });
  const hid = await ingest('hostinger-1', 'Hostinger-1.pdf', host);
  await call('/api/local/receipt-ai/accept', { ids: [hid] });
  const count = (await entries()).length;
  out = await fetchBank([{ entry_reference: 'h1', transaction_amount: { amount: '14.27', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: day(2), creditor: { name: 'Hostinger International Ltd' }, remittance_information: ['H_56378527 Hostinger'] }]);
  const t5 = txs().find(t => t.amount === -1427);
  assert.deepEqual([t5.status, t5.d.kind, t5.d.auto], ['ignored', 'skip', true]); assert.match(t5.d.reason, /Schon gebucht: „Hostinger Domain“/); assert.equal((await entries()).length, count); assert.equal(aiSeen.length, 1);
  await call('/api/local/bank/' + t5.id + '/reopen', {}); assert.equal(txs().find(t => t.id === t5.id).status, 'open', 'lässt sich wieder öffnen');
  await services.matcher.run(); assert.equal(txs().find(t => t.id === t5.id).status, 'ignored');

  // ---- D: derselbe Kauf zweimal gebucht (einmal voll, einmal anteilig), eine Abbuchung → genau eine Frage ----
  await entry({ date: day(3), description: 'Seohelfer SEO', amount: '29.00' });
  await entry({ date: day(2), description: 'Seohelfer Abo', amount: '23.20', note: 'KI-Beleg · Seohelfer · Brutto 29,00 €, davon 80 % geschäftlich' });
  db.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,?,?,?,?,'open',?,?)").run('d'.repeat(32), 'acc-1', day(1), -2900, 'EUR', 'PayPal Europe S.a.r.l. et Cie S.C.A', '', '77/. Seohelfer , Ihr Einkauf bei Seohelfer', new Date().toISOString(), new Date().toISOString());
  await services.matcher.run(); await services.matcher.run();
  const q = openQuestions().filter(n => /doppelt gebucht/.test(n.title));
  assert.equal(q.length, 1, 'nur einmal gefragt'); assert.match(q[0].text, /eine Abbuchung über 29,00 € .* aber 2: .*Bitte eine davon/); assert.equal(txs().find(t => t.id === 'd'.repeat(32)).status, 'open');

  // ---- D2: zwei Abbuchungen gleicher Betrag am selben Tag (zwei Domains), zwei Buchungen → jede bekommt ihre eigene, keine Frage ----
  const w1 = await entry({ date: day(1), description: 'Strato · Domain eins.de', amount: '9.60' }), w2 = await entry({ date: day(1), description: 'Strato · Domain zwei.de', amount: '9.60' });
  for (const id of ['e'.repeat(32), 'f'.repeat(32)]) db.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,?,?,?,?,'open',?,?)").run(id, 'acc-1', day(1), -960, 'EUR', 'Strato AG', '', 'Strato Domain Rechnung', new Date().toISOString(), new Date().toISOString());
  const openBefore = openQuestions().length;
  await services.matcher.run();
  const two = txs().filter(t => t.amount === -960);
  assert.deepEqual(two.map(t => t.status), ['ignored', 'ignored'], 'beide Abbuchungen zugeordnet'); assert.deepEqual(two.map(t => t.d.entryId).sort(), [w1, w2].sort(), 'jede Abbuchung ihre eigene Buchung'); assert.equal(openQuestions().length, openBefore, 'keine neue Frage');

  // ---- E: Hinweis auf ein Datum „nach heute“ kommt nicht mehr bei Mark an ----
  aiNote = 'Außerdem ist das Buchungsdatum ' + day(-1) + ' und liegt nach heute, bitte prüfen.';
  out = await fetchBank([{ entry_reference: 'neu1', transaction_amount: { amount: '9.99', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: day(-1), creditor: { name: 'Neuer Laden GmbH' }, remittance_information: ['Bestellung'] }]);
  const t6 = txs().find(t => t.amount === -999);
  assert.equal(t6.s.note, undefined, 'die KI-Notiz bestand nur aus dem Datumshinweis'); assert.ok(!openQuestions().some(n => n.tx_id === t6.id));

  // ---- F: Beleg bleibt tagelang ohne Abbuchung → genau eine Frage ----
  const lone = await ingest('allein', 'Allein.pdf', receipt({ vendor: 'Kamera Express', invoice_number: 'KE-778899', invoice_date: day(25), gross_total: 49.9, description: 'Kamera-Zubehör' }));
  assert.ok(!openQuestions().some(n => /Kamera Express/.test(n.title)), 'frisch eingegangen: noch keine Frage');
  db.prepare('UPDATE receipt_drafts SET created=? WHERE id=?').run(new Date(Date.now() - 23 * 864e5).toISOString(), lone);
  await services.matcher.run(); await services.matcher.run();
  assert.equal(openQuestions().filter(n => /Beleg ohne Abbuchung: Kamera Express/.test(n.title)).length, 1);

  // ---- G: Beleg in Dollar wartet im Hintergrund; der Euro-Betrag kommt aus der Abbuchung, dann wird einmal gebucht ----
  const usd = { invoice_number: '9BF0758D-20452414', currency: 'USD', gross_total: 5.95, net_total: 5, vat_total: 0.95, invoice_date: day(2), description: 'Anthropic Guthaben' };
  const u1 = await ingest('usd-rechnung', 'Invoice-9BF0758D-20452414.pdf', receipt(usd));
  await ingest('usd-quittung', 'Receipt-2061-3639-9740.pdf', receipt({ ...usd, document_type: 'Quittung' }));
  let view = (await call('/api/local/receipt-ai')).drafts.find(x => x.id === u1);
  assert.deepEqual([view.status, view.waiting, view.draft.gross], ['ready', true, 0], 'abgelegt, wartet, noch kein Euro-Betrag');
  const nBefore = (await entries()).length;
  out = await fetchBank([paypal('1055500000004', '5.42', 'ANTHROPIC', day(0))]);
  const t7 = txs().find(t => t.amount === -542), e7 = (await entries()).find(e => e.id === t7.res?.entryId);
  assert.equal(t7.status, 'booked'); assert.deepEqual([e7.amount, e7.file_name], [434, 'Invoice-9BF0758D-20452414.pdf'], '5,42 € aus der Abbuchung, 80 % wie zuletzt'); assert.match(e7.note, /Euro-Betrag vom Kontoumsatz am .* \(Beleg: 5,95 USD\)/);
  assert.equal((await entries()).length, nBefore + 1, 'Rechnung und Quittung ergeben eine Buchung'); assert.equal(drafts().find(x => x.file_name === 'Receipt-2061-3639-9740.pdf').status, 'discarded');
  assert.equal(aiSeen.filter(id => id === t7.id).length, 0, 'keine KI, keine Frage');

  // ---- H: 0 % geschäftlich → „privat, nicht gebucht“ abgelegt, auffindbar und zurückholbar ----
  const zero = await ingest('privat-null', 'Bestellung-4711.pdf', receipt({ vendor: 'Gartenladen Beispiel', invoice_number: 'GL-4711', gross_total: 34.9, description: 'Blumenerde', business_share: 0, confidence: 'hoch' }));
  assert.equal(drafts().find(x => x.id === zero).status, 'private', '0 %: nicht in der Einlesen-Liste');
  let rlist = await call("/api/local/receipt-ai");
  assert.ok(!rlist.drafts.some(x => x.id === zero)); assert.deepEqual(rlist.private.filter(x => x.id === zero).map(x => [x.draft.gross, /nicht gebucht/.test(x.reason)]), [[3490, true]], 'unter „Privat abgelegt“ zu finden');
  assert.ok((await services.route(req('/api/local/receipt-ai/' + zero + '/file'))).ok, 'Original bleibt erhalten');
  await call('/api/local/receipt-ai/' + zero + '/restore', {}); await services.matcher.run();
  assert.equal(drafts().find(x => x.id === zero).status, 'ready', 'zurückgeholt bleibt er stehen und wird nicht wieder abgelegt');
  await call('/api/local/receipt-ai/' + zero + '/private', {}); assert.equal(drafts().find(x => x.id === zero).status, 'private', 'von Hand ablegen');
  // Feste Regel geht vor der KI: klar privat, auch wenn die KI 100 % vorschlägt.
  const shop = await ingest('warenhaus', 'Warenhaus.pdf', receipt({ vendor: 'Beispielimbiss EU', invoice_number: 'WB-1', gross_total: 19.99, description: 'Bestellung', business_share: 100 }));
  assert.equal(drafts().find(x => x.id === shop).status, 'private');
  // Kein Beleg (nur eine Mitteilung) mit 0 %: abgelegt statt Frage „E-Mail ohne erkennbaren Beleg“.
  const notice = await ingest('mitteilung', 'Mitteilung.pdf', receipt({ is_receipt: false, vendor: 'Beispielversand', invoice_number: '', gross_total: 0, description: 'Versandmitteilung', business_share: 0 }));
  assert.equal(drafts().find(x => x.id === notice).status, 'private'); assert.ok(!openQuestions().some(n => /ohne erkennbaren Beleg/.test(n.title)));
  // KI sagt 0 %, bei diesem Anbieter wurde bisher geschäftlich gebucht: nicht ablegen, Mark entscheidet.
  const claude = await ingest('null-aber-bekannt', 'Anthropic-null.pdf', receipt({ invoice_number: '9BF0758D-55555555', gross_total: 9.99, description: 'Anthropic Kleinbetrag', business_share: 0 }));
  assert.equal(drafts().find(x => x.id === claude).status, 'ready'); assert.equal(openQuestions().filter(n => /Privat oder geschäftlich: Anthropic/.test(n.title)).length, 1);
  // Geschäftsabo mit festem Anteil nur beim festgelegten Betrag; Abbuchung kommt → einmal mit 20 % gebucht.
  const cloud = await ingest('wolke', 'Wolke.pdf', receipt({ vendor: 'Wolkenspeicher Ltd', invoice_number: 'WS-2026-12', gross_total: 2.99, description: 'Speicher-Abo', business_share: 50, confidence: 'mittel' }));
  assert.equal(JSON.parse(drafts().find(x => x.id === cloud).draft).share, 20, 'Regel: 20 %');
  const other = await ingest('wolke-gross', 'Wolke-gross.pdf', receipt({ vendor: 'Wolkenspeicher Ltd', invoice_number: 'WS-XL', gross_total: 9.99, description: 'Großes Paket', business_share: 50 }));
  assert.equal(JSON.parse(drafts().find(x => x.id === other).draft).share, 50, 'anderer Betrag: Regel greift nicht');
  out = await fetchBank([{ entry_reference: 'wolke1', transaction_amount: { amount: '2.99', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: day(1), creditor: { name: 'Wolkenspeicher Ltd' }, remittance_information: ['WS-2026-12 Speicher'] }]);
  const tw = txs().find(t => t.amount === -299);
  assert.equal(tw.status, 'booked'); assert.equal((await entries()).find(e => e.id === tw.res.entryId).amount, 60, '20 % von 2,99 €');
  // Kamera/Technik: nie automatisch, weder aus dem Beleg noch vom Konto, sondern eine Frage.
  assert.equal((await import('../server/bank/bank.ts')).obviousSuggestion({ amount: -45900, party: 'Fotokiste Frankfurt', text: 'Kartenzahlung' }).auto, false);
  const cam = await ingest('fotokiste', 'Fotokiste.pdf', receipt({ vendor: 'Fotokiste GmbH', invoice_number: 'FK-9', gross_total: 459, description: 'Objektiv', business_share: 100 }));
  out = await fetchBank([{ entry_reference: 'cam1', transaction_amount: { amount: '459.00', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: day(1), creditor: { name: 'Fotokiste GmbH' }, remittance_information: ['FK-9'] }]);
  await services.matcher.run();
  assert.equal(txs().find(t => t.amount === -45900).status, 'open', 'nicht von allein gebucht'); assert.equal(drafts().find(x => x.id === cam).status, 'ready');
  assert.ok(openQuestions().some(n => /geschäftlich\?/.test(n.title + n.text) && /Fotokiste/.test(n.title + n.text)), 'Rückfrage an Mark');

  // ---- I: Kaufhaus (Amazon): bleibt immer offen zur Prüfung, bei Arbeitsmaterial kommt eine Frage ----
  const amz = (ref, amount, date) => ({ entry_reference: ref, transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: date, creditor: { name: 'Warenhausbeispiel EU' }, remittance_information: [ref + ' Bestellung'] });
  const amzReceipt = (no, gross, description) => receipt({ vendor: 'Warenhausbeispiel EU', invoice_number: no, invoice_date: day(2), gross_total: gross, description, category: 'Material & Waren', business_share: 0 });
  // I1: Beleg zuerst, dann Abbuchung: offen, eine Frage, nichts gebucht.
  const a1 = await ingest('amz-griff', 'Amazon-1.pdf', amzReceipt('AMZ-1', 27.36, 'SmallRig Top Griff für Kamera')), nAmz = (await entries()).length;
  assert.deepEqual([drafts().find(x => x.id === a1).status, JSON.parse(drafts().find(x => x.id === a1).draft).share], ['ready', 100], 'Arbeitsmaterial: nicht als privat abgelegt');
  await fetchBank([amz('amz1', '27.36', day(1))]); await services.matcher.run();
  const tA = () => txs().find(t => t.amount === -2736);
  assert.deepEqual([tA().status, tA().s.ask, tA().s.auto], ['open', true, false]); assert.equal((await entries()).length, nAmz, 'nichts von allein gebucht');
  assert.equal(openQuestions().filter(n => n.tx_id === tA().id).length, 1, 'genau eine Frage');
  await call('/api/local/bank/sort-obvious', {}); assert.equal(tA().status, 'open', 'Aufräumen sortiert ihn nicht aus');
  // Antwort „privat“: Beleg gleich mit abgelegt, keine neue Frage.
  await call('/api/local/bank/book', { items: [{ id: tA().id, decision: { kind: 'private', reason: 'privat' } }] }); await services.matcher.run();
  assert.equal(tA().status, 'ignored'); assert.equal(drafts().find(x => x.id === a1).status, 'private');
  // I2: Abbuchung zuerst: bleibt offen. Der Beleg nennt später die Ware, dann eine Frage.
  await fetchBank([amz('amz2', '101.99', day(1))]); const tB = () => txs().find(t => t.amount === -10199);
  assert.deepEqual([tB().status, tB().s.kind, tB().s.ask], ['open', 'private', true], 'ohne Beleg offen zur Prüfung'); assert.ok(!openQuestions().some(n => n.tx_id === tB().id));
  await ingest('amz-tisch', 'Amazon-2.pdf', amzReceipt('AMZ-2', 101.99, 'Höhenverstellbarer Schreibtisch')); await services.matcher.run();
  assert.deepEqual([tB().status, tB().s.kind, tB().s.description], ['open', 'expense', 'Höhenverstellbarer Schreibtisch']); assert.equal(openQuestions().filter(n => n.tx_id === tB().id).length, 1);
  // Mit 20 % gebucht: Der Beleg hängt danach an der Buchung.
  await call('/api/local/bank/book', { items: [{ id: tB().id, decision: { kind: 'expense', description: 'Schreibtisch', category: 'Büro & Telefon', share: 20 } }] }); await services.matcher.run();
  assert.deepEqual((await entries()).filter(e => e.description === 'Schreibtisch').map(e => [e.amount, e.file_name]), [[2040, 'Amazon-2.pdf']]);
  // I3: Alltagskauf: Beleg und Umsatz bleiben offen, ohne eigene Frage. Nach „privat“ ist auch der Beleg abgelegt.
  const a3 = await ingest('amz-alltag', 'Amazon-3.pdf', amzReceipt('AMZ-3', 12.49, 'Kaffeefilter')); assert.equal(drafts().find(x => x.id === a3).status, 'ready', 'nicht mehr still abgelegt');
  await fetchBank([amz('amz3', '12.49', day(0))]); await services.matcher.run(); const tC = () => txs().find(t => t.amount === -1249);
  assert.equal(tC().status, 'open'); assert.match(tC().s.reason, /Kaffeefilter/); assert.ok(!openQuestions().some(n => n.tx_id === tC().id));
  await call('/api/local/bank/book', { items: [{ id: tC().id, decision: { kind: 'private', reason: 'privat' } }] }); await services.matcher.run(); assert.equal(drafts().find(x => x.id === a3).status, 'private');
  // I4: früher still aussortiert (vor dieser Regel) und der Beleg zeigt Arbeitsmaterial: wieder öffnen, einmal fragen.
  await fetchBank([amz('amz4', '33.33', day(1))]); const tD = () => txs().find(t => t.amount === -3333);
  db.prepare("UPDATE bank_transactions SET status='ignored',suggestion=?,decision=? WHERE id=?").run('{"kind":"private","source":"regel","auto":true}', '{"kind":"private"}', tD().id);
  await ingest('amz-stativ', 'Amazon-4.pdf', amzReceipt('AMZ-4', 33.33, 'Stativ')); await services.matcher.run();
  assert.equal(tD().status, 'open'); assert.equal(openQuestions().filter(n => n.tx_id === tD().id).length, 1);

  // ---- J: aus PayPal-Guthaben bezahlt: gleich eine Frage, kein dreiwöchiges Warten ----
  const bal = await ingest('guthaben', 'Guthaben.pdf', receipt({ vendor: 'Novo Beispiel', invoice_number: 'NB-77', gross_total: 22.88, description: 'Stromadapter', paid_from_balance: true }));
  await services.matcher.run();
  assert.equal(openQuestions().filter(n => /Mit Guthaben bezahlt: Novo Beispiel/.test(n.title)).length, 1);
  assert.equal((await call('/api/local/receipt-ai')).drafts.find(x => x.id === bal).waiting, false, 'von Hand buchbar');

  // ---- Fragen an Klarbuch: voller Betrag, Anteil und Stand der Abbuchung stehen in den Daten ----
  const lines = async (name, text) => (await services.ask.call(name, { text })).zeilen.join('\n');
  assert.match(await lines('buchungen', 'Claude Abo PayPal'), /Anthropic Claude Abo \(PayPal-Lastschrift\) \| 70,05 € \| 80 % von 87,56 €(\n|$)/);
  assert.match(await lines('bankumsaetze', 'Anthropic'), /Claude \(Anthropic\) über PayPal \|.* -87,56 € \|.*\| gebucht \| Buchung .*Anthropic Claude Abo \(PayPal-Lastschrift\) 70,05 €/);
  assert.match(await lines('bankumsaetze', 'Hostinger'), /-14,27 € \|.*\| aussortiert \(schon gebucht\) \|/);
  console.log('Abgleich Beleg, Abbuchung, Buchung: alle Prüfungen bestanden');
} finally { try { await services.stop?.(); } catch {} fs.rmSync(temp, { recursive: true, force: true }); }
