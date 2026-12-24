// Beleg scannen: Foto plus Kommentar. Der Kommentar entscheidet über den Anteil, der Rest läuft wie bei Mail-Belegen
// (Konto zuerst), nur Barzahlungen werden gleich gebucht. Ohne Netz, mit nachgebauter KI-Antwort.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import worker from '../server/app/worker.ts'; import { createStore, berlinDate } from '../server/store/storage.ts'; import { createServices } from '../server/app/services.ts';
import { SCAN_SCHEMA, EXTRACTION_SCHEMA, normalizeExtraction, applyRules, draftFrom, anthropicExtractor } from '../server/receipts/receipt-ai.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-scan-')), origin = 'http://127.0.0.1:8789', today = berlinDate();
const store = createStore(root, path.join(temp, 'data')), env = { DB: store.DB, BUCKET: store.BUCKET }, db = store.sqlite;
const day = n => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const vault = { async get() { return 'sk-ant-test'; }, async set() {} };
const calls = []; let answer;
const extractorFactory = () => async input => { calls.push(input); if (answer instanceof Error) throw answer; return { result: answer, model: 'claude-haiku-5-5', usage: {} }; };
const services = createServices({ root, store, worker, origin, environment: { id: 'test', testing: true }, archiveRoot: path.join(temp, 'archive'), driveRoot: null, paymentLinkOptions: { cliEnabled: false }, financeOptions: { apiKey: async () => null }, receiptAiOptions: { vault, extractorFactory } });
services.structure(today.slice(0, 4));
const call = async (url, body) => { const r = await services.route(new Request(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, ...(body instanceof FormData || body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })); const v = await r.json(); if (r.status !== 200) throw Error(v.error || r.status); return v; };
const entries = async () => (await (await worker.fetch(new Request(origin + '/api/entries'), env)).json()).filter(e => !e.archived);
const entry = async o => { const f = new FormData(); for (const [k, v] of Object.entries({ date: day(1), type: 'expense', category: 'Material & Waren', classification: 'operating', note: '', ...o })) f.set(k, v); const r = await worker.fetch(new Request(origin + '/api/entries', { method: 'POST', headers: { Origin: origin }, body: f }), env), v = await r.json(); assert.equal(r.status, 200, v.error); return v.id; };
let n = 0;
const bon = (o = {}) => ({ is_receipt: true, direction: 'expense', document_type: 'Kassenbon', vendor: 'Kabelhaus', invoice_number: 'B-10000' + ++n, invoice_date: day(2), currency: 'EUR', gross_total: 40 + n, net_total: 0, vat_total: 0, vat_rate: 19, description: 'Thunderbolt-Kabel', category: 'Material & Waren', business_share: 100, share_reason: '', confidence: 'hoch', paid_from_balance: false, hints: '', share_from_comment: false, paid_cash: false, ...o });
const scan = async (result, comment = '') => {
  answer = result; const f = new FormData(); f.set('file', new File([Buffer.from([255, 216, 255, 224, n, Math.random() * 255, Math.random() * 255, Math.random() * 255])], 'Scan.jpg', { type: 'image/jpeg' })); f.set('scan', '1'); f.set('comment', comment);
  const { id } = await call('/api/local/receipt-ai/upload', f);
  for (let i = 0; i < 300; i++) { const r = await call('/api/local/receipt-ai/' + id + '/scan'); if (r.state !== 'working') return r; await new Promise(r => setTimeout(r, 10)); }
  throw Error('Scan hängt');
};
const tx = (id, amount, party, o = {}) => db.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,decision,suggestion,created,updated) VALUES (?,'acc',?,?,'EUR',?,'',?,?,?,?,?,?)").run(id, o.date || day(1), amount, party, party + ' Kartenzahlung', o.status || 'open', o.decision ? JSON.stringify(o.decision) : null, o.suggestion ? JSON.stringify(o.suggestion) : null, today, today);
const txRow = id => db.prepare('SELECT * FROM bank_transactions WHERE id=?').get(id);
const questions = () => db.prepare("SELECT title,text FROM ai_notes WHERE status='open'").all();

try {
  assert.deepEqual([...SCAN_SCHEMA.required].sort(), Object.keys(SCAN_SCHEMA.properties).sort());
  assert.ok(!EXTRACTION_SCHEMA.required.includes('paid_cash'), 'Mail-Belege behalten ihr Antwortformat');
  // Der Kommentar schlägt feste Regeln und Rückfragen; ohne Kommentar gelten sie.
  const shop = c => { const x = normalizeExtraction(bon({ vendor: 'Technikhaus', share_from_comment: c })); return applyRules(draftFrom(x, 'x'), x).rule?.kind || null; };
  assert.equal(shop(true), null); if (process.env.KLARBUCH_OWNER_CONFIG) assert.equal(shop(false), 'ask');

  // Was wirklich an die KI geht: Kommentar in der Anfrage, eigenes Antwortformat nur beim Scan.
  const sent = []; const { createServer } = await import('node:http');
  const api = createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { sent.push(JSON.parse(b)); s.setHeader('Content-Type', 'application/json'); s.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }); });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const read = anthropicExtractor({ apiKey: 'x', model: 'claude-haiku-5-5', baseURL: 'http://127.0.0.1:' + api.address().port }), img = { bytes: Buffer.from([255, 216]), contentType: 'image/jpeg', fileName: 'a.jpg', today };
  await read({ ...img, scan: { comment: 'fürs Studio' } }); await read(img); api.close();
  assert.match(sent[0].messages[0].content[1].text, /Kommentar der Person: fürs Studio/); assert.equal(sent[0].system.length, 2); assert.ok(sent[0].output_config.format.schema.required.includes('paid_cash'));
  assert.equal(sent[1].system.length, 1); assert.ok(!sent[1].output_config.format.schema.required.includes('paid_cash')); assert.deepEqual(sent[0].system[0], sent[1].system[0], 'gemeinsamer Vorspann bleibt gleich');

  // 1. Noch keine Abbuchung: vorgemerkt. Kommt sie, wird einmal gebucht, mit dem Anteil aus dem Kommentar.
  let r = await scan(bon({ business_share: 50, share_from_comment: true }), 'halb geschäftlich');
  assert.equal(r.state, 'waiting'); assert.equal((await entries()).length, 0); assert.equal(calls.at(-1).scan.comment, 'halb geschäftlich');
  const list = await call('/api/local/receipt-ai'); assert.equal(list.drafts[0].waiting, true); assert.equal(list.drafts[0].origin.comment, 'halb geschäftlich');
  tx('t1', -r.draft.gross, 'KABELHAUS FFM'); await services.matcher.run();
  let all = await entries(); assert.equal(all.length, 1); assert.equal(all[0].amount, Math.round(r.draft.gross / 2)); assert.ok(all[0].file_name); assert.match(all[0].note, /Kommentar: halb geschäftlich/); assert.equal(txRow('t1').status, 'booked');
  assert.equal((await call('/api/local/receipt-ai/' + r.id + '/scan')).state, 'booked');

  // 2. Abbuchung ist schon da: sofort gebucht. Der Kommentar gilt vor dem Anteil der letzten Buchung.
  const b2 = bon({ share_from_comment: true }); tx('t2', -Math.round(b2.gross_total * 100), 'KABELHAUS FFM');
  r = await scan(b2, 'komplett geschäftlich'); assert.equal(r.state, 'booked'); assert.equal((await entries()).find(e => e.id === db.prepare('SELECT entry_id FROM receipt_drafts WHERE id=?').get(r.id).entry_id).amount, r.draft.gross);

  // 3. Als privat aussortierte Abbuchung: der Kommentar „geschäftlich“ holt sie zurück. Ohne Kommentar bleibt sie liegen.
  const priv = { status: 'ignored', decision: { kind: 'private' }, suggestion: { source: 'regel' } };
  const b3 = bon(); tx('t3', -Math.round(b3.gross_total * 100), 'KABELHAUS FFM', priv); assert.equal((await scan(b3)).state, 'waiting'); assert.equal(txRow('t3').status, 'ignored');
  const b4 = bon({ share_from_comment: true }); tx('t4', -Math.round(b4.gross_total * 100), 'KABELHAUS FFM', priv); assert.equal((await scan(b4, 'fürs Geschäft')).state, 'booked'); assert.equal(txRow('t4').status, 'booked');

  // 4. Schon gebucht ohne Beleg: nur anhängen. Sagt der Kommentar etwas anderes als gebucht ist, einmal fragen.
  const b5 = bon(), e5 = await entry({ description: 'Kabelhaus Kabel', amount: b5.gross_total.toFixed(2) }), before = (await entries()).length; await new Promise(r => setTimeout(r, 5));
  r = await scan(b5); assert.equal(r.state, 'attached'); assert.equal(r.entry.description, 'Kabelhaus Kabel'); assert.equal((await entries()).length, before); assert.ok((await entries()).find(e => e.id === e5).file_name); assert.equal(questions().length, 0);
  const b6 = bon({ business_share: 0, share_from_comment: true }); await entry({ description: 'Kabelhaus Tasche', amount: b6.gross_total.toFixed(2) }); await new Promise(r => setTimeout(r, 5));
  assert.equal((await scan(b6, 'war privat')).state, 'attached'); assert.match(questions().at(-1).title, /Anteil anders als gebucht/);

  // 5. Bar bezahlt: gleich gebucht, derselbe Bon ein zweites Mal nicht.
  const count = (await entries()).length, b7 = bon({ vendor: 'Parkhaus Mitte', description: 'Parken beim Shooting', category: 'Fahrtkosten', paid_cash: true });
  r = await scan(b7, 'bar'); assert.equal(r.state, 'booked'); assert.equal((await entries()).length, count + 1); assert.match((await entries()).find(e => e.description === 'Parken beim Shooting').note, /Bar bezahlt/);
  r = await scan(b7, 'bar'); assert.notEqual(r.state, 'booked'); assert.equal((await entries()).length, count + 1, 'nichts doppelt');
  // Unsicher gelesen, alt oder mit gleichem Betrag am selben Tag: nicht von allein buchen.
  for (const o of [{ confidence: 'mittel' }, { invoice_date: day(90) }, { gross_total: b7.gross_total, vendor: 'Anderer Laden', invoice_number: '' }]) assert.equal((await scan(bon({ vendor: 'Barladen', paid_cash: true, ...o }), 'bar')).state, 'check', JSON.stringify(o));
  assert.equal((await entries()).length, count + 1);

  // 6. Privat laut Kommentar: abgelegt, nicht gebucht. Hält nur die KI es für privat, fragt sie nach.
  assert.equal((await scan(bon({ business_share: 0, share_from_comment: true }), 'privat')).state, 'private');
  r = await scan(bon({ business_share: 0 })); assert.equal(r.state, 'check'); assert.match(r.text, /privat/);
  // Eine KI, die ohne Kommentar einen Kommentar behauptet, wird ignoriert.
  assert.equal((await scan(bon({ business_share: 0, share_from_comment: true }))).state, 'check');

  // 7. Unlesbar, kein Beleg, Fehler: steht unter „Bitte ansehen“, nicht unter den wartenden.
  r = await scan(bon({ gross_total: 0 })); assert.equal(r.state, 'check'); assert.match(r.text, /Betrag in Euro konnte nicht/); assert.equal((await call('/api/local/receipt-ai')).drafts.find(d => d.id === r.id).waiting, false);
  assert.match((await scan(bon({ is_receipt: false }))).text, /nicht wie ein Beleg/);
  assert.equal((await scan(Object.assign(new Error('kaputt'), { status: 502 }))).state, 'error');
  assert.equal((await scan(bon({ currency: 'USD' }))).state, 'waiting', 'Fremdwährung wartet auf den Euro-Betrag vom Konto');

  // Normaler Upload bleibt, wie er war: Entwurf, nichts passiert von allein.
  answer = bon({ paid_cash: true, share_from_comment: true }); const f = new FormData(); f.set('file', new File([Buffer.from('%PDF-1.4\n%%EOF')], 'a.pdf', { type: 'application/pdf' })); const up = await call('/api/local/receipt-ai/upload', f); await services.receiptAi.settled(); await services.matcher.run();
  const d = (await call('/api/local/receipt-ai')).drafts.find(x => x.id === up.id); assert.equal(d.status, 'ready'); assert.equal(d.waiting, false); assert.equal(calls.at(-1).scan, undefined);
  await assert.rejects(() => call('/api/local/receipt-ai/' + up.id + '/scan'), /nicht gefunden/);
  console.log('PASS: Scan mit Kommentar, Konto zuerst, Anteil aus dem Kommentar, privat, bar, anhängen, Rückfragen, normaler Upload unverändert');
} finally { await new Promise(r => setTimeout(r, 20)); services.stop(); store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
