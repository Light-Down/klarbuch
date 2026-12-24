// Beleg scannen: Foto plus Kommentar. Der Kommentar entscheidet über den Anteil, der Rest läuft wie bei Mail-Belegen
// (Konto zuerst), nur Barzahlungen werden gleich gebucht. Ohne Netz, mit nachgebauter KI-Antwort.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { addDays } from '../server/bank/shared.ts';
import { anthropicExtractor, applyRules, draftFrom, EXTRACTION_SCHEMA, normalizeExtraction, SCAN_SCHEMA } from '../server/receipts/receipt-ai.ts';
import { berlinDate } from '../server/store/storage.ts';
import { entryForm, formData, klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const today = berlinDate(), base = '/api/local/receipt-ai', calls = [];
let answer, n = 0;
const extractorFactory = () => async input => {
  calls.push(input);
  if (answer instanceof Error) throw answer;
  return { result: answer, model: 'claude-haiku-5-5', usage: {} };
};
const { api, services, db, close } = klarbuch({
  name: 'scan', financeOptions: { apiKey: async () => null }, receiptAiOptions: { vault: memoryVault({ anthropic: 'sk-ant-test' }), extractorFactory },
});
services.structure(today.slice(0, 4));

const daysAgo = days => addDays(today, -days), pause = ms => new Promise(next => setTimeout(next, ms));
const entries = async () => (await api('/api/entries')).filter(entry => !entry.archived);
const amountOf = async id => (await entries()).find(entry => entry.id === db.prepare('SELECT entry_id FROM receipt_drafts WHERE id=?').get(id).entry_id).amount;
/** Kassenbon, wie ihn die KI liest. Jeder kostet etwas anderes. */
const bon = values => ({
  is_receipt: true, direction: 'expense', document_type: 'Kassenbon', vendor: 'Kabelhaus', invoice_number: 'B-10000' + ++n, invoice_date: daysAgo(2), currency: 'EUR',
  gross_total: 40 + n, net_total: 0, vat_total: 0, vat_rate: 19, description: 'Thunderbolt-Kabel', category: 'Material & Waren', business_share: 100, share_reason: '',
  confidence: 'hoch', paid_from_balance: false, hints: '', share_from_comment: false, paid_cash: false, ...values,
});
async function scan(result, comment = '') {
  answer = result;
  const photo = new File([Buffer.from([255, 216, 255, 224]), crypto.getRandomValues(new Uint8Array(8))], 'Scan.jpg', { type: 'image/jpeg' });
  const { id } = await api(base + '/upload', formData({ scan: 1, comment }, photo));
  await services.receiptAi.settled();
  return api(`${base}/${id}/scan`);
}
/** Abbuchung über den Betrag eines Bons. */
const debit = (id, euro, { status = 'open', decision = null, suggestion = null } = {}) => db
  .prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,decision,suggestion,created,updated) VALUES (?,'acc',?,?,'EUR','KABELHAUS FFM','','KABELHAUS FFM Kartenzahlung',?,?,?,?,?)")
  .run(id, daysAgo(1), -Math.round(euro * 100), status, decision, suggestion, today, today);
const debitStatus = id => db.prepare('SELECT status FROM bank_transactions WHERE id=?').get(id).status;
/** Buchung über denselben Betrag, noch ohne Beleg und etwas älter als der Scan. */
async function booked(description, receipt) {
  const { id } = await api('/api/entries', entryForm({ description, amount: receipt.gross_total.toFixed(2), date: daysAgo(1), category: 'Material & Waren' }));
  await pause(5);
  return id;
}
const questions = () => db.prepare("SELECT title FROM ai_notes WHERE status='open'").all();

try {
  assert.deepEqual([...SCAN_SCHEMA.required].sort(), Object.keys(SCAN_SCHEMA.properties).sort());
  assert.ok(!EXTRACTION_SCHEMA.required.includes('paid_cash'), 'Mail-Belege behalten ihr Antwortformat');
  // Der Kommentar schlägt feste Regeln und Rückfragen; ohne Kommentar gelten sie.
  const ruleKind = fromComment => { const x = normalizeExtraction(bon({ vendor: 'Technikhaus', share_from_comment: fromComment })); return applyRules(draftFrom(x, 'x'), x).rule?.kind; };
  assert.equal(ruleKind(true), undefined);
  if (process.env.KLARBUCH_OWNER_CONFIG) assert.equal(ruleKind(false), 'ask');

  // Was wirklich an die KI geht: Kommentar in der Anfrage, eigenes Antwortformat nur beim Scan.
  const sent = [], server = createServer(async (request, response) => {
    sent.push(JSON.parse(Buffer.concat(await request.toArray())));
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const read = anthropicExtractor({ apiKey: 'x', model: 'claude-haiku-5-5', baseURL: 'http://127.0.0.1:' + server.address().port });
  const image = { bytes: Buffer.from([255, 216]), contentType: 'image/jpeg', fileName: 'a.jpg', today };
  await read({ ...image, scan: { comment: 'fürs Studio' } });
  await read(image);
  server.close();
  assert.match(sent[0].messages[0].content[1].text, /Kommentar der Person: fürs Studio/);
  assert.deepEqual(sent.map(({ system, output_config }) => [system.length, output_config.format.schema.required.includes('paid_cash')]), [[2, true], [1, false]]);
  assert.deepEqual(sent[0].system[0], sent[1].system[0], 'gemeinsamer Vorspann bleibt gleich');

  // 1. Noch keine Abbuchung: vorgemerkt. Kommt sie, wird einmal gebucht, mit dem Anteil aus dem Kommentar.
  let r = await scan(bon({ business_share: 50, share_from_comment: true }), 'halb geschäftlich');
  assert.equal(r.state, 'waiting');
  assert.deepEqual(await entries(), []);
  assert.equal(calls.at(-1).scan.comment, 'halb geschäftlich');
  const [waiting] = (await api(base)).drafts;
  assert.deepEqual([waiting.waiting, waiting.origin.comment], [true, 'halb geschäftlich']);
  debit('t1', r.draft.gross / 100);
  await services.matcher.run();
  const [half, ...others] = await entries();
  assert.deepEqual([half.amount, others], [Math.round(r.draft.gross / 2), []]);
  assert.ok(half.file_name);
  assert.match(half.note, /Kommentar: halb geschäftlich/);
  assert.equal(debitStatus('t1'), 'booked');
  assert.equal((await api(`${base}/${r.id}/scan`)).state, 'booked');

  // 2. Abbuchung ist schon da: sofort gebucht. Der Kommentar gilt vor dem Anteil der letzten Buchung.
  let receipt = bon({ share_from_comment: true });
  debit('t2', receipt.gross_total);
  r = await scan(receipt, 'komplett geschäftlich');
  assert.equal(r.state, 'booked');
  assert.equal(await amountOf(r.id), r.draft.gross);

  // 3. Als privat aussortierte Abbuchung: der Kommentar „geschäftlich“ holt sie zurück. Ohne Kommentar bleibt sie liegen.
  for (const [id, comment, state, status] of [['t3', '', 'waiting', 'ignored'], ['t4', 'fürs Geschäft', 'booked', 'booked']]) {
    receipt = bon({ share_from_comment: !!comment });
    debit(id, receipt.gross_total, { status: 'ignored', decision: '{"kind":"private"}', suggestion: '{"source":"regel"}' });
    assert.equal((await scan(receipt, comment)).state, state);
    assert.equal(debitStatus(id), status);
  }

  // 4. Schon gebucht ohne Beleg: nur anhängen. Sagt der Kommentar etwas anderes als gebucht ist, einmal fragen.
  receipt = bon();
  const cable = await booked('Kabelhaus Kabel', receipt), before = (await entries()).length;
  r = await scan(receipt);
  assert.deepEqual([r.state, r.entry.description], ['attached', 'Kabelhaus Kabel']);
  assert.equal((await entries()).length, before);
  assert.ok((await entries()).find(entry => entry.id === cable).file_name);
  assert.deepEqual(questions(), []);
  receipt = bon({ business_share: 0, share_from_comment: true });
  await booked('Kabelhaus Tasche', receipt);
  assert.equal((await scan(receipt, 'war privat')).state, 'attached');
  assert.match(questions().at(-1).title, /Anteil anders als gebucht/);

  // 5. Bar bezahlt: gleich gebucht, derselbe Bon ein zweites Mal nicht.
  const count = (await entries()).length, parking = bon({ vendor: 'Parkhaus Mitte', description: 'Parken beim Shooting', category: 'Fahrtkosten', paid_cash: true });
  assert.equal((await scan(parking, 'bar')).state, 'booked');
  assert.match((await entries()).find(entry => entry.description === 'Parken beim Shooting').note, /Bar bezahlt/);
  assert.equal((await entries()).length, count + 1);
  assert.notEqual((await scan(parking, 'bar')).state, 'booked');
  assert.equal((await entries()).length, count + 1, 'nichts doppelt');
  // Unsicher gelesen, alt oder mit gleichem Betrag am selben Tag: nicht von allein buchen.
  for (const values of [{ confidence: 'mittel' }, { invoice_date: daysAgo(90) }, { gross_total: parking.gross_total, vendor: 'Anderer Laden', invoice_number: '' }])
    assert.equal((await scan(bon({ vendor: 'Barladen', paid_cash: true, ...values }), 'bar')).state, 'check', JSON.stringify(values));
  assert.equal((await entries()).length, count + 1);

  // 6. Privat laut Kommentar: abgelegt, nicht gebucht. Hält nur die KI es für privat, fragt sie nach.
  assert.equal((await scan(bon({ business_share: 0, share_from_comment: true }), 'privat')).state, 'private');
  r = await scan(bon({ business_share: 0 }));
  assert.equal(r.state, 'check');
  assert.match(r.text, /privat/);
  assert.equal((await scan(bon({ business_share: 0, share_from_comment: true }))).state, 'check', 'ohne Kommentar zählt auch kein behaupteter');

  // 7. Unlesbar, kein Beleg, Fehler: steht unter „Bitte ansehen“, nicht unter den wartenden.
  r = await scan(bon({ gross_total: 0 }));
  assert.equal(r.state, 'check');
  assert.match(r.text, /Betrag in Euro konnte nicht/);
  assert.equal((await api(base)).drafts.find(draft => draft.id === r.id).waiting, false);
  assert.match((await scan(bon({ is_receipt: false }))).text, /nicht wie ein Beleg/);
  assert.equal((await scan(Object.assign(new Error('kaputt'), { status: 502 }))).state, 'error');
  assert.equal((await scan(bon({ currency: 'USD' }))).state, 'waiting', 'Fremdwährung wartet auf den Euro-Betrag vom Konto');

  // Normaler Upload bleibt, wie er war: Entwurf, nichts passiert von allein.
  answer = bon({ paid_cash: true, share_from_comment: true });
  const upload = await api(base + '/upload', formData({}, new File(['%PDF-1.4\n%%EOF'], 'a.pdf', { type: 'application/pdf' })));
  await services.receiptAi.settled();
  await services.matcher.run();
  const { status, waiting: waits } = (await api(base)).drafts.find(draft => draft.id === upload.id);
  assert.deepEqual([status, waits, calls.at(-1).scan], ['ready', false, undefined]);
  await assert.rejects(api(`${base}/${upload.id}/scan`), /nicht gefunden/);
  console.log('PASS: Scan mit Kommentar, Konto zuerst, Anteil, privat, bar, anhängen, Rückfragen, normaler Upload');
} finally {
  await services.receiptAi.settled();
  close();
}
