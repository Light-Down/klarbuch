// Frag Klarbuch: Klarbuch rechnet, Claude fragt mit Werkzeugen nach. Hier steht statt Claude ein kleiner Server mit festen Antworten.
import assert from 'node:assert/strict';
import http from 'node:http';
import { anthropicAsker } from '../server/ai/ask.ts';
import { TOOLS } from '../server/ai/ask-tools.ts';
import { anthropicJson } from '../server/ai/assist.ts';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

// Stellvertreter für Claude: gibt der Reihe nach die vorbereiteten Antworten und merkt sich die Anfragen.
const seen = []; let replies = [];
const claude = http.createServer(async (request, response) => {
  let body = ''; for await (const chunk of request) body += chunk; seen.push(JSON.parse(body));
  const next = replies.shift() ?? { status: 500 }, reply = typeof next === 'function' ? next(seen.at(-1)) : next;
  response.writeHead(reply.status || 200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(reply.status ? { type: 'error', error: { type: 'api_error', message: 'x' } } : { id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn', ...reply }));
});
await new Promise(resolve => claude.listen(0, '127.0.0.1', resolve)); const baseURL = 'http://127.0.0.1:' + claude.address().port;
const text = value => ({ content: [{ type: 'text', text: value }] }), thinking = { type: 'thinking', thinking: '', signature: 'abc' }, cut = { stop_reason: 'max_tokens', content: [thinking] };
const uses = (...list) => ({ stop_reason: 'tool_use', content: [thinking, ...list.map(([name, input], i) => ({ type: 'tool_use', id: 't' + i, name, input }))] });

const today = '2026-12-23', vault = memoryVault();
const { db, services, api, close } = klarbuch({
  name: 'ask', receiptAiOptions: { vault }, askOptions: { today: () => today, askerFactory: options => anthropicAsker({ ...options, baseURL }) },
});
services.structure('2026');
const ask = async (question, ...answers) => {
  seen.length = 0; replies = answers;
  return (await api('/api/local/ask', typeof question === 'string' ? { question } : question)).answer;
};
const tool = (name, input = {}) => services.ask.call(name, input);
/** Nur die genannten Felder einer Antwort, damit eine Prüfung mehrere auf einmal vergleicht. */
const only = (value, ...names) => names.map(name => value[name]);
const originalError = console.error;

try {
  await assert.rejects(ask('Wer hat nicht bezahlt?'), /Schlüssel/); await vault.set('anthropic', 'sk-ant-test');
  await assert.rejects(api('/api/local/ask', { question: 'x' }, { headers: { Origin: '' } }), /akzeptiert/); await assert.rejects(ask(''), /Frage/); assert.equal(seen.length, 0);

  // ---- Daten: 60 Software-Buchungen, damit die Liste gekürzt wird und die Summe trotzdem stimmt ----
  const insert = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
  const entry = (id, date, description, amount, category = 'Software & Abos', more = {}) =>
    insert('entries', { id, date, description, amount, category, type: 'expense', note: '', created: date, classification: 'operating', archived: 0, ...more });
  for (let i = 0; i < 60; i++) entry('s' + i, '2026-' + String(4 + i % 9).padStart(2, '0') + '-15', 'Adobe | Foto-Abo ' + i, 1546, undefined, { file_name: 'a.pdf' });
  entry('c', '2026-11-20', 'Claude Abo', 7005, undefined, { note: '87,56 €, davon 80 % geschäftlich' });
  entry('m', '2026-06-01', 'Hintergrund für Ümläute', 2000, 'Material');
  entry('k', '2026-06-02', 'Kamera', 150000, 'Technik', { classification: 'asset' });
  entry('old', '2025-05-01', 'Adobe', 999);
  entry('p', '2026-05-01', 'Privates Abo', 5000, undefined, { classification: 'private' });
  entry('x', '2026-05-01', 'Storniert', 5000, undefined, { archived: 1 });
  entry('i', '2026-07-01', 'Shooting Beispiel', 35000, 'Dienstleistungen', { type: 'income' });
  const software = '997,65 €'; // 60 × 15,46 € + 70,05 €

  // ---- Überblick: beantwortet Marks Frage ohne ein einziges Werkzeug ----
  const overview = await services.ask.overview(), year = overview.jahr_2026;
  assert.equal(overview.heute, today); assert.deepEqual(year.ausgaben_je_kategorie.find(c => c.kategorie === 'Software & Abos'), { kategorie: 'Software & Abos', anzahl: 61, gebucht: software, voller_betrag: '1.015,16 €' });
  assert.equal(year.einnahmen.summe, '350,00 €'); assert.equal(year.davon_anschaffungen, '1.500,00 €'); assert.equal(overview.jahr_2025.ausgaben.gebucht, '9,99 €'); assert.ok(JSON.stringify(overview).length < 3000, 'der Überblick bleibt klein');

  // ---- Werkzeuge ----
  let r = await tool('buchungen', { von: '2026-01-01', bis: '2026-12-31', kategorie: 'Software & Abos', gruppieren: 'anbieter' });
  assert.equal(r.ausgaben.gebucht, software); assert.equal(r.zeilen.length, 40); assert.match(r.hinweis, /enthalten alle/); assert.ok(r.zeilen.some(z => z.includes('80 % von 87,56 €') && z.includes('ohne Beleg')));
  assert.equal(r.gruppen_nach_gebuchtem_betrag.ausgaben[0].summe, '927,60 €'); assert.match(r.gruppen_nach_gebuchtem_betrag.ausgaben[0].name, /Adobe/);
  assert.equal((await tool('buchungen', { text: 'ÜMLÄUTE' })).anzahl, 1); assert.equal((await tool('buchungen', { text: 'privates' })).anzahl, 0); assert.equal((await tool('buchungen', { ohne_beleg: true, art: 'ausgabe', von: '2026-01-01' })).anzahl, 3);
  r = await tool('buchungen', { gruppieren: 'monat', von: '2026-06-01', bis: '2026-07-31' }); assert.deepEqual(r.gruppen_nach_gebuchtem_betrag.einnahmen, [{ name: '2026-07', anzahl: 1, summe: '350,00 €' }]); assert.deepEqual(r.gruppen_nach_gebuchtem_betrag.ausgaben.map(g => g.name), ['2026-06', '2026-07']);
  await assert.rejects(tool('buchungen', { kategorie: 'Quatsch' }), /Vorhanden sind: .*Software & Abos/); await assert.rejects(tool('buchungen', { von: 'gestern' }), /JJJJ-MM-TT/); await assert.rejects(tool('constructor'), /gibt es nicht/);

  const invoice = (id, number, customer, date, dueDate, total, kind, advances) =>
    insert('invoices', { id, number, data: JSON.stringify({ customer, date, dueDate, advances }), total, status: number ? 'issued' : 'draft', created: id, kind, version: 1 });
  invoice('r1', 'RE-2026-0001', 'Thea Muster', '2026-11-01', '2026-11-15', 10000, 'advance');
  invoice('r2', 'RE-2026-0002', 'Thea Muster', '2026-12-20', '2027-01-03', 40000, 'final', [{ id: 'r1', total: 10000 }]);
  invoice('r3', null, 'Entwurf', '2026-12-20', '2027-01-03', 99900, 'standard');
  assert.deepEqual(only(await tool('rechnungen', { stand: 'offen' }), 'anzahl', 'summe', 'offen'), [2, '400,00 €', '400,00 €'], 'die Anzahlung zählt nur einmal');
  assert.equal((await tool('rechnungen', { stand: 'ueberfaellig' })).anzahl, 1);
  assert.equal((await tool('rechnungen', { text: 'entwurf' })).anzahl, 0);

  const tx = (id, date, amount, party, text, status, decision = null) =>
    insert('bank_transactions', { id, account: 'a', date, amount, currency: 'EUR', party, iban: '', text, status, decision, created: '', updated: '' });
  tx('b1', '2026-12-01', -4200, 'REWE Markt', 'Einkauf', 'ignored', '{"kind":"private"}');
  tx('b2', '2026-12-02', -1546, 'Adobe Systems', 'Abo', 'open');
  tx('b3', '2026-12-03', 35000, 'Thea Muster', 'RE-2026-0001', 'booked');
  r = await tool('bankumsaetze', { gruppieren: 'bereich' });
  assert.deepEqual(only(r, 'ausgang', 'eingang'), ['57,46 €', '350,00 €']);
  assert.deepEqual(r.gruppen.ausgang[0], { name: 'Lebensmittel & Drogerie', anzahl: 1, summe: '42,00 €' });
  r = await tool('bankumsaetze', { stand: 'offen' });
  assert.equal(r.anzahl, 1);
  assert.match(r.zeilen[0], /Adobe/);
  assert.match((await tool('bankumsaetze', { text: 'rewe' })).zeilen[0], /aussortiert \(privat\)/);
  assert.equal((await tool('offene_punkte')).bankumsaetze_warten_unter_bankkonto, 1);
  assert.equal((await tool('abos')).anzahl, 0);
  r = await tool('steuern', { jahr: 2026 });
  assert.equal(r.umsatz, '350,00 €');
  assert.ok(r.varianten.length);
  await assert.rejects(tool('steuern', { jahr: 1990 }));
  for (const { name } of TOOLS) assert.ok(JSON.stringify(await tool(name)), name);

  // ---- Gespräch: Werkzeuge laufen, die Denk-Blöcke gehen unverändert zurück ----
  const answer = software + '\nSo viel hast du 2026 für Software gebucht.\nQuelle: Buchungen';
  assert.equal(await ask({ question: 'Und nach Anbieter?', history: [{ q: 'Hallo', a: 'Hi' }, { q: '', a: 'leer' }] }, uses(['buchungen', { kategorie: 'Software & Abos', von: '2026-01-01' }], ['steuern', { jahr: 1990 }]), text(answer)), answer);
  const [first, second] = seen; assert.equal(seen.length, 2); assert.equal(first.model, 'claude-sonnet-5-5'); assert.ok(first.max_tokens >= 6000); assert.equal(first.tools.length, TOOLS.length); assert.deepEqual(first.messages.slice(0, 2), [{ role: 'user', content: 'Hallo' }, { role: 'assistant', content: 'Hi' }]);
  assert.match(first.messages[2].content[0].text, /"heute":"2026-12-23"/); assert.doesNotMatch(JSON.stringify(first), /Hintergrund für/, 'einzelne Buchungen gehen nur auf Nachfrage hinaus');
  assert.deepEqual(second.messages.slice(0, 3), first.messages); assert.deepEqual(second.messages[3].content[0], thinking); const results = second.messages[4].content;
  assert.equal(results.length, 2); assert.equal(JSON.parse(results[0].content).ausgaben.gebucht, software); assert.equal(results[1].is_error, true);
  assert.deepEqual({ ...db.prepare("SELECT calls,output FROM ai_usage WHERE feature='fragen'").get() }, { calls: 2, output: 10 });

  // ---- Der Fehler vom 23.12.: Nachdenken verbraucht das ganze Limit. Nie wieder eine leere Antwort ----
  console.error = () => {};
  assert.equal(await ask('Was habe ich dieses Jahr für Software ausgegeben?', cut, text('997,65 €')), '997,65 €'); assert.ok(seen[1].max_tokens > seen[0].max_tokens); assert.deepEqual(seen[1].messages, seen[0].messages);
  await assert.rejects(ask('x', cut, cut), e => e.status === 502 && /genauer fragen/.test(e.message)); await assert.rejects(ask('x', { content: [] }, { content: [] }), /genauer fragen/);
  await assert.rejects(ask('x', { status: 401 }), /Schlüssel wurde abgelehnt/); await assert.rejects(ask('x', { status: 400 }), /nicht erreichbar/);
  // Wer nur nachfragt, muss nach fünf Runden antworten.
  assert.equal(await ask('x', ...Array(5).fill(uses(['abos', {}])), r => text(r.tool_choice?.type)), 'none'); assert.equal(seen.length, 6);

  // ---- Übrige Helfer: abgeschnittenes JSON wird einmal mit mehr Platz wiederholt ----
  const helper = anthropicJson({ apiKey: 'x', baseURL }), task = { system: 's', payload: {}, schema: { type: 'object' }, maxTokens: 150 };
  seen.length = 0; replies = [cut, text('{"ok":true}')]; assert.deepEqual((await helper(task)).data, { ok: true }); assert.deepEqual(seen.map(s => s.max_tokens), [2500, 10000]);
  replies = [cut, cut]; await assert.rejects(helper(task), e => e.truncated === true);
  console.log('Frag Klarbuch: ok');
} finally { console.error = originalError; claude.close(); claude.closeAllConnections(); close(); }
