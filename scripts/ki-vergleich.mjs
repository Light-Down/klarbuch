// KI-Vergleich Jev (OpenRouter) gegen Haiku (normaler Klarbuch-Weg) für den Mail-Vorfilter und „geschäftlich oder privat“.
// Läuft auf dem Fuji gegen Testumgebung 2 (daten/test2). Echte Daten stehen nie im Repo, nur in der Stichprobe dort.
//
//   node scripts/ki-vergleich.mjs sammeln <auswahl.json>   – holt die Mails zur Auswahl (Message-IDs oder Gmail-Suchen)
//                                                            nur lesend aus Gmail und legt die Stichprobe in Testumgebung 2 ab
//   node scripts/ki-vergleich.mjs lauf                      – fragt Jev und Haiku, schreibt ergebnis.json und bericht.md
//
// auswahl.json: [{ "soll": "geschaeftlich"|"privat"|"kein-beleg", "messageId": "<…>" } | { "soll": …, "suche": "gmail-suche" }]
// Schlüssel (Gmail-App-Passwort, Anthropic, OpenRouter) werden nur aus dem Zugangsspeicher der Buchhaltung gelesen
// und nie ausgegeben. Die Zähler der Live-Vorstufe und der Live-Verbrauch bleiben unberührt (der Verbrauch wird nur hier gezählt).
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';

const HOME = process.env.HOME;
const APP = process.env.KLARBUCH_APP || path.join(HOME, '.local/share/klarbuch/app');
const LIVE = process.env.KLARBUCH_LIVE_DATA || path.join(HOME, '.local/share/klarbuch/daten/main');
const TEST2 = process.env.KLARBUCH_TEST2_DATA || path.join(HOME, '.local/share/klarbuch/daten/test2');
const OUT = path.join(TEST2, 'ki-vergleich');
const imp = f => import(path.join(APP, f));

const { secretVault } = await imp('local-secrets.mjs');
const vault = scope => secretVault(LIVE, scope);

// ---------- kleines IMAP nur zum Lesen (Gmail-Suche X-GM-RAW, BODY.PEEK) ----------
function imap(host = 'imap.gmail.com') {
  const sock = tls.connect({ host, port: 993, servername: host });
  let buf = Buffer.alloc(0), tag = 0, wait = null;
  sock.on('data', d => { buf = Buffer.concat([buf, d]); wait?.(); });
  const until = test => new Promise((res, rej) => {
    const t = setTimeout(() => rej(Error('IMAP antwortet nicht')), 60000);
    wait = () => { const r = test(); if (r) { clearTimeout(t); wait = null; res(r); } }; wait();
  });
  const q = s => '"' + String(s).replace(/[\\"]/g, c => '\\' + c) + '"';
  async function cmd(text) {
    const k = 'V' + (++tag); buf = Buffer.alloc(0); sock.write(k + ' ' + text + '\r\n');
    const out = await until(() => { const s = buf.toString('latin1'); const m = s.match(new RegExp('(^|\\r\\n)' + k + ' (OK|NO|BAD)[^\\r]*\\r\\n')); return m ? { s, ok: m[2] === 'OK', bytes: buf } : null; });
    if (!out.ok) throw Error('IMAP: ' + out.s.split('\r\n').filter(Boolean).at(-1).replace(/^\S+\s/, ''));
    return out;
  }
  return {
    ready: () => until(() => buf.toString('latin1').includes('\r\n') ? true : null),
    login: (u, p) => cmd('LOGIN ' + q(u) + ' ' + q(p)),
    select: f => cmd('SELECT ' + q(f)),
    async search(raw) { const { s } = await cmd('UID SEARCH X-GM-RAW ' + q(raw)); return (s.match(/\* SEARCH([^\r]*)/)?.[1] || '').trim().split(/\s+/).filter(Boolean).map(Number); },
    async fetch(uid) { const { bytes } = await cmd('UID FETCH ' + uid + ' (BODY.PEEK[])'); const s = bytes.toString('latin1'); const m = s.match(/\{(\d+)\}\r\n/); if (!m) return null; const start = m.index + m[0].length; return bytes.subarray(start, start + Number(m[1])); },
    async close() { try { await cmd('LOGOUT'); } catch {} sock.destroy(); }
  };
}

// Dieselbe Aufbereitung wie im Mail-Vorfilter (local-ai-assist.mjs → mailPrefilter)
const clip = (s, n) => String(s || '').slice(0, n);
function payloadOf(mail) {
  const plain = mail.parts.find(p => p.type === 'text/plain' && p.disposition !== 'attachment'), html = mail.parts.find(p => p.type === 'text/html' && p.disposition !== 'attachment');
  const decode = p => { try { return new TextDecoder(String(p.charset || 'utf-8').toLowerCase().replace(/^(us-)?ascii$/, 'utf-8')).decode(p.data); } catch { return Buffer.from(p.data).toString('latin1'); } };
  const body = plain ? decode(plain) : html ? decode(html).replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ') : '';
  return { von: clip(mail.from, 160), betreff: clip(mail.subject, 200), text: body.replace(/\s+/g, ' ').trim().slice(0, 2500) };
}

async function sammeln(auswahlFile) {
  const { parseMail } = await imp('local-mail-receipts.mjs');
  // Gmail-Adresse nur lesend aus der Live-Datenbank (sqlite3 im Nur-Lese-Modus, keine Migrationen, kein Schreiben)
  const { execFileSync } = await import('node:child_process');
  const id = JSON.parse(fs.readFileSync(path.join(LIVE, 'current.json'), 'utf8')).id;
  const db = path.join(LIVE, 'states', id, 'klarbuch.sqlite');
  const user = JSON.parse(execFileSync('sqlite3', ['file:' + db + '?mode=ro', "SELECT value FROM settings WHERE key='mail-receipts/config'"], { encoding: 'utf8' }) || '{}').user;
  const pass = (await vault('mail-receipts').get('app-password'))?.replace(/\s+/g, '');
  if (!user || !pass) throw Error('Gmail-Zugang nicht gefunden.');
  const auswahl = JSON.parse(fs.readFileSync(auswahlFile, 'utf8'));
  const c = imap(); await c.ready(); await c.login(user, pass);
  try { await c.select('[Gmail]/All Mail'); } catch { await c.select('[Gmail]/Alle Nachrichten'); }
  const faelle = [];
  for (const a of auswahl) {
    const raw = a.messageId ? 'rfc822msgid:' + a.messageId.replace(/^<|>$/g, '') : a.suche;
    const uids = await c.search(raw);
    const uid = uids.at(-1);
    if (!uid) { console.log('nicht gefunden:', a.messageId || a.suche); continue; }
    const mail = parseMail(await c.fetch(uid));
    if (faelle.some(f => f.messageId === mail.messageId)) { console.log('doppelt:', mail.subject); continue; }
    faelle.push({ nr: faelle.length + 1, soll: a.soll, messageId: mail.messageId, datum: mail.date, payload: payloadOf(mail) });
    console.log(String(faelle.length).padStart(2), a.soll.padEnd(13), clip(mail.from, 40).padEnd(40), clip(mail.subject, 60));
  }
  await c.close();
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(OUT, 'stichprobe.json'), JSON.stringify(faelle, null, 2), { mode: 0o600 });
  console.log(faelle.length + ' Fälle in ' + path.join(OUT, 'stichprobe.json'));
}

async function lauf() {
  const { OPENROUTER_DECISIONS, JEV_MODEL, CRITERIA } = await imp('local-ai-stage.mjs');
  const { createAssist, anthropicJson } = await imp('local-ai-assist.mjs');
  const { costOf } = await imp('local-ai-usage.mjs');
  const { owner } = await imp('local-owner.mjs');
  const { createStore } = await imp('local-storage.mjs');
  const faelle = JSON.parse(fs.readFileSync(path.join(OUT, 'stichprobe.json'), 'utf8'));
  const orKey = await vault('vorstufe').get('api-key'), antKey = await vault('receipt-ai').get('anthropic');
  if (!orKey || !antKey) throw Error('Schlüssel für OpenRouter oder Anthropic fehlt.');

  // ---- Jev: beide Fragen in einer Anfrage ----
  const ART = {
    geschaeftlich: 'Geschäftsausgabe des Fotografen: ' + String(owner.prompts?.bankExpenses || 'Software, Hosting, Domains, Foto-Zubehör, KI- und Marketing-Dienste.').replace(/^- */, ''),
    privat: 'Private Ausgabe: ' + String(owner.prompts?.bankPrivate || 'Lebensmittel, Kleidung, Drogerie, Energie für die Wohnung, Unterhaltung, private Einkäufe.').replace(/^- */, '')
  };
  const TASK = 'Ist diese E-Mail selbst ein Beleg (Rechnung, Quittung, Zahlungs- oder Kaufbestätigung mit Betrag, Abo-Abrechnung)? Kein Beleg: Newsletter, Werbung, Versandinfo ohne Betrag, Terminbestätigung, Sicherheitsmail, persönliche Nachricht.';
  const jev = [];
  let t0 = Date.now();
  for (const f of faelle) {
    const t = Date.now();
    const r = await fetch(OPENROUTER_DECISIONS, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + orKey, 'X-Title': 'Klarbuch Test 2' }, body: JSON.stringify({
      model: JEV_MODEL, state: f.payload,
      questions: { is_receipt: { type: 'noul', instructions: TASK, criteria: CRITERIA }, art: { type: 'choice', instructions: 'Falls das ein Beleg ist: Ist die Ausgabe geschäftlich oder privat?', criteria: ART } },
      provider: { zdr: true, data_collection: 'deny' } }), signal: AbortSignal.timeout(30000) });
    const d = await r.json().catch(() => ({}));
    const a = d.answers || {};
    jev.push({ nr: f.nr, http: r.status, p: a.is_receipt?.type === 'noul' ? a.is_receipt.noul : null, art: a.art?.type === 'choice' ? a.art.choice : null, artP: a.art?.probabilities?.[a.art?.choice] ?? null, usd: Number(d.usage?.cost) || 0, input: d.usage?.input_tokens || 0, ms: Date.now() - t, error: r.ok ? null : JSON.stringify(d).slice(0, 200) });
  }
  const jevMs = Date.now() - t0;

  // ---- Haiku: normaler Klarbuch-Weg, nacheinander (damit der Zwischenspeicher greift), Verbrauch nach Testumgebung 2 ----
  const store = createStore(APP, TEST2);
  const calls = [];
  const meter = (feature, model, u) => calls.push({ feature, model, input: u?.input_tokens || 0, cacheWrite: u?.cache_creation_input_tokens || 0, cacheRead: u?.cache_read_input_tokens || 0, output: u?.output_tokens || 0 });
  const assist = createAssist({ store, apiKey: async () => antKey, meter });
  const haiku = faelle.map(f => ({ nr: f.nr }));
  t0 = Date.now();
  for (const [i, f] of faelle.entries()) {
    const mail = { from: f.payload.von, subject: f.payload.betreff, parts: [{ type: 'text/plain', data: new TextEncoder().encode(f.payload.text) }] };
    const t = Date.now(); const v = await assist.mailPrefilter(mail); haiku[i].beleg = v.receipt !== false; haiku[i].grund = v.reason || ''; haiku[i].ms = Date.now() - t;
  }
  const ai = anthropicJson({ apiKey: antKey, meter });
  const ART_SCHEMA = { type: 'object', properties: { art: { type: 'string', enum: ['geschaeftlich', 'privat'] }, grund: { type: 'string' } }, required: ['art', 'grund'], additionalProperties: false };
  for (const [i, f] of faelle.entries()) {
    if (f.soll === 'kein-beleg') continue;
    const t = Date.now();
    try {
      const { data } = await ai({ feature: 'vergleich-art', system: 'Du bekommst eine E-Mail mit einem Beleg an Mark. Sage nach seinen Regeln, ob die Ausgabe geschäftlich (Betriebsausgabe, auch anteilig) oder privat ist. Begründung in höchstens 12 Wörtern.', payload: f.payload, schema: ART_SCHEMA, maxTokens: 400 });
      haiku[i].art = data.art; haiku[i].artGrund = data.grund;
    } catch (e) { haiku[i].art = null; haiku[i].artFehler = String(e.message).slice(0, 120) + ' (Ausgabe ' + (calls.at(-1)?.output ?? '?') + ' Tokens)'; console.log('Haiku-Fehler Fall', f.nr, haiku[i].artFehler); }
    haiku[i].ms += Date.now() - t;
  }
  const haikuMs = Date.now() - t0;
  store.sqlite.close?.();

  // ---- Auswertung ----
  const sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  const tok = { input: sum(calls, 'input'), cacheWrite: sum(calls, 'cacheWrite'), cacheRead: sum(calls, 'cacheRead'), output: sum(calls, 'output') };
  const haikuUsd = calls.reduce((s, c) => s + costOf(c.model, c), 0);
  const byFeature = Object.fromEntries(['mail-filter', 'vergleich-art'].map(k => { const cs = calls.filter(c => c.feature === k); return [k, { calls: cs.length, input: sum(cs, 'input'), cacheWrite: sum(cs, 'cacheWrite'), cacheRead: sum(cs, 'cacheRead'), output: sum(cs, 'output'), usd: cs.reduce((s, c) => s + costOf(c.model, c), 0) }]; }));
  const istBeleg = f => f.soll !== 'kein-beleg';
  const rows = faelle.map((f, i) => ({ nr: f.nr, soll: f.soll, von: f.payload.von, betreff: f.payload.betreff, jev: jev[i], haiku: haiku[i] }));
  const quote = (pred) => { const ok = rows.filter(pred).length; return ok; };
  const result = {
    am: new Date().toISOString(), faelle: rows.length,
    beleg: { jev: quote(r => r.jev.p !== null && (r.jev.p >= 0.5) === istBeleg(r)), haiku: quote(r => r.haiku.beleg === istBeleg(r)), von: rows.length },
    art: { jev: quote(r => istBeleg(r) && r.jev.art === r.soll), haiku: quote(r => istBeleg(r) && r.haiku.art === r.soll), von: rows.filter(istBeleg).length },
    jev: { usd: sum(jev, 'usd'), input: sum(jev, 'input'), ms: jevMs, fehler: jev.filter(j => j.error).length },
    haiku: { usd: haikuUsd, ...tok, cacheShare: tok.cacheRead / Math.max(1, tok.input + tok.cacheWrite + tok.cacheRead), ms: haikuMs, calls: calls.length, byFeature },
    rows
  };
  fs.writeFileSync(path.join(OUT, 'ergebnis.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
  const pct = (a, b) => b ? Math.round(a / b * 100) + ' %' : '–';
  const md = [
    '# KI-Vergleich Jev gegen Haiku – ' + result.am.slice(0, 10), '',
    `${rows.length} echte Mails aus Marks Gmail (nur gelesen), gelaufen in Testumgebung 2. Jev: ${JEV_MODEL} über OpenRouter (nur Anbieter ohne Speicherung). Haiku: claude-haiku-5-5 über den normalen Klarbuch-Weg mit Vorspann im Zwischenspeicher.`, '',
    '| # | Soll | Absender | Betreff | Jev Beleg | Jev Art | Haiku Beleg | Haiku Art |', '|---|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${r.nr} | ${r.soll} | ${clip(r.von, 40).replace(/\|/g, '/')} | ${clip(r.betreff, 60).replace(/\|/g, '/')} | ${r.jev.p === null ? 'Fehler' : (r.jev.p >= 0.5 ? 'ja' : 'nein') + ' (' + Math.round(r.jev.p * 100) + ' %)'}${r.jev.p !== null && (r.jev.p >= 0.5) !== istBeleg(r) ? ' ✗' : ''} | ${istBeleg(r) ? (r.jev.art || '–') + (r.jev.artP != null ? ' (' + Math.round(r.jev.artP * 100) + ' %)' : '') + (r.jev.art !== r.soll ? ' ✗' : '') : '–'} | ${r.haiku.beleg ? 'ja' : 'nein'}${r.haiku.beleg !== istBeleg(r) ? ' ✗' : ''} | ${istBeleg(r) ? (r.haiku.art || '–') + (r.haiku.art !== r.soll ? ' ✗' : '') : '–'} |`),
    '', '## Trefferquote', '',
    '| | Jev | Haiku |', '|---|---|---|',
    `| Beleg ja/nein (${result.beleg.von} Mails) | ${result.beleg.jev} = ${pct(result.beleg.jev, result.beleg.von)} | ${result.beleg.haiku} = ${pct(result.beleg.haiku, result.beleg.von)} |`,
    `| geschäftlich/privat (${result.art.von} Belege) | ${result.art.jev} = ${pct(result.art.jev, result.art.von)} | ${result.art.haiku} = ${pct(result.art.haiku, result.art.von)} |`,
    `| Kosten gesamt | ${result.jev.usd.toFixed(6)} $ | ${result.haiku.usd.toFixed(6)} $ |`,
    `| Laufzeit gesamt | ${(result.jev.ms / 1000).toFixed(1)} s | ${(result.haiku.ms / 1000).toFixed(1)} s |`,
    '', '## Haiku: Zwischenspeicher', '',
    `${result.haiku.calls} Aufrufe. Neu gelesen ${result.haiku.input} Tokens, in den Zwischenspeicher geschrieben ${result.haiku.cacheWrite}, daraus gelesen ${result.haiku.cacheRead}, Ausgabe ${result.haiku.output}. Anteil aus dem Zwischenspeicher: ${pct(result.haiku.cacheRead, result.haiku.input + result.haiku.cacheWrite + result.haiku.cacheRead)}.`, '',
    '| Funktion | Aufrufe | neu | geschrieben | gelesen | Ausgabe | Kosten |', '|---|---|---|---|---|---|---|',
    ...Object.entries(byFeature).map(([k, v]) => `| ${k} | ${v.calls} | ${v.input} | ${v.cacheWrite} | ${v.cacheRead} | ${v.output} | ${v.usd.toFixed(6)} $ |`),
    '', `Jev: ${result.jev.input} Eingabe-Tokens, ${result.jev.fehler} Fehler.`, ''
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'bericht.md'), md, { mode: 0o600 });
  console.log(md);
}

const [mode, arg] = process.argv.slice(2);
if (mode === 'sammeln') await sammeln(arg);
else if (mode === 'lauf') await lauf();
else { console.log('Aufruf: node scripts/ki-vergleich.mjs sammeln <auswahl.json> | lauf'); process.exit(1); }
process.exit(0);
