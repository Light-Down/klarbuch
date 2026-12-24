// KI-Kosten: Verbrauchszähler, fester Vorspann mit Cache-Marke, Sammelaufträge (Batch) und die abschaltbare Vorstufe.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store/storage.ts';
import { createAiUsage, costOf } from '../server/ai/usage.ts';
import { createAiBatch } from '../server/ai/batch.ts';
import { createStage } from '../server/ai/stage.ts';
import { jsonParams, createAssist } from '../server/ai/assist.ts';
import { knowledge } from '../server/ai/knowledge.ts';
import { createFinance } from '../server/finance/finance.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-ai-cost-'));
const root = path.resolve(import.meta.dirname, '..');
const store = createStore(root, path.join(temp, 'data')), sqlite = store.sqlite;
let day = '2026-12-11';

// ---- Kosten und Zähler ----
assert.equal(costOf('claude-haiku-5-5', { input: 1e6, cacheWrite: 0, cacheRead: 0, output: 0 }).toFixed(4), '0.1000');
assert.equal(costOf('claude-haiku-5-5', { input: 0, cacheWrite: 1e6, cacheRead: 1e6, output: 0 }).toFixed(4), '0.1350'); // 1,25 × 0,10 + 0,01
assert.equal(costOf('claude-haiku-5-5', { input: 1e6, cacheWrite: 0, cacheRead: 0, output: 1e6 }, true).toFixed(4), '0.3000'); // Batch: Hälfte
const usage = createAiUsage({ store, today: () => day });
usage.record('mail-filter', 'claude-haiku-5-5', { input_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, output_tokens: 20 });
usage.record('mail-filter', 'claude-haiku-5-5', { input_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000, output_tokens: 20 });
usage.record('finanzen-abo', 'claude-haiku-5-5', { input_tokens: 300, output_tokens: 30 }, { batch: true });
usage.record('gibtsnicht', 'claude-haiku-5-5', null); // ohne usage: nichts zählen, nicht abstürzen
let s = usage.summary();
assert.equal(s.today.calls, 3); assert.equal(s.today.cacheRead, 1000); assert.equal(s.today.batchCalls, 1);
assert.ok(s.today.cacheShare > 0.3 && s.today.cacheShare < 0.4);
assert.ok(s.month.saved > 0, 'Ersparnis durch Cache und Batch wird gezeigt');
assert.deepEqual(s.features.map(f => f.key).sort(), ['finanzen-abo', 'mail-filter']);
day = '2026-12-12'; assert.equal(usage.summary().today.calls, 0); assert.equal(usage.summary().month.calls, 3);

// ---- Vorspann: gleich bleibend, mit Cache-Marke, ohne Datum ----
const p1 = jsonParams({ system: 'Aufgabe A', payload: { a: 1 }, schema: { type: 'object' } });
const p2 = jsonParams({ system: 'Aufgabe B', payload: { b: 2 }, schema: { type: 'object' } });
assert.equal(p1.system[0].text, p2.system[0].text, 'Vorspann ist für alle Funktionen gleich');
assert.deepEqual(p1.system[0].cache_control, { type: 'ephemeral' });
assert.equal(p1.system[1].cache_control, undefined, 'Aufgabe steht hinter der Cache-Marke');
assert.ok(!/\d{4}-\d{2}-\d{2}/.test(knowledge()), 'kein Datum im Vorspann');
assert.deepEqual(jsonParams({ system: 'x', payload: {}, schema: {}, ttl: '1h' }).system[0].cache_control, { type: 'ephemeral', ttl: '1h' });
assert.equal(p1.model, 'claude-haiku-5-5'); assert.equal(p1.output_config.effort, 'low');

// ---- Sammelaufträge ----
let created = [], ended = false, now = Date.parse('2026-12-11T10:00:00Z');
const results = () => created.flatMap(b => b.requests.map(r => ({ custom_id: r.custom_id, result: { type: 'succeeded', message: { model: 'claude-haiku-5-5', stop_reason: 'end_turn', usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify({ ok: r.params.messages[0].content[0].text }) }] } } })));
const fakeClient = () => ({ create: async requests => { created.push({ id: 'b' + created.length, requests }); return { id: 'b' + (created.length - 1) }; }, retrieve: async id => ({ id, processing_status: ended ? 'ended' : 'in_progress' }), results: async () => results() });
const metered = [];
const batch = createAiBatch({ store, apiKey: async () => 'k', clientFactory: fakeClient, meter: (...a) => metered.push(a), now: () => now });
const handled = [];
batch.on('test', (out, meta) => handled.push({ out, meta }));
assert.equal(batch.enqueue('test', 'mail-1', { feature: 'finanzen-abo', params: jsonParams({ system: 'x', payload: { n: 1 }, schema: {} }), meta: { n: 1 } }), true);
assert.equal(batch.enqueue('test', 'mail-1', { feature: 'finanzen-abo', params: {}, meta: {} }), false, 'dieselbe Mail nur einmal');
assert.deepEqual(await batch.tick(), { sent: 0, done: 0 }, 'wartet noch, bis mehr zusammenkommt');
now += 11 * 60 * 1000;
assert.deepEqual(await batch.tick(), { sent: 1, done: 0 });
assert.match(created[0].requests[0].custom_id, /^[a-zA-Z0-9_-]{1,64}$/);
assert.deepEqual(await batch.tick(), { sent: 0, done: 0 }, 'Batch läuft noch');
ended = true;
assert.deepEqual(await batch.tick(), { sent: 0, done: 1 });
assert.equal(handled.length, 1); assert.deepEqual(handled[0].meta, { n: 1 });
assert.equal(metered[0][0], 'finanzen-abo'); assert.equal(metered[0][3].batch, true);
assert.deepEqual(batch.status(), { done: 1 });

// Abgeschnittene Antwort: noch einmal im nächsten Sammelauftrag, mit mehr Platz
{
  const sent = []; let reply = { stop_reason: 'max_tokens', content: [] }, clock = Date.now();
  const again = createAiBatch({ store, apiKey: async () => 'k', now: () => clock, clientFactory: () => ({ create: async requests => { sent.push(requests); return { id: 'cut' + sent.length }; }, retrieve: async () => ({ processing_status: 'ended' }), results: async () => sent.at(-1).map(r => ({ custom_id: r.custom_id, result: { type: 'succeeded', message: { model: 'claude-haiku-5-5', usage: {}, ...reply } } })) }) });
  const got = []; again.on('knapp', data => { got.push(data); }); again.enqueue('knapp', 'a', { feature: 'finanzen-abo', params: { max_tokens: 2500 } }); clock += 11 * 60 * 1000;
  await again.tick(); await again.tick(); reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }] }; await again.tick();
  assert.deepEqual(sent.map(list => list[0].params.max_tokens), [2500, 10000]); assert.deepEqual(got, [{ ok: 1 }]);
}

// ---- Finanzen: Abo-Hinweise aus Mails gehen als Sammelauftrag, das Ergebnis wird später angewendet ----
const fstore = createStore(root, path.join(temp, 'data2'));
const fin = createFinance({ store: fstore, apiKey: async () => 'k', today: () => '2026-12-11', clientFactory: () => async () => { throw Error('kein Direktaufruf erwartet'); }, batch: (() => {
  const q = [], h = new Map(); return { enqueue: (kind, key, job) => { q.push({ kind, key, job }); return true; }, on: (k, f) => h.set(k, f), q, h };
})() });
const mail = { subject: 'Dein Abo bei Streamio wurde gekündigt', from: 'service@streamio.example', date: 'Thu, 10 Dec 2026 10:00:00 +0100', messageId: '<abc@streamio>', parts: [{ type: 'text/plain', data: new TextEncoder().encode('Hiermit bestätigen wir die Kündigung deines Abonnements zum 31.12.2026. Monatlicher Beitrag 9,99 EUR.') }] };
const r = await fin.mailSignal(mail);
assert.deepEqual(r, { queued: true });

// ---- Vorstufe ----
const jev = p => ({ id: 'd1', model: 'typesafe/jev-1.14', answers: { is_receipt: { type: 'noul', noul: p } }, usage: { input_tokens: 300, output_tokens: 0, cost: 0.0000126 } });
let answer = jev(0.07), posted = [];
const stage = createStage({ store, vault: { get: async () => 'jev-key', set: async () => {} }, fetchImpl: async (url, opts) => { posted.push({ url, opts }); return { ok: true, json: async () => answer }; }, today: () => '2026-12-11' });
assert.equal(await stage.ask({ betreff: 'x' }), null, 'Standard: aus, nichts wird geschickt');
assert.equal(posted.length, 0);
sqlite.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('ai/vorstufe', JSON.stringify({ mode: 'an', threshold: 85 }));
let pre = await stage.ask({ betreff: 'x' });
assert.equal(pre.sure, true); assert.equal(pre.is_receipt, false);
assert.equal(posted[0].url, 'https://openrouter.ai/api/alpha/decisions');
const sent = JSON.parse(posted[0].opts.body);
assert.equal(sent.model, 'typesafe/jev-1.14'); assert.equal(sent.questions.is_receipt.type, 'noul'); assert.equal(sent.provider.zdr, true); assert.equal(sent.state.betreff, 'x');
assert.ok(stage.config().stats.usd > 0, 'Kosten der Vorstufe werden gezählt');
answer = jev(0.61);
pre = await stage.ask({ betreff: 'y' }); assert.equal(pre.sure, false, 'unter der Schwelle: Haiku fragt nach');
// Mail-Vorfilter mit Vorstufe: sicher -> kein Haiku-Aufruf
let haiku = 0;
const assist = createAssist({ store, apiKey: async () => 'k', clientFactory: () => async () => { haiku++; return { data: { is_receipt: true, reason: '' }, usage: {} }; }, prefilterStage: stage, today: () => '2026-12-11' });
const htmlMail = { from: 'news@shop.example', subject: 'Angebote', parts: [{ type: 'text/plain', data: new TextEncoder().encode('Nur heute 20 % Rabatt') }] };
answer = jev(0.03);
let v = await assist.mailPrefilter(htmlMail);
assert.equal(v.receipt, false); assert.equal(haiku, 0);
answer = jev(0.45);
v = await assist.mailPrefilter(htmlMail);
assert.equal(v.receipt, true); assert.equal(haiku, 1, 'unsicher: Haiku entscheidet');
const st = stage.config().stats; assert.equal(st.compared, 1); assert.equal(st.agreed, 0);
// Bekannter Absender: nur im Modus „an“ ohne KI; im Vergleich entscheidet Haiku, die Regel wird nur mitgezählt
sqlite.exec('CREATE TABLE IF NOT EXISTS receipt_drafts (id TEXT PRIMARY KEY, created TEXT NOT NULL, updated TEXT NOT NULL, status TEXT NOT NULL, file_name TEXT NOT NULL, content_type TEXT NOT NULL, file_hash TEXT NOT NULL, file BLOB, extraction TEXT, draft TEXT, error TEXT, model TEXT, usage TEXT, entry_id TEXT, version INTEGER NOT NULL DEFAULT 1, origin TEXT)');
for (const n of [1, 2, 3]) sqlite.prepare("INSERT INTO receipt_drafts (id,created,updated,status,file_name,content_type,file_hash,origin) VALUES (?,?,?,?,?,?,?,?)").run('r' + n, '2026-12-01', '2026-12-01', 'accepted', 'r.pdf', 'application/pdf', 'h' + n, JSON.stringify({ kind: 'mail', from: 'Host <r@host.example>', subject: 'Rechnung ' + n, messageId: '<m' + n + '>' }));
const known = { from: 'Host <r@host.example>', subject: 'Rechnung 4', parts: [{ type: 'text/plain', data: new TextEncoder().encode('Ihre Rechnung') }] };
const assist2 = createAssist({ store, apiKey: async () => 'k', clientFactory: () => async () => { haiku++; return { data: { is_receipt: true, reason: '' }, usage: {} }; }, prefilterStage: stage, today: () => '2026-12-11' });
answer = jev(0.9); haiku = 0;
v = await assist2.mailPrefilter(known);
assert.equal(v.via, 'Regel'); assert.equal(haiku, 0, 'an: bekannter Absender ohne KI');
sqlite.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('ai/vorstufe', JSON.stringify({ ...stage.config(), mode: 'vergleich' }));
v = await assist2.mailPrefilter(known);
assert.equal(v.receipt, true); assert.notEqual(v.via, 'Regel'); assert.equal(haiku, 1, 'vergleich: Haiku entscheidet');
assert.equal(stage.config().stats.rules, 1); assert.equal(stage.config().stats.rulesAgreed, 1);
// Vergleich: Fälle über der Schwelle zählen eigens, denn nur dort würde Jev allein entscheiden
answer = jev(0.04); await assist2.mailPrefilter(htmlMail); answer = jev(0.6); await assist2.mailPrefilter(htmlMail);
{ const s = stage.config().stats; assert.equal(s.sureCompared, 2, 'der bekannte Absender (90 %) und die Werbung (4 %)'); assert.equal(s.sureAgreed, 1); assert.equal(s.sureMissed, 1); }
// Fehler der Vorstufe dürfen den Abruf nie aufhalten
const broken = createStage({ store, vault: { get: async () => 'k' }, fetchImpl: async () => { throw Error('weg'); } });
assert.equal(await broken.ask({}), null);
const refusing = createStage({ store, vault: { get: async () => 'k' }, fetchImpl: async () => ({ ok: true, json: async () => ({ answers: { is_receipt: { type: 'refusal' } }, usage: {} }) }) });
assert.equal(await refusing.ask({}), null, 'Ablehnung zählt als Fehler, Haiku übernimmt');

fs.rmSync(temp, { recursive: true, force: true });
console.log('KI-Kosten: Zähler, Vorspann, Batch, Vorstufe ok');
