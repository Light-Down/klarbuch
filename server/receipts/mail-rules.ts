// Bekannte Absender ohne KI: Aus Marks bereits geklärten Mail-Belegen (gebucht oder privat abgelegt) leitet Klarbuch
// ab, wie ein Absender einzuordnen ist. Schlüssel ist die Absender-Domain, bei Zahlungsdiensten (PayPal, Stripe …)
// zusammen mit dem Empfänger aus dem Betreff („Zahlung an Hostinger“); ohne Empfänger gibt es dort keine Regel.
// Eine Regel gilt nur, wenn alle bisherigen Fälle gleich lagen und es mindestens drei waren; sonst entscheidet die KI.
// Außerdem: Text aus einem PDF-Anhang (pdftotext, falls vorhanden), damit „Rechnung im Anhang“-Mails Inhalt haben.
import { execFile } from 'node:child_process';
import type { Row, Store } from '../store/storage.ts';
import type { MailPart } from './mime.ts';

export const ART_CRITERIA = {
  geschaeftlich: 'Betriebsausgabe, voll geschäftlich (z. B. Software, Hosting, Domains, Werkzeug für die Arbeit).',
  privat: 'Private Ausgabe, wird nicht gebucht (z. B. Lebensmittel, Kleidung, Energie für die Wohnung, Unterhaltung).',
  anteilig: 'Gemischt genutzt, nur ein Teil ist geschäftlich (z. B. Handy, Mobilfunk, Internet; Anteil laut Marks Regeln).',
};
export type Art = keyof typeof ART_CRITERIA;
/** Geklärter Mail-Beleg. */
export interface MailRow { von?: string | null; betreff?: string | null; messageId?: string | null; art?: Art | null }
export interface SenderRule { art: Art; n: number }

const flat = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// Zahlungsdienste und Plattformen sagen ohne Empfänger nichts über die Ausgabe (PayPal-Karte: Supermarkt wie Software).
const NEUTRAL = ['paypal.de', 'paypal.com', 'stripe.com', 'link.com', 'apple.com', 'google.com', 'amazon.de', 'amazon.com'];
/** „domain“ oder „domain|empfänger“, leer wenn die Mail nichts über die Ausgabe sagt. */
export function senderKey(from?: string | null, subject?: string | null) {
  const domain = from?.toLowerCase().match(/@([a-z0-9.-]+)/)?.[1].split('.').slice(-2).join('.');
  // Zahlungsdienste und Rechnungs-Versender wie Stripe nennen den Händler im Betreff.
  const named = subject?.match(/(?:zahlung an|einkauf bei|payment to|receipt from|rechnung von)\s+(.+?)(?:\s*#|\.\.\.|…|$)/i)?.[1];
  const payee = named ? flat(named).split(' ').slice(0, 2).join(' ') : '';
  return !domain || (NEUTRAL.includes(domain) && !payee) ? '' : domain + (payee && '|' + payee);
}

/** Privat abgelegt → privat; gebucht → geschäftlich oder anteilig (Notiz „davon N % geschäftlich“). */
export function learnedMailRows(db: Pick<Store['sqlite'], 'prepare'>): MailRow[] {
  try {
    return (db.prepare(`SELECT d.status, json_extract(d.origin,'$.from') AS von, json_extract(d.origin,'$.subject') AS betreff, json_extract(d.origin,'$.messageId') AS messageId, e.note
      FROM receipt_drafts d LEFT JOIN entries e ON e.id = d.entry_id
      WHERE json_extract(d.origin,'$.kind') = 'mail' AND d.status IN ('accepted','private')`).all() as Row[]).map(({ von, betreff, messageId, status, note }) => {
      const share = Number(note?.match(/davon (\d+) ?% geschäftlich/)?.[1] ?? 100);
      return { von, betreff, messageId, art: status === 'private' ? 'privat' : share < 100 ? 'anteilig' : 'geschaeftlich' };
    });
  } catch { return []; }
}

/** exclude: Message-IDs, die nicht mitlernen (Testfälle). */
export function deriveRules(rows: MailRow[], { exclude = new Set<string>(), min = 3 } = {}) {
  const seen = new Set(exclude), found = new Map<string, SenderRule & { mixed: boolean }>();
  for (const { von, betreff, messageId, art } of rows) {
    if (!art || (messageId && seen.has(messageId))) continue;
    if (messageId) seen.add(messageId);
    const key = senderKey(von, betreff), rule = found.get(key);
    if (key) found.set(key, { art, n: (rule?.n ?? 0) + 1, mixed: !!rule && (rule.mixed || rule.art !== art) });
  }
  return new Map([...found].filter(([, rule]) => !rule.mixed && rule.n >= min).map(([key, { art, n }]): [string, SenderRule] => [key, { art, n }]));
}
export function ruleFor(rules: Map<string, SenderRule>, from?: string | null, subject?: string | null) {
  const key = senderKey(from, subject), rule = rules.get(key);
  return rule ? { key, ...rule } : null;
}

/** Ein paar geklärte Beispiele für Jev (je Einordnung die jüngsten), ohne die ausgeschlossenen Mails. */
export function examplesFrom(rows: MailRow[], { exclude = new Set<string>(), perArt = 2 } = {}) {
  const keys = new Set<string>();
  return (Object.keys(ART_CRITERIA) as Art[]).flatMap(art => rows.toReversed().filter(row => {
    const key = senderKey(row.von, row.betreff);
    return row.art === art && key && !keys.has(key) && !exclude.has(row.messageId!) && keys.add(key);
  }).slice(0, perArt).map(({ von, betreff }) => ({ von: String(von).slice(0, 80), betreff: String(betreff).slice(0, 100), beleg: true, art })));
}

/** Text aus einem PDF (für Mails, die nur „Rechnung im Anhang“ sagen). Ohne pdftotext: leer. */
export const pdfText = (bytes: Uint8Array, { max = 3000, timeout = 5000 } = {}) => new Promise<string>(resolve => {
  const child = execFile('pdftotext', ['-q', '-l', '3', '-', '-'], { timeout, maxBuffer: 2 * 1024 * 1024 },
    (error, text) => resolve(error ? '' : text.replace(/\s+/g, ' ').trim().slice(0, max)));
  child.stdin!.on('error', () => {});
  child.stdin!.end(bytes);
});
export const pdfPart = (mail: { parts?: MailPart[] }) =>
  mail.parts?.find(({ type, name, data }) => (type === 'application/pdf' || /\.pdf$/i.test(name || '')) && data?.subarray(0, 5).toString() === '%PDF-');
