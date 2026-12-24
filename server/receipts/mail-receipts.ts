// @ts-nocheck
// Belege per E-Mail: Klarbuch holt Rechnungen aus einem Gmail-Label (IMAP, App-Passwort) ab. Auf Wunsch
// sieht es zusätzlich den ganzen Posteingang durch: erst ein billiger Filter ohne KI (Betreff, Absender,
// Anhangnamen), dann wie beim Label der Haiku-Vorfilter für Mails ohne Beleg-Anhang.
// Jede Rechnung geht durch das normale KI-Einlesen. Passt sie eindeutig zu einer Buchung ohne Beleg
// (meist aus dem Bankabgleich), hängt Klarbuch die Datei dort an. Sonst bleibt sie als Entwurf unter
// Belege → Einlesen liegen. E-Mails werden nur gelesen, nie verändert oder gelöscht (BODY.PEEK).
// Das App-Passwort liegt nur im Zugangsspeicher und wird nie an den Browser zurückgegeben.
import tls from 'node:tls';
import { json, fail } from '../app/common.ts';
import { secretVault, settingsStore } from '../store/secrets.ts';
import { runtimeState, splitSettings } from '../app/runtime.ts';

const MAX_BYTES = 10 * 1024 * 1024, MAX_PER_RUN = 25, MAX_INBOX_PER_RUN = 150, INBOX_SINCE = '2026-12-01', EVERY = 6 * 60 * 60 * 1000, OPEN_GAP = 5 * 60 * 1000; // von allein alle 6 Stunden; beim Öffnen der App frühestens 5 Minuten nach dem letzten Abruf

// ---------- IMAP (nur das Nötigste: LOGIN, SELECT, UID SEARCH, UID FETCH BODY.PEEK[]) ----------
export function imapClient({ host, port = 993, connect = () => tls.connect({ host, port, servername: host }), timeout = 60000 }) {
  let sock, buf = Buffer.alloc(0), waiters = [], tagNo = 0, closed = false, error = null;
  const pump = () => { const w = waiters[0]; if (w && w.check()) { waiters.shift(); pump(); } };
  const onData = d => { buf = Buffer.concat([buf, d]); pump(); };
  // Liest eine logische Antwortzeile inkl. Literale {n}; gibt {text, literals} zurück oder null.
  const takeLine = () => {
    let pos = 0, text = '', literals = [];
    for (;;) {
      const nl = buf.indexOf('\r\n', pos); if (nl < 0) return null;
      const line = buf.subarray(pos, nl).toString('latin1'); const m = line.match(/\{(\d+)\}$/);
      if (!m) { text += line; buf = buf.subarray(nl + 2); return { text, literals }; }
      const n = Number(m[1]), start = nl + 2; if (buf.length < start + n) return null;
      text += line; literals.push(Buffer.from(buf.subarray(start, start + n))); pos = start + n;
      if (n > MAX_BYTES * 3) throw Error('E-Mail zu groß.');
    }
  };
  const read = (until) => new Promise((resolve, reject) => {
    const lines = [], t = setTimeout(() => { reject(Error('Der Mailserver antwortet nicht.')); sock?.destroy(); }, timeout);
    waiters.push({ check() {
      if (error || closed) { clearTimeout(t); reject(error || Error('Verbindung zum Mailserver getrennt.')); return true; }
      for (;;) { let l; try { l = takeLine(); } catch (e) { clearTimeout(t); reject(e); return true; } if (!l) return false; lines.push(l); if (until(l.text)) { clearTimeout(t); resolve(lines); return true; } }
    } });
    pump();
  });
  const quote = s => '"' + String(s).replace(/[\\"]/g, c => '\\' + c) + '"';
  async function cmd(text) {
    const tag = 'K' + (++tagNo); sock.write(tag + ' ' + text + '\r\n');
    const lines = await read(l => l.startsWith(tag + ' '));
    const last = lines.at(-1).text.slice(tag.length + 1);
    if (!/^OK/i.test(last)) throw Object.assign(Error(last.replace(/^(NO|BAD)\s*/i, '').replace(/^\[[^\]]*\]\s*/, '') || 'Mailserver-Fehler'), { imap: last });
    return lines;
  }
  return {
    async open() {
      sock = connect(); sock.on('data', onData); sock.on('error', e => { error = e; pump(); }); sock.on('close', () => { closed = true; pump(); });
      const [greet] = await read(() => true); if (!/^\* OK/i.test(greet.text)) throw Error('Unerwartete Antwort des Mailservers.');
    },
    login: (user, pass) => cmd('LOGIN ' + quote(user) + ' ' + quote(pass)),
    async select(folder) { if (!/^[\x20-\x7e]+$/.test(folder)) fail('Der Label-Name darf nur einfache Zeichen enthalten (keine Umlaute).'); const lines = await cmd('SELECT ' + quote(folder)); const v = lines.map(l => l.text.match(/UIDVALIDITY (\d+)/i)).find(Boolean); return { uidValidity: v ? Number(v[1]) : 0 }; },
    async search(fromUid) { const lines = await cmd('UID SEARCH UID ' + fromUid + ':*'); return lines.flatMap(l => /^\* SEARCH/i.test(l.text) ? l.text.replace(/^\* SEARCH\s*/i, '').split(/\s+/).filter(Boolean).map(Number) : []).filter(n => n >= fromUid).sort((a, b) => a - b); },
    async fetch(uid) { const lines = await cmd('UID FETCH ' + uid + ' (BODY.PEEK[])'); const l = lines.find(x => x.literals.length); return l ? l.literals[0] : null; },
    // Nur die Kopfzeilen (für den billigen Vorfilter im Posteingang).
    async fetchHeader(uid) { const lines = await cmd('UID FETCH ' + uid + ' (BODY.PEEK[HEADER])'); const l = lines.find(x => x.literals.length); return l ? l.literals[0] : null; },
    // Alle UIDs ab einem Tag (Startpunkt beim ersten Durchsuchen des Posteingangs, nicht rückwirkend alles).
    async searchSince(isoDay) { const [y, m, d] = isoDay.split('-').map(Number); const lines = await cmd('UID SEARCH SINCE ' + d + '-' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1] + '-' + y); return lines.flatMap(l => /^\* SEARCH/i.test(l.text) ? l.text.replace(/^\* SEARCH\s*/i, '').split(/\s+/).filter(Boolean).map(Number) : []).sort((a, b) => a - b); },
    async close() { try { await cmd('LOGOUT'); } catch {} sock?.destroy(); }
  };
}

// ---------- MIME ----------
const decodeWords = s => String(s || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, txt) => {
  const bytes = /b/i.test(enc) ? Buffer.from(txt, 'base64') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  return text(bytes, cs);
});
function text(bytes, charset = 'utf-8') { try { return new TextDecoder(String(charset).toLowerCase().replace(/^(us-)?ascii$/, 'utf-8')).decode(bytes); } catch { return Buffer.from(bytes).toString('latin1'); } }
function headers(raw) {
  const out = {}; for (const line of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) out[line.slice(0, i).trim().toLowerCase()] ??= line.slice(i + 1).trim(); }
  return out;
}
function param(value, name) {
  const star = String(value || '').match(new RegExp(name + '\\*0?\\*?=([^;]+)', 'i'));
  if (star) { const parts = [...String(value).matchAll(new RegExp(name + '\\*(\\d+)\\*?=("?)([^;"]*)\\2', 'gi'))]; const joined = parts.length ? parts.map(p => p[3]).join('') : star[1].replace(/^"|"$/g, ''); const m = joined.match(/^([^']*)'[^']*'(.*)$/); if (m) return text(Buffer.from(m[2].replace(/%([0-9A-Fa-f]{2})/g, (x, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'), m[1] || 'utf-8'); return joined; }
  const m = String(value || '').match(new RegExp('(?:^|;)\\s*' + name + '\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))', 'i'));
  return m ? decodeWords((m[1] ?? m[2]).replace(/\\(.)/g, '$1')) : '';
}
function body(bytes, enc) {
  enc = String(enc || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(Buffer.from(bytes).toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') { const s = Buffer.from(bytes).toString('latin1').replace(/=\r?\n/g, ''); return Buffer.from(s.replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'); }
  return Buffer.from(bytes);
}
export function parseMail(raw, depth = 0) {
  const buf = Buffer.from(raw), sep = buf.indexOf('\r\n\r\n') >= 0 ? buf.indexOf('\r\n\r\n') : buf.indexOf('\n\n'), gap = buf[sep] === 13 ? 4 : 2;
  const h = headers(sep < 0 ? buf.toString('latin1') : buf.subarray(0, sep).toString('latin1')), content = sep < 0 ? Buffer.alloc(0) : buf.subarray(sep + gap);
  const type = (h['content-type'] || 'text/plain').split(';')[0].trim().toLowerCase();
  const mail = { subject: decodeWords(h.subject), from: decodeWords(h.from), date: h.date || '', messageId: h['message-id'] || '', listUnsubscribe: !!h['list-unsubscribe'], contentType: type, parts: [] };
  if (type.startsWith('multipart/') && depth < 8) {
    const b = param(h['content-type'], 'boundary'); if (!b) return mail;
    const marker = Buffer.from('--' + b); let i = content.indexOf(marker);
    while (i >= 0) {
      const start = content.indexOf('\n', i) + 1; if (start <= 0) break;
      const next = content.indexOf(marker, start); if (next < 0) break;
      let end = next; if (content[end - 1] === 10) end--; if (content[end - 1] === 13) end--;
      mail.parts.push(...parseMail(content.subarray(start, end), depth + 1).parts);
      if (content.subarray(next + marker.length, next + marker.length + 2).toString() === '--') break; i = next;
    }
    return mail;
  }
  if (type === 'message/rfc822' && depth < 8) { const inner = parseMail(body(content, h['content-transfer-encoding']), depth + 1); mail.parts.push(...inner.parts); return mail; }
  const name = param(h['content-disposition'], 'filename') || param(h['content-type'], 'name');
  const data = body(content, h['content-transfer-encoding']);
  mail.parts.push({ type, name, disposition: (h['content-disposition'] || '').split(';')[0].trim().toLowerCase(), charset: param(h['content-type'], 'charset') || 'utf-8', data });
  return mail;
}

// Welche Teile einer Mail als Beleg taugen. Ohne Anhang wird der Mailtext selbst zum Beleg.
export function receiptFiles(mail) {
  const ext = n => String(n || '').split('.').pop().toLowerCase();
  const files = [];
  for (const p of mail.parts) {
    if (p.data.length > MAX_BYTES || p.data.length < 200) continue;
    const e = ext(p.name);
    if ((p.type === 'application/pdf' || e === 'pdf') && p.data.subarray(0, 5).toString() === '%PDF-') files.push({ name: p.name || 'Rechnung.pdf', type: 'application/pdf', bytes: p.data });
    else if ((p.type === 'application/xml' || p.type === 'text/xml' || e === 'xml') && /<(?:[\w.-]+:)?(?:Invoice|CrossIndustryInvoice)[\s>]/.test(text(p.data))) files.push({ name: p.name || 'E-Rechnung.xml', type: 'application/xml', bytes: p.data });
    else if (p.disposition === 'attachment' && /^image\/(jpeg|png)$/.test(p.type) && p.data.length > 20000) files.push({ name: p.name || 'Beleg.' + (p.type === 'image/png' ? 'png' : 'jpg'), type: p.type, bytes: p.data });
  }
  if (files.length) return files;
  const html = mail.parts.find(p => p.type === 'text/html' && p.disposition !== 'attachment'), plain = mail.parts.find(p => p.type === 'text/plain' && p.disposition !== 'attachment');
  if (!html && !plain) return [];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const head = `<div style="font:12px system-ui,sans-serif;color:#555;border-bottom:1px solid #ccc;padding:0 0 8px;margin:0 0 12px">E-Mail-Beleg · Von: ${esc(mail.from)} · Betreff: ${esc(mail.subject)} · ${esc(mail.date)}</div>`;
  const inner = html ? text(html.data, html.charset).replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<img\b[^>]*>/gi, '').replace(/<head\b[\s\S]*?<\/head>/i, '') : '<pre style="white-space:pre-wrap;font:13px system-ui,sans-serif">' + esc(text(plain.data, plain.charset)) + '</pre>';
  return [{ name: (mail.subject || 'E-Mail-Beleg').replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80) + '.pdf', type: 'text/html', html: '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:24px">' + head + inner + '</body></html>' }];
}

// ---------- Billiger Vorfilter für den Posteingang (ohne KI) ----------
// Starke Begriffe: fast immer ein Beleg. Schwache Begriffe (Bestellung, Zahlung …) nur, wenn die Mail kein
// Newsletter ist (kein List-Unsubscribe) oder einen Anhang hat.
const STRONG = /rechnung|invoice|receipt|quittung|kassenbon|kaufbeleg|\bbeleg|abrechnung|lastschrift|abbuchung|im internet bereit|zahlungsbest[aä]tigung|zahlungseingang|payment (?:confirmation|received|has been received)|faktura|factura/i;
const WEAK = /bestellung|\border\b|zahlung|payment|purchase|kauf\b/i;
const hasAttachments = head => /^multipart\/(mixed|related|report)/.test(head.contentType || '');
// Kopfzeilen → 'skip' (gar nicht laden) oder 'fetch' (ganz laden und Anhänge ansehen).
export function inboxHeaderCheck(head, ignoreFrom = []) {
  const from = String(head.from || '').toLowerCase();
  if (ignoreFrom.some(x => x && from.includes(String(x).toLowerCase()))) return 'skip';
  const words = head.subject + ' ' + head.from;
  if (STRONG.test(words)) return 'fetch';
  if (WEAK.test(words) && (!head.listUnsubscribe || hasAttachments(head))) return 'fetch';
  return hasAttachments(head) ? 'fetch' : 'skip';
}
// Nach dem Laden: Betreff/Absender mit Rechnungsbegriff oder ein Anhang, dessen Name nach Beleg klingt.
export function inboxMailCheck(mail, files) {
  const words = mail.subject + ' ' + mail.from;
  if (STRONG.test(words) || (WEAK.test(words) && (!mail.listUnsubscribe || files.some(f => !f.html)))) return true;
  return files.some(f => !f.html && (STRONG.test(f.name) || WEAK.test(f.name) || /^(re|rg|inv)[-_ ]?\d/i.test(f.name)));
}

export function createMailReceipts({ store, receiptAi, renderPdf, workDir, vault = secretVault(store.dataRoot, 'mail-receipts'), imapFactory = imapClient, environment = { testing: false }, prefilter = null, observe = null }) {
  const settings = settingsStore(store), KEY = 'mail-receipts/config';
  // lastRun/lastError/lastResult sind Laufzeit-Zustand (Datei), damit ein Abruf ohne neue Mails keine Sicherung auslöst.
  const state = splitSettings({ settings, key: KEY, runtime: runtimeState(store.dataRoot, 'mail-receipts'), volatile: ['lastRun', 'lastError', 'lastResult', 'inboxResult', 'inboxUid', 'inboxValidity'] });
  // Posteingang-Stand (inboxUid) ändert sich bei fast jedem Abruf und steht deshalb in der Laufzeit-Datei, nicht in der DB.
  // Doppelt eingelesen wird trotzdem nichts: Mails, deren Message-ID schon bei einem Entwurf steht, werden übersprungen.
  const knownIds = () => { try { return new Set(store.sqlite.prepare("SELECT json_extract(origin,'$.messageId') id FROM receipt_drafts WHERE origin IS NOT NULL").all().map(r => r.id).filter(Boolean)); } catch { return new Set(); } };
  const config = () => ({ host: 'imap.gmail.com', folder: 'Klarbuch', user: '', enabled: false, lastUid: 0, uidValidity: 0, inbox: false, inboxUid: 0, inboxValidity: 0, ignoreFrom: [], ...state.read() });
  const save = state.save;
  let running = null;
  // Posteingang durchsehen: Kopfzeilen → billiger Filter → ganze Mail → (ohne Beleg-Anhang) Haiku → Einlesen.
  // Ist das Haiku-Tageslimit erreicht, bleibt die Mail liegen und kommt beim nächsten Abruf (nächster Tag) dran.
  async function scanInbox(client, c, reason) {
    const r = { checked: 0, cheapSkipped: 0, known: 0, fetched: 0, notReceipt: 0, haiku: 0, aiSkipped: 0, imported: 0, postponed: false, reason, skippedList: [] };
    const { uidValidity } = await client.select('INBOX');
    let from = c.inboxValidity === uidValidity ? c.inboxUid : 0;
    const uids = from ? await client.search(from + 1) : await client.searchSince(c.inboxSince || INBOX_SINCE);
    const known = knownIds();
    for (const u of uids.slice(0, MAX_INBOX_PER_RUN)) {
      const rawHead = await client.fetchHeader(u); r.checked++;
      const head = rawHead ? parseMail(rawHead) : null;
      if (!head || (head.messageId && known.has(head.messageId))) { if (head) r.known++; save({ inboxUid: u, inboxValidity: uidValidity }); continue; }
      if (inboxHeaderCheck(head, c.ignoreFrom || []) === 'skip') { r.cheapSkipped++; save({ inboxUid: u, inboxValidity: uidValidity }); continue; }
      const raw = await client.fetch(u); r.fetched++;
      const mail = raw ? parseMail(raw) : null;
      const files = mail ? receiptFiles(mail) : [];
      if (!mail || !files.length || !inboxMailCheck(mail, files)) { r.notReceipt++; save({ inboxUid: u, inboxValidity: uidValidity }); continue; }
      if (observe) Promise.resolve().then(() => observe(mail)).catch(() => {});
      if (prefilter && files.every(f => f.html)) {
        const v = await prefilter(mail).catch(() => ({ receipt: true }));
        if (v.later) { r.postponed = true; break; }
        r.haiku++;
        if (!v.receipt) { r.aiSkipped++; if (r.skippedList.length < 10) r.skippedList.push({ from: mail.from.slice(0, 120), subject: mail.subject.slice(0, 160), reason: v.reason || '' }); save({ inboxUid: u, inboxValidity: uidValidity }); continue; }
      }
      for (const f of files) {
        const file = f.html ? { name: f.name, type: 'application/pdf', bytes: await renderPdf(f.html, workDir) } : f;
        if (receiptAi.ingest({ bytes: file.bytes, name: file.name, type: file.type, origin: { kind: 'mail', via: 'posteingang', from: mail.from.slice(0, 160), subject: mail.subject.slice(0, 200), date: mail.date.slice(0, 60), messageId: mail.messageId.slice(0, 200) } })) r.imported++;
      }
      if (mail.messageId) known.add(mail.messageId);
      save({ inboxUid: u, inboxValidity: uidValidity });
    }
    if (!uids.length && !from) save({ inboxValidity: uidValidity });
    if (!r.skippedList.length) delete r.skippedList;
    return r;
  }
  async function run(reason = 'automatisch') {
    if (running) return running;
    running = (async () => {
      const c = config(), pass = await vault.get('app-password');
      if (!c.enabled || !c.user || !pass) return { skipped: true };
      const client = imapFactory({ host: c.host });
      let imported = 0, mails = 0, uid = c.lastUid; const skipped = [];
      try {
        await client.open(); await client.login(c.user, pass.replace(/\s+/g, ''));
        const { uidValidity } = await client.select(c.folder);
        if (uidValidity !== c.uidValidity) uid = 0; // Label neu angelegt: alles darin einmal ansehen
        const uids = (await client.search(uid + 1)).slice(0, MAX_PER_RUN);
        for (const u of uids) {
          const raw = await client.fetch(u); uid = u; if (!raw) continue;
          const mail = parseMail(raw); mails++;
          // Nebenbei: Hinweise auf neue oder gekündigte Abos für den Bereich Finanzen. Läuft im Hintergrund und hält den Beleg-Abruf nie auf.
          if (observe) Promise.resolve().then(() => observe(mail)).catch(() => {});
          const files = receiptFiles(mail);
          // Mails ohne Beleg-Anhang (nur Text) erst kurz von Haiku prüfen lassen: Werbung und Versandinfos nicht einlesen.
          if (prefilter && files.length && files.every(f => f.html)) {
            const v = await prefilter(mail).catch(() => ({ receipt: true }));
            if (!v.later && !v.receipt) { skipped.push({ from: mail.from.slice(0, 120), subject: mail.subject.slice(0, 160), reason: v.reason || '' }); save({ lastUid: uid, uidValidity }); continue; }
          }
          for (const f of files) {
            const file = f.html ? { name: f.name, type: 'application/pdf', bytes: await renderPdf(f.html, workDir) } : f;
            if (receiptAi.ingest({ bytes: file.bytes, name: file.name, type: file.type, origin: { kind: 'mail', from: mail.from.slice(0, 160), subject: mail.subject.slice(0, 200), date: mail.date.slice(0, 60), messageId: mail.messageId.slice(0, 200) } })) imported++;
          }
          save({ lastUid: uid, uidValidity });
        }
        const inboxResult = c.inbox ? await scanInbox(client, c, reason) : null;
        save({ lastUid: uid, uidValidity, lastRun: new Date().toISOString(), lastError: null, lastResult: { mails, imported, reason, ...(skipped.length ? { skipped: skipped.length, skippedList: skipped.slice(0, 10) } : {}) }, ...(inboxResult ? { inboxResult } : {}) });
        return { mails, imported, ...(skipped.length ? { skipped: skipped.length } : {}), ...(inboxResult ? { inbox: inboxResult } : {}) };
      } catch (e) {
        const msg = /AUTHENTICATIONFAILED|Invalid credentials|LOGIN/i.test(e.imap || e.message) ? 'Gmail hat die Anmeldung abgelehnt. Bitte App-Passwort und Adresse prüfen.' : /NONEXISTENT|Unknown Mailbox|doesn.t exist/i.test(e.imap || e.message) ? 'Das Label „' + c.folder + '“ gibt es in Gmail noch nicht.' : e.message;
        save({ lastRun: new Date().toISOString(), lastError: msg }); return { error: msg };
      } finally { await client.close().catch(() => {}); }
    })().finally(() => { running = null; });
    return running;
  }
  const due = () => { const c = config(); return c.enabled && (!c.lastRun || Date.now() - Date.parse(c.lastRun) > EVERY); };
  async function status() {
    const c = config();
    return { user: c.user, folder: c.folder, enabled: c.enabled, passwordStored: !!(await vault.get('app-password')), lastRun: c.lastRun || null, lastError: c.lastError || null, lastResult: c.lastResult || null, inbox: !!c.inbox, ignoreFrom: c.ignoreFrom || [], inboxResult: c.inboxResult || null, running: !!running, everyMinutes: EVERY / 60000 };
  }
  async function route(request) {
    const u = new URL(request.url), p = u.pathname, m = request.method;
    if (!p.startsWith('/api/local/mail-receipts')) return null;
    if (p === '/api/local/mail-receipts' && m === 'GET') return json(await status());
    if (m !== 'POST' || request.headers.get('Origin') !== u.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (p === '/api/local/mail-receipts/settings') {
      const b = await request.json(), patch = {};
      if (b.user !== undefined) { const s = String(b.user).trim().toLowerCase(); if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('Bitte eine gültige E-Mail-Adresse eintragen.'); if (s !== config().user) Object.assign(patch, { user: s, lastUid: 0, uidValidity: 0 }); }
      if (b.folder !== undefined) { const s = String(b.folder).trim(); if (!s || !/^[\x20-\x7e]{1,80}$/.test(s)) fail('Bitte einen Label-Namen ohne Umlaute eintragen.'); if (s !== config().folder) Object.assign(patch, { folder: s, lastUid: 0, uidValidity: 0 }); }
      if (b.enabled !== undefined) patch.enabled = b.enabled === true;
      if (b.inbox !== undefined) patch.inbox = b.inbox === true;
      if (b.ignoreFrom !== undefined) { if (!Array.isArray(b.ignoreFrom)) fail('Bitte eine Liste von Absendern angeben.'); patch.ignoreFrom = b.ignoreFrom.map(x => String(x).trim().toLowerCase()).filter(x => /^[\x21-\x7e]{3,80}$/.test(x)).slice(0, 30); }
      if (b.password !== undefined) { const s = String(b.password).replace(/\s+/g, ''); if (!/^[a-z]{16}$/i.test(s)) fail('Ein Google-App-Passwort hat 16 Buchstaben.'); await vault.set('app-password', s); patch.lastError = null; }
      save(patch); settings.audit('settings', 'mail-receipts', 'update', { user: config().user, folder: config().folder, enabled: config().enabled, inbox: config().inbox, ignoreFrom: config().ignoreFrom, passwordChanged: b.password !== undefined });
      return json(await status());
    }
    if (p === '/api/local/mail-receipts/run') { run('von Hand'); return json({ ok: true }); }
    fail('Unbekannte Funktion.', 404);
  }
  let timer = null;
  const start = () => { if (timer) return; timer = setInterval(() => { if (due()) run().catch(() => {}); }, 5 * 60000); timer.unref?.(); if (due()) run().catch(() => {}); };
  // Beim Öffnen der App: sofort nachsehen, aber nicht mehrfach kurz hintereinander.
  const refresh = () => { const c = config(); if (!c.enabled || running || (c.lastRun && Date.now() - Date.parse(c.lastRun) < OPEN_GAP)) return false; run('beim Öffnen').catch(() => {}); return true; };
  return { route, run, due, status, start, refresh };
}
