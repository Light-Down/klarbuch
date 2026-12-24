// @ts-nocheck
// Bekannte Absender ohne KI: Aus Marks bereits geklärten Mail-Belegen (gebucht oder privat abgelegt) leitet Klarbuch
// ab, wie ein Absender einzuordnen ist. Schlüssel ist die Absender-Domain, bei Zahlungsdiensten (PayPal, Stripe …)
// zusammen mit dem Empfänger aus dem Betreff („Zahlung an Hostinger“); ohne Empfänger gibt es dort keine Regel.
// Eine Regel gilt nur, wenn alle bisherigen Fälle gleich lagen und es mindestens drei waren; sonst entscheidet die KI.
// Außerdem: Text aus einem PDF-Anhang (pdftotext, falls vorhanden), damit „Rechnung im Anhang“-Mails Inhalt haben.
import { execFile } from 'node:child_process';

export const ARTS = ['geschaeftlich', 'privat', 'anteilig'];
export const ART_CRITERIA = {
  geschaeftlich: 'Betriebsausgabe, voll geschäftlich (z. B. Software, Hosting, Domains, Werkzeug für die Arbeit).',
  privat: 'Private Ausgabe, wird nicht gebucht (z. B. Lebensmittel, Kleidung, Energie für die Wohnung, Unterhaltung).',
  anteilig: 'Gemischt genutzt, nur ein Teil ist geschäftlich (z. B. Handy, Mobilfunk, Internet; Anteil laut Marks Regeln).'
};

const squash = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
export function senderDomain(from) {
  const m = String(from || '').toLowerCase().match(/@([a-z0-9.-]+)/);
  return m ? m[1].split('.').slice(-2).join('.') : '';
}
// Empfänger aus dem Betreff (Zahlungsdienste und Rechnungs-Versender wie Stripe nennen dort den Händler).
export function payee(subject) {
  const m = String(subject || '').match(/(?:zahlung an|einkauf bei|payment to|receipt from|rechnung von)\s+(.+?)(?:\s*#|\.\.\.|…|$)/i);
  return m ? squash(m[1]).split(' ').slice(0, 2).join(' ') : '';
}
// Zahlungsdienste und Plattformen sagen ohne Empfänger nichts über die Ausgabe (PayPal-Karte: Supermarkt wie Software).
const NEUTRAL = new Set(['paypal.de', 'paypal.com', 'stripe.com', 'link.com', 'apple.com', 'google.com', 'amazon.de', 'amazon.com']);
export const senderKey = (from, subject) => { const d = senderDomain(from), p = payee(subject); return !d || (NEUTRAL.has(d) && !p) ? '' : d + (p ? '|' + p : ''); };

// Geklärte Mail-Belege aus der Datenbank: privat abgelegt → privat; gebucht → geschäftlich oder anteilig (Notiz „davon N % geschäftlich“).
export function learnedMailRows(db) {
  try {
    return db.prepare(`SELECT d.status, json_extract(d.origin,'$.from') AS von, json_extract(d.origin,'$.subject') AS betreff, json_extract(d.origin,'$.messageId') AS messageId, e.note
      FROM receipt_drafts d LEFT JOIN entries e ON e.id = d.entry_id
      WHERE json_extract(d.origin,'$.kind') = 'mail' AND d.status IN ('accepted','private')`).all().map(r => {
      const share = Number(String(r.note || '').match(/davon (\d+) ?% geschäftlich/)?.[1] ?? 100);
      return { von: r.von, betreff: r.betreff, messageId: r.messageId, art: r.status === 'private' ? 'privat' : share < 100 ? 'anteilig' : 'geschaeftlich' };
    });
  } catch { return []; }
}

// rows: [{von, betreff, messageId, art}] → Map Schlüssel → {art, n}. exclude: Message-IDs, die nicht mitlernen (Testfälle).
export function deriveRules(rows, { exclude = new Set(), min = 3 } = {}) {
  const seen = new Set(), by = new Map();
  for (const r of rows) {
    if (!r.art || (r.messageId && (exclude.has(r.messageId) || seen.has(r.messageId)))) continue;
    if (r.messageId) seen.add(r.messageId);
    const k = senderKey(r.von, r.betreff); if (!k) continue;
    const v = by.get(k) || { arts: new Set(), n: 0 }; v.arts.add(r.art); v.n++; by.set(k, v);
  }
  const rules = new Map();
  for (const [k, v] of by) if (v.arts.size === 1 && v.n >= min) rules.set(k, { art: [...v.arts][0], n: v.n });
  return rules;
}
export function ruleFor(rules, from, subject) { const k = senderKey(from, subject); return k && rules.get(k) ? { key: k, ...rules.get(k) } : null; }

// Ein paar geklärte Beispiele für Jev (je Einordnung die jüngsten), ohne die ausgeschlossenen Mails.
export function examplesFrom(rows, { exclude = new Set(), perArt = 2 } = {}) {
  const out = [], keys = new Set();
  for (const art of ARTS) {
    let n = 0;
    for (const r of [...rows].reverse()) {
      if (n >= perArt) break;
      const k = senderKey(r.von, r.betreff);
      if (r.art !== art || !k || keys.has(k) || exclude.has(r.messageId)) continue;
      keys.add(k); n++; out.push({ von: String(r.von).slice(0, 80), betreff: String(r.betreff).slice(0, 100), beleg: true, art });
    }
  }
  return out;
}

// Text aus dem ersten PDF-Anhang (für Mails, die nur „Rechnung im Anhang“ sagen). Ohne pdftotext: leer.
export function pdfText(bytes, { max = 3000, timeout = 5000 } = {}) {
  return new Promise(resolve => {
    try {
      const child = execFile('pdftotext', ['-q', '-l', '3', '-', '-'], { timeout, maxBuffer: 2 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out).replace(/\s+/g, ' ').trim().slice(0, max)));
      child.on('error', () => resolve(''));
      child.stdin.on('error', () => {});
      child.stdin.end(Buffer.from(bytes));
    } catch { resolve(''); }
  });
}
export const pdfPart = mail => (mail.parts || []).find(p => (p.type === 'application/pdf' || /\.pdf$/i.test(p.name || '')) && p.data?.subarray?.(0, 5).toString() === '%PDF-');
