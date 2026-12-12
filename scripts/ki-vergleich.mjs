// KI-Vergleich Jev (OpenRouter) gegen Haiku (normaler Klarbuch-Weg) für den Mail-Vorfilter und „geschäftlich oder privat“.
// Läuft auf dem Fuji gegen Testumgebung 2 (daten/test2). Echte Daten stehen nie im Repo, nur in der Stichprobe dort.
//
//   node scripts/ki-vergleich.mjs sammeln <auswahl.json>   – holt die Mails zur Auswahl (Message-IDs oder Gmail-Suchen)
//                                                            nur lesend aus Gmail und legt die Stichprobe in Testumgebung 2 ab
//   node scripts/ki-vergleich.mjs lauf                      – vergleicht und schreibt ergebnis.json und bericht.md:
//        Jev vorher (wie live: nur die Mail), Jev nachher (Marks Regeln, Beispiele, PDF-Text), Regel ohne KI, Haiku
//
// auswahl.json: [{ "soll": "geschaeftlich"|"privat"|"anteilig"|"kein-beleg", "messageId": "<…>" } | { "soll": …, "suche": "gmail-suche", "nimm": 0 }]
// KV_APP: Ordner mit dem zu testenden Klarbuch-Code (Standard: der Live-Code). Haiku läuft immer mit dem Live-Code.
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
const NEW = process.env.KV_APP || APP;
const imp = f => import(path.join(APP, f)), impNew = f => import(path.join(NEW, f));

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

function liveDb() {
  const id = JSON.parse(fs.readFileSync(path.join(LIVE, 'current.json'), 'utf8')).id;
  return path.join(LIVE, 'states', id, 'klarbuch.sqlite');
}
async function sqlRo(sql) { const { execFileSync } = await import('node:child_process'); return JSON.parse(execFileSync('sqlite3', ['-json', 'file:' + liveDb() + '?mode=ro', sql], { encoding: 'utf8', maxBuffer: 64 << 20 }) || '[]'); }

async function sammeln(auswahlFile) {
  const { parseMail } = await imp('local-mail-receipts.mjs');
  const { pdfText, pdfPart } = await impNew('local-mail-rules.mjs');
  // Gmail-Adresse nur lesend aus der Live-Datenbank (sqlite3 im Nur-Lese-Modus, keine Migrationen, kein Schreiben)
  const user = JSON.parse((await sqlRo("SELECT value FROM settings WHERE key='mail-receipts/config'"))[0]?.value || '{}').user;
  const pass = (await vault('mail-receipts').get('app-password'))?.replace(/\s+/g, '');
  if (!user || !pass) throw Error('Gmail-Zugang nicht gefunden.');
  const auswahl = JSON.parse(fs.readFileSync(auswahlFile, 'utf8'));
  const c = imap(); await c.ready(); await c.login(user, pass);
  try { await c.select('[Gmail]/All Mail'); } catch { await c.select('[Gmail]/Alle Nachrichten'); }
  const faelle = [];
  for (const a of auswahl) {
    const raw = a.messageId ? 'rfc822msgid:' + a.messageId.replace(/^<|>$/g, '') : a.suche;
    const uids = await c.search(raw);
    const uid = uids.at(-1 - (a.nimm || 0));
    if (!uid) { console.log('nicht gefunden:', a.messageId || a.suche); continue; }
    const mail = parseMail(await c.fetch(uid));
    if (faelle.some(f => f.messageId === mail.messageId)) { console.log('doppelt:', mail.subject); continue; }
    const pdf = pdfPart(mail), anhang = pdf ? await pdfText(pdf.data) : '';
    faelle.push({ nr: faelle.length + 1, soll: a.soll, messageId: mail.messageId, datum: mail.date, payload: payloadOf(mail), anhang });
    console.log(String(faelle.length).padStart(2), a.soll.padEnd(13), clip(mail.from, 40).padEnd(40), clip(mail.subject, 60), anhang ? '[PDF ' + anhang.length + ']' : '');
  }
  await c.close();
  fs.mkdirSync(OUT, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(OUT, 'stichprobe.json'), JSON.stringify(faelle, null, 2), { mode: 0o600 });
  console.log(faelle.length + ' Fälle in ' + path.join(OUT, 'stichprobe.json'));
}

async function lauf() {
  const { OPENROUTER_DECISIONS, JEV_MODEL, decisionBody, readAnswers, ownerRules } = await impNew('local-ai-stage.mjs');
  const { deriveRules, ruleFor, examplesFrom, ARTS } = await impNew('local-mail-rules.mjs');
  const { createAssist, anthropicJson } = await imp('local-ai-assist.mjs');
  const { costOf } = await imp('local-ai-usage.mjs');
  const { createStore } = await imp('local-storage.mjs');
  const faelle = JSON.parse(fs.readFileSync(path.join(OUT, 'stichprobe.json'), 'utf8'));
  const orKey = await vault('vorstufe').get('api-key'), antKey = await vault('receipt-ai').get('anthropic');
  if (!orKey || !antKey) throw Error('Schlüssel für OpenRouter oder Anthropic fehlt.');

  // Lernbasis: geklärte Mail-Belege aus Live (nur gelesen), ohne die Testfälle selbst.
  const rows = (await sqlRo(`SELECT d.status, json_extract(d.origin,'$.from') AS von, json_extract(d.origin,'$.subject') AS betreff, json_extract(d.origin,'$.messageId') AS messageId, e.note
    FROM receipt_drafts d LEFT JOIN entries e ON e.id = d.entry_id WHERE json_extract(d.origin,'$.kind')='mail' AND d.status IN ('accepted','private') ORDER BY d.created`))
    .map(r => { const share = Number(String(r.note || '').match(/davon (\d+) ?% geschäftlich/)?.[1] ?? 100); return { ...r, art: r.status === 'private' ? 'privat' : share < 100 ? 'anteilig' : 'geschaeftlich' }; });
  const exclude = new Set(faelle.map(f => f.messageId));
  const rules = deriveRules(rows, { exclude }), examples = examplesFrom(rows, { exclude, perArt: 3 }), ownerText = ownerRules();
  console.log('Lernbasis:', rows.length, 'Belege,', rules.size, 'Absender-Regeln,', examples.length, 'Beispiele');

  async function jev(f, nachher) {
    const payload = nachher && f.anhang ? { ...f.payload, anhang: f.anhang } : f.payload;
    const body = decisionBody({ model: JEV_MODEL, payload, art: true, ...(nachher ? { rules: ownerText, examples } : {}) });
    const t = Date.now();
    const r = await fetch(OPENROUTER_DECISIONS, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + orKey, 'X-Title': 'Klarbuch Test 2' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const d = await r.json().catch(() => ({}));
    try { return { ...readAnswers(d), input: d.usage?.input_tokens || d.usage?.prompt_tokens || 0, ms: Date.now() - t }; }
    catch (e) { return { p: null, art: null, usd: Number(d.usage?.cost) || 0, ms: Date.now() - t, error: (r.ok ? '' : 'HTTP ' + r.status + ' ') + e.message }; }
  }
  const V = { vorher: [], nachher: [] }, ms = {};
  for (const k of ['vorher', 'nachher']) { const t = Date.now(); for (const f of faelle) V[k].push(await jev(f, k === 'nachher')); ms[k] = Date.now() - t; }
  const regel = faelle.map(f => ruleFor(rules, f.payload.von, f.payload.betreff));

  // ---- Haiku wie live (Live-Code, Vorspann im Zwischenspeicher), nacheinander. Verbrauch nur hier gezählt.
  const store = createStore(APP, TEST2);
  const calls = [];
  const meter = (feature, model, u) => calls.push({ feature, model, input: u?.input_tokens || 0, cacheWrite: u?.cache_creation_input_tokens || 0, cacheRead: u?.cache_read_input_tokens || 0, output: u?.output_tokens || 0 });
  const assist = createAssist({ store, apiKey: async () => antKey, meter });
  const ai = anthropicJson({ apiKey: antKey, meter });
  const ART_SCHEMA = { type: 'object', properties: { art: { type: 'string', enum: ARTS }, grund: { type: 'string' } }, required: ['art', 'grund'], additionalProperties: false };
  const haiku = faelle.map(f => ({ nr: f.nr }));
  let t0 = Date.now();
  for (const [i, f] of faelle.entries()) {
    const mail = { from: f.payload.von, subject: f.payload.betreff, parts: [{ type: 'text/plain', data: new TextEncoder().encode(f.payload.text) }] };
    const v = await assist.mailPrefilter(mail); haiku[i].beleg = v.receipt !== false;
  }
  for (const [i, f] of faelle.entries()) {
    if (f.soll === 'kein-beleg') continue;
    try {
      const { data } = await ai({ feature: 'vergleich-art', system: 'Du bekommst eine E-Mail mit einem Beleg an Mark (bei Bedarf mit dem Text des PDF-Anhangs). Ordne die Ausgabe nach seinen Regeln ein: geschaeftlich (voll Betriebsausgabe), privat oder anteilig (gemischt genutzt, nur ein Teil geschäftlich). Begründung in höchstens 12 Wörtern.', payload: f.anhang ? { ...f.payload, anhang: f.anhang } : f.payload, schema: ART_SCHEMA, maxTokens: 400 });
      haiku[i].art = data.art;
    } catch (e) { haiku[i].art = null; console.log('Haiku-Fehler Fall', f.nr, e.message); }
  }
  ms.haiku = Date.now() - t0;
  store.sqlite.close?.();

  // ---- Auswertung ----
  const sum = (a, k) => a.reduce((s, x) => s + (Number(x[k]) || 0), 0);
  const isB = f => f.soll !== 'kein-beleg', beleg = faelle.filter(isB);
  const kombi = faelle.map((f, i) => regel[i] ? { p: 1, art: regel[i].art, regel: true } : V.nachher[i]);
  const score = list => ({
    beleg: faelle.filter((f, i) => list[i].p != null && (list[i].p >= 0.5) === isB(f)).length,
    art: faelle.filter((f, i) => isB(f) && list[i].art === f.soll).length,
    art2: faelle.filter((f, i) => isB(f) && list[i].art && (list[i].art === 'privat') === (f.soll === 'privat')).length
  });
  const hList = haiku.map(h => ({ p: h.beleg ? 1 : 0, art: h.art }));
  const tok = { input: sum(calls, 'input'), cacheWrite: sum(calls, 'cacheWrite'), cacheRead: sum(calls, 'cacheRead'), output: sum(calls, 'output') };
  const haikuUsd = calls.reduce((s, c) => s + costOf(c.model, c), 0);
  const res = {
    am: new Date().toISOString(), n: faelle.length, nBeleg: beleg.length, regeln: rules.size, regelTreffer: regel.filter(Boolean).length,
    regelRichtig: faelle.filter((f, i) => regel[i] && regel[i].art === f.soll).length,
    vorher: { ...score(V.vorher), usd: sum(V.vorher, 'usd'), ms: ms.vorher, fehler: V.vorher.filter(x => x.error).length },
    nachher: { ...score(V.nachher), usd: sum(V.nachher, 'usd'), ms: ms.nachher, fehler: V.nachher.filter(x => x.error).length },
    kombi: { ...score(kombi), usd: faelle.reduce((s, f, i) => s + (regel[i] ? 0 : V.nachher[i].usd), 0) },
    haiku: { ...score(hList), usd: haikuUsd, ms: ms.haiku, ...tok, calls: calls.length },
    rows: faelle.map((f, i) => ({ nr: f.nr, soll: f.soll, von: f.payload.von, betreff: f.payload.betreff, pdf: !!f.anhang, vorher: V.vorher[i], nachher: V.nachher[i], regel: regel[i], haiku: haiku[i] }))
  };
  fs.writeFileSync(path.join(OUT, 'ergebnis.json'), JSON.stringify(res, null, 2), { mode: 0o600 });

  const pct = (a, b) => `${a}/${b} (${b ? Math.round(a / b * 100) : 0} %)`;
  const cell = (j, f) => j.p == null ? 'Fehler' : `${j.p >= 0.5 ? 'ja' : 'nein'} ${Math.round(j.p * 100)}${(j.p >= 0.5) !== isB(f) ? ' ✗' : ''}`;
  const artCell = (a, f, c) => !isB(f) ? '–' : (a || '–') + (c != null ? ' ' + Math.round(c * 100) : '') + (a !== f.soll ? ' ✗' : '');
  const md = [
    '# KI-Vergleich 2: Jev mit Marks Regeln – ' + res.am.slice(0, 10), '',
    `${res.n} echte Mails (${res.nBeleg} Belege, ${res.n - res.nBeleg} ohne Beleg), nur gelesen, gelaufen in Testumgebung 2. Jev vorher = wie live (nur die Mail). Jev nachher = mit Marks Regeln, ${examples.length} geklärten Beispielen und PDF-Text. Regel = bekannter Absender ohne KI (gelernt aus ${rows.length} geklärten Mail-Belegen, Testfälle ausgeschlossen). Haiku = Live-Code.`, '',
    '| | Jev vorher | Jev nachher | Regel + Jev nachher | Haiku |', '|---|---|---|---|---|',
    `| Beleg ja/nein | ${pct(res.vorher.beleg, res.n)} | ${pct(res.nachher.beleg, res.n)} | ${pct(res.kombi.beleg, res.n)} | ${pct(res.haiku.beleg, res.n)} |`,
    `| Einordnung genau (geschäftlich/privat/anteilig) | ${pct(res.vorher.art, res.nBeleg)} | ${pct(res.nachher.art, res.nBeleg)} | ${pct(res.kombi.art, res.nBeleg)} | ${pct(res.haiku.art, res.nBeleg)} |`,
    `| nur privat gegen nicht privat | ${pct(res.vorher.art2, res.nBeleg)} | ${pct(res.nachher.art2, res.nBeleg)} | ${pct(res.kombi.art2, res.nBeleg)} | ${pct(res.haiku.art2, res.nBeleg)} |`,
    `| Kosten | ${res.vorher.usd.toFixed(5)} $ | ${res.nachher.usd.toFixed(5)} $ | ${res.kombi.usd.toFixed(5)} $ | ${res.haiku.usd.toFixed(5)} $ |`,
    `| Laufzeit | ${(ms.vorher / 1000).toFixed(1)} s | ${(ms.nachher / 1000).toFixed(1)} s | – | ${(ms.haiku / 1000).toFixed(1)} s |`, '',
    `Per Regel ohne KI entschieden: ${pct(res.regelTreffer, res.nBeleg)} der Belege (${res.regelTreffer} Treffer, davon ${res.regelRichtig} richtig eingeordnet). Absender-Regeln in der Lernbasis: ${rules.size}.`, '',
    `Haiku: ${calls.length} Aufrufe, neu ${tok.input}, geschrieben ${tok.cacheWrite}, aus dem Zwischenspeicher ${tok.cacheRead} (${Math.round(tok.cacheRead / Math.max(1, tok.input + tok.cacheWrite + tok.cacheRead) * 100)} %), Ausgabe ${tok.output}.`, '',
    '## Alle Fälle (Jev: Beleg-Wahrscheinlichkeit in %, Einordnung mit Sicherheit in %)', '',
    '| # | Soll | Absender | Betreff | PDF | Jev vorher | Jev nachher | Regel | Haiku |', '|---|---|---|---|---|---|---|---|---|',
    ...res.rows.map((r, i) => { const f = faelle[i]; return `| ${r.nr} | ${r.soll} | ${clip(r.von, 34).replace(/\|/g, '/')} | ${clip(r.betreff, 50).replace(/\|/g, '/')} | ${r.pdf ? 'ja' : ''} | ${cell(r.vorher, f)} · ${artCell(r.vorher.art, f, r.vorher.artConfidence)} | ${cell(r.nachher, f)} · ${artCell(r.nachher.art, f, r.nachher.artConfidence)} | ${r.regel ? r.regel.art + (r.regel.art !== r.soll ? ' ✗' : '') : ''} | ${r.haiku.beleg ? 'ja' : 'nein'}${r.haiku.beleg !== isB(f) ? ' ✗' : ''} · ${artCell(r.haiku.art, f)} |`; }),
    ''
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'bericht.md'), md, { mode: 0o600 });
  console.log(md);
}

const [mode, arg] = process.argv.slice(2);
if (mode === 'sammeln') await sammeln(arg);
else if (mode === 'lauf') await lauf();
else { console.log('Aufruf: node scripts/ki-vergleich.mjs sammeln <auswahl.json> | lauf'); process.exit(1); }
process.exit(0);
