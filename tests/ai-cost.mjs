// KI-Kosten: Verbrauchszähler, fester Vorspann mit Cache-Marke, Sammelaufträge (Batch) und die abschaltbare Vorstufe.
import assert from 'node:assert/strict';
import { createAiUsage, costOf } from '../server/ai/usage.ts';
import { createAiBatch } from '../server/ai/batch.ts';
import { createStage } from '../server/ai/stage.ts';
import { jsonParams, createAssist } from '../server/ai/assist.ts';
import { createFinance } from '../server/finance/finance.ts';
import { knowledge } from '../server/ai/knowledge.ts';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

let day = '2026-12-11';
const apiKey = async () => 'k', { store, db, settings, close } = klarbuch({ name: 'ai-cost' });

// ---- Kosten und Zähler ----
const cost = (tokens, batch) => costOf('claude-haiku-5-5', { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, ...tokens }, batch).toFixed(4);
assert.equal(cost({ input: 1e6 }), '0.1000');
assert.equal(cost({ cacheWrite: 1e6, cacheRead: 1e6 }), '0.1350'); // 1,25 × 0,10 + 0,01
assert.equal(cost({ input: 1e6, output: 1e6 }, true), '0.3000'); // Batch: Hälfte
const usage = createAiUsage({ store, today: () => day }), count = (feature, tokens, options) => usage.record(feature, 'claude-haiku-5-5', tokens, options);
count('mail-filter', { input_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, output_tokens: 20 });
count('mail-filter', { input_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000, output_tokens: 20 });
count('finanzen-abo', { input_tokens: 300, output_tokens: 30 }, { batch: true });
count('gibtsnicht', null); // ohne usage: nichts zählen, nicht abstürzen
const { today, month, features } = usage.summary();
assert.deepEqual([today.calls, today.cacheRead, today.batchCalls], [3, 1000, 1]);
assert.ok(today.cacheShare > 0.3 && today.cacheShare < 0.4);
assert.ok(month.saved > 0, 'Ersparnis durch Cache und Batch wird gezeigt');
assert.deepEqual(features.map(f => f.key).sort(), ['finanzen-abo', 'mail-filter']);
day = '2026-12-12';
assert.deepEqual([usage.summary().today.calls, usage.summary().month.calls], [0, 3]);

// ---- Vorspann: gleich bleibend, mit Cache-Marke, ohne Datum ----
const params = (system, more) => jsonParams({ system, payload: { n: 1 }, schema: { type: 'object' }, ...more });
const first = params('Aufgabe A'), [intro, task] = first.system;
assert.equal(intro.text, params('Aufgabe B').system[0].text, 'Vorspann ist für alle Funktionen gleich');
assert.deepEqual(intro.cache_control, { type: 'ephemeral' });
assert.equal(task.cache_control, undefined, 'Aufgabe steht hinter der Cache-Marke');
assert.ok(!/\d{4}-\d{2}-\d{2}/.test(knowledge()), 'kein Datum im Vorspann');
assert.deepEqual(params('x', { ttl: '1h' }).system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
assert.deepEqual([first.model, first.output_config.effort], ['claude-haiku-5-5', 'low']);

// ---- Sammelaufträge ----
const sent = [], metered = [], handled = [], minutes = 60000;
let ended = false, now = Date.parse('2026-12-11T10:00:00Z'), reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }] };
const tokens = { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 10 };
const clientFactory = () => ({
  create: async requests => ({ id: 'b' + sent.push(requests) }),
  retrieve: async () => ({ processing_status: ended ? 'ended' : 'in_progress' }),
  results: async () => sent.at(-1).map(({ custom_id }) => ({ custom_id, result: { type: 'succeeded', message: { model: 'claude-haiku-5-5', usage: tokens, ...reply } } })),
});
const batch = createAiBatch({ store, apiKey, clientFactory, meter: (...a) => metered.push(a), now: () => now });
const enqueue = (key, more) => batch.enqueue('test', key, { feature: 'finanzen-abo', params: params('x'), ...more });
batch.on('test', (out, meta) => { handled.push({ out, meta }); });
assert.equal(enqueue('mail-1', { meta: { n: 1 } }), true);
assert.equal(enqueue('mail-1'), false, 'dieselbe Mail nur einmal');
assert.deepEqual(await batch.tick(), { sent: 0, done: 0 }, 'wartet noch, bis mehr zusammenkommt');
now += 11 * minutes;
assert.deepEqual(await batch.tick(), { sent: 1, done: 0 });
assert.match(sent[0][0].custom_id, /^[a-zA-Z0-9_-]{1,64}$/);
assert.deepEqual(await batch.tick(), { sent: 0, done: 0 }, 'Batch läuft noch');
ended = true;
assert.deepEqual(await batch.tick(), { sent: 0, done: 1 });
assert.deepEqual(handled, [{ out: { ok: 1 }, meta: { n: 1 } }]);
assert.deepEqual([metered[0][0], metered[0][3].batch], ['finanzen-abo', true]);
assert.deepEqual(db.prepare('SELECT status FROM ai_batch_jobs').all().map(job => job.status), ['done']);
// Abgeschnittene Antwort: noch einmal im nächsten Sammelauftrag, mit mehr Platz
const complete = reply;
reply = { stop_reason: 'max_tokens', content: [] };
enqueue('knapp', { params: { max_tokens: 2500 } });
now += 11 * minutes;
await batch.tick(); await batch.tick();
reply = complete;
await batch.tick();
assert.deepEqual(sent.slice(1).map(([job]) => job.params.max_tokens), [2500, 10000]);
assert.deepEqual(handled.slice(1), [{ out: { ok: 1 }, meta: {} }]);

// ---- Finanzen: Abo-Hinweise aus Mails gehen als Sammelauftrag, das Ergebnis wird später angewendet ----
const finance = createFinance({
  store, apiKey, batch, today: () => '2026-12-11', clientFactory: () => async () => { throw Error('kein Direktaufruf erwartet'); },
});
const mail = (from, subject, text) => ({ from, subject, parts: [{ type: 'text/plain', data: new TextEncoder().encode(text) }] });
const cancelled = mail('service@streamio.example', 'Dein Abo bei Streamio wurde gekündigt',
  'Hiermit bestätigen wir die Kündigung deines Abonnements zum 31.12.2026. Monatlicher Beitrag 9,99 EUR.');
const observed = { ...cancelled, date: 'Thu, 10 Dec 2026 10:00:00 +0100', messageId: '<abc@streamio>' };
assert.deepEqual(await finance.mailSignal(observed), { queued: true });
assert.equal(db.prepare("SELECT COUNT(*) n FROM ai_batch_jobs WHERE status='queued'").get().n, 1);

// ---- Vorstufe ----
const posted = [], setMode = mode => settings.set('ai/vorstufe', { threshold: 85, ...(stage.config().stats.calls && stage.config()), mode });
let receipt = 0.07, haiku = 0;
const jev = async (url, { body }) => {
  posted.push({ url, body: JSON.parse(body) });
  return { ok: true, json: async () => ({ answers: { is_receipt: { type: 'noul', noul: receipt } }, usage: { cost: 0.0000126 } }) };
};
const stageWith = fetchImpl => createStage({ store, vault: memoryVault({ 'api-key': 'k' }), fetchImpl, today: () => '2026-12-11' });
const stage = stageWith(jev), stats = () => stage.config().stats;
assert.equal(await stage.ask({ betreff: 'x' }), null, 'Standard: aus, nichts wird geschickt');
assert.equal(posted.length, 0);
setMode('an');
const guess = await stage.ask({ betreff: 'x' });
assert.deepEqual([guess.sure, guess.is_receipt], [true, false]);
const [{ url, body }] = posted;
assert.equal(url, 'https://openrouter.ai/api/alpha/decisions');
assert.deepEqual([body.model, body.questions.is_receipt.type, body.provider.zdr, body.state.betreff], ['typesafe/jev-1.14', 'noul', true, 'x']);
assert.ok(stats().usd > 0, 'Kosten der Vorstufe werden gezählt');
receipt = 0.61;
assert.equal((await stage.ask({ betreff: 'y' })).sure, false, 'unter der Schwelle: Haiku fragt nach');

// Mail-Vorfilter mit Vorstufe: sicher -> kein Haiku-Aufruf
const answers = () => async () => { haiku++; return { data: { is_receipt: true, reason: '' } }; };
const filter = () => createAssist({ store, apiKey, clientFactory: answers, prefilterStage: stage, today: () => '2026-12-11' });
let assist = filter();
const prefilter = (message, share) => { receipt = share; return assist.mailPrefilter(message); };
const offers = mail('news@shop.example', 'Angebote', 'Nur heute 20 % Rabatt');
assert.equal((await prefilter(offers, 0.03)).receipt, false);
assert.equal(haiku, 0);
assert.equal((await prefilter(offers, 0.45)).receipt, true);
assert.equal(haiku, 1, 'unsicher: Haiku entscheidet');
assert.deepEqual([stats().compared, stats().agreed], [1, 0]);
// Bekannter Absender: nur im Modus „an“ ohne KI; im Vergleich entscheidet Haiku, die Regel wird nur mitgezählt
const draft = db.prepare("INSERT INTO receipt_drafts (id,created,updated,status,file_name,content_type,file_hash,origin) VALUES (?,'x','x','accepted','r.pdf','application/pdf',?,?)");
for (const n of [1, 2, 3]) draft.run('r' + n, 'h' + n, JSON.stringify({ kind: 'mail', from: 'Host <r@host.example>', subject: 'Rechnung ' + n, messageId: '<m' + n + '>' }));
const known = mail('Host <r@host.example>', 'Rechnung 4', 'Ihre Rechnung');
assist = filter(); haiku = 0;
assert.equal((await prefilter(known, 0.9)).via, 'Regel');
assert.equal(haiku, 0, 'an: bekannter Absender ohne KI');
setMode('vergleich');
const compared = await prefilter(known, 0.9);
assert.equal(compared.receipt, true); assert.notEqual(compared.via, 'Regel');
assert.equal(haiku, 1, 'vergleich: Haiku entscheidet');
assert.deepEqual([stats().rules, stats().rulesAgreed], [1, 1]);
// Vergleich: Fälle über der Schwelle zählen eigens, denn nur dort würde Jev allein entscheiden
await prefilter(offers, 0.04); await prefilter(offers, 0.6);
assert.equal(stats().sureCompared, 2, 'der bekannte Absender (90 %) und die Werbung (4 %)');
assert.deepEqual([stats().sureAgreed, stats().sureMissed], [1, 1]);
// Fehler der Vorstufe dürfen den Abruf nie aufhalten
assert.equal(await stageWith(async () => { throw Error('weg'); }).ask({}), null);
const refusal = { ok: true, json: async () => ({ answers: { is_receipt: { type: 'refusal' } }, usage: {} }) };
assert.equal(await stageWith(async () => refusal).ask({}), null, 'Ablehnung zählt als Fehler, Haiku übernimmt');

close();
console.log('KI-Kosten: Zähler, Vorspann, Batch, Vorstufe ok');
