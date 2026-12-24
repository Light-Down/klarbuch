// Ausländische Anbieter in den Ausgaben eines Jahres (§ 13b UStG). Kleinunternehmer brauchen keine Umsatzsteuererklärung,
// außer sie schulden die Steuer für Leistungen ausländischer Unternehmer selbst (§ 18 Abs. 4a UStG). Klarbuch sagt deshalb,
// welche Anbieter Umsatzsteuer ausweisen, welche nicht und bei welchen der Beleg das noch nicht zeigt. Es entscheidet nichts.
import { grossOf } from '../bank/match.ts';
import type { ForeignService } from './model.ts';

const FOREIGN: [vendor: string, pattern: RegExp][] = [
  ['Adobe', /adobe/i], ['Anthropic (Claude)', /anthropic|claude/i], ['Artlist', /artlist/i], ['bunny.net', /bunny\.?net/i], ['Canva', /canva/i],
  ['Cloudflare', /cloudflare/i], ['ElevenLabs', /eleven ?labs/i], ['Epidemic Sound', /epidemic ?sound/i], ['Figma', /figma/i], ['GitHub', /github/i],
  ['Google', /google/i], ['Hostinger', /hostinger/i], ['Kimi (Moonshot)', /kimi|moonshot/i], ['Meta', /facebook|instagram|meta (?:ads|platforms)/i],
  ['Microsoft', /microsoft/i], ['Notion', /notion/i], ['OpenAI (ChatGPT)', /openai|chatgpt/i], ['OpenRouter', /openrouter/i],
  ['Apple', /icloud|apple/i], ['Squarespace', /squarespace/i], ['Tailscale', /tailscale/i], ['Ubersuggest', /ubersuggest|neil ?patel/i], ['Uppbeat', /uppbeat/i],
  ['Vercel', /vercel/i], ['vidIQ', /vidiq/i], ['Wix', /\bwix\b/i], ['Zoom', /\bzoom\b/i]
];

// Eine Zahlungsbestätigung (PayPal) nennt nie Umsatzsteuer, auch wenn die Rechnung sie ausweist. Sie sagt also nichts aus.
const PAYMENT_MAIL = /^\s*(?:beleg für (?:ihre|deine) zahlung|dein beleg für deinen einkauf|(?:du hast|sie haben) eine zahlung)/i;

type Reader = { prepare(sql: string): { all(...values: any[]): any[]; get(...values: any[]): any } };

export function foreignServices(db: Reader, year: number): ForeignService[] {
  const rows = db.prepare("SELECT id,description,amount,note FROM entries WHERE archived=0 AND type='expense' AND COALESCE(classification,'operating')='operating' AND category IN ('Software & Abos','Werbung','Sonstiges') AND date LIKE ?").all(`${year}-%`);
  /** Buchung → weist der Beleg Umsatzsteuer aus? */
  const vat = new Map<string, boolean>(), drafts = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='receipt_drafts'").get();
  for (const r of drafts ? db.prepare("SELECT entry_id,extraction,file_name FROM receipt_drafts WHERE status='accepted' AND entry_id IS NOT NULL").all() : []) {
    try {
      const x = JSON.parse(r.extraction), has = x && (x.vat > 0 || x.vatRate > 0);
      if (x && (has || !PAYMENT_MAIL.test(r.file_name || ''))) vat.set(r.entry_id, has);
    } catch { /* Nicht lesbare Auslesung: Der Beleg gilt als ungeprüft. */ }
  }
  const out = new Map<string, ForeignService>();
  for (const e of rows) {
    const vendor = FOREIGN.find(([, pattern]) => pattern.test(e.description))?.[0], has = vat.get(e.id);
    if (!vendor) continue;
    const status = has === undefined ? 'unknown' : has ? 'shown' : 'none', key = `${vendor}|${status}`;
    const { gross, count } = out.get(key) ?? { gross: 0, count: 0 };
    out.set(key, { vendor, gross: gross + grossOf(e).gross, count: count + 1, status });
  }
  return [...out.values()].sort((a, b) => b.gross - a.gross);
}
