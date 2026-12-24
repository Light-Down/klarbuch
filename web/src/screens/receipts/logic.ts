// Regeln der Belege-Seite ohne React.
import type { Entry } from '../../api/types.ts';
import type { Draft, DraftFields } from '../../../../server/receipts/types.ts';

/** Anbieter kurz: Rechtsform und Länderzusatz weg, Klammerzusatz (z. B. „bunny.net“) bevorzugt. */
export function shortVendor(name: string | null | undefined): string {
  const vendor = String(name || '').trim(), bracket = vendor.match(/\(([^)]+)\)\s*$/);
  if (bracket) return bracket[1]!;
  return vendor.replace(/,?\s*(Ireland|Europe|International|Deutschland)?,?\s*(Limited|Ltd\.?|GmbH|SE|AG|Inc\.?|d\.o\.o\.|S\.?A\.?R\.?L\.?)\.?$/i, '').replace(/,\s*$/, '').trim() || vendor;
}
const vendorKey = (name: string) => shortVendor(name).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);

/** Rechnung und Quittung zum selben Kauf: gleicher Anbieter, gleicher Betrag, gleicher Tag. Zweiter Beleg → erster. */
export function twins(list: Draft[]): Map<string, Draft> {
  const seen = new Map<string, Draft>(), out = new Map<string, Draft>();
  for (const item of list) {
    if (item.status !== 'ready' || !item.draft) continue;
    const { vendor, date, gross } = item.draft, key = [vendorKey(vendor), date, item.extraction?.gross || gross, item.extraction?.currency].join('|'), first = seen.get(key);
    if (first) out.set(item.id, first); else seen.set(key, item);
  }
  return out;
}

export interface Groups { look: Draft[]; ready: Draft[]; waiting: Draft[]; accepted: Draft[]; twins: Map<string, Draft> }
/** Teilt die Entwürfe auf: bitte ansehen, bereit, wartet auf die Abbuchung, heute übernommen. */
export function groupDrafts(drafts: Draft[]): Groups {
  const open = drafts.filter(item => item.status !== 'accepted'), pairs = twins(open), active = open.filter(item => !item.waiting);
  const ready = active.filter(item => item.status === 'ready' && !item.missing.length && !pairs.has(item.id) && !item.duplicates.length);
  return { look: active.filter(item => !ready.includes(item)), ready, waiting: open.filter(item => item.waiting), accepted: drafts.filter(item => item.status === 'accepted'), twins: pairs };
}

export const isForeign = (item: Draft) => !!item.extraction?.currency && item.extraction.currency !== 'EUR';
export const vendorOf = (item: { draft: DraftFields | null; fileName: string }) => shortVendor(item.draft?.vendor) || item.fileName;
/** Beschreibung ohne den Anbieter davor, weil der schon in der Zeile darüber steht. */
export function whatOf(item: { draft: DraftFields | null; fileName: string }) {
  const text = item.draft?.description ?? '', front = [item.draft?.vendor, vendorOf(item)].find(name => name && text.toLowerCase().startsWith(name.toLowerCase()));
  return (front ? text.slice(front.length).trim() : text) || text;
}

/** Status in einem Wort, damit man beim Durchscrollen sieht, was zu tun ist. */
export function statusOf(item: Draft, twin?: Draft): { tone: 'warn' | 'ok' | 'neutral' | 'bad' | 'ai' | 'info'; text: string } {
  if (item.status === 'pending') return { tone: 'ai', text: 'Wird gelesen' };
  if (item.status === 'error') return { tone: 'bad', text: 'Nicht gelesen' };
  if (item.status === 'accepted') return { tone: 'ok', text: 'Gebucht' };
  if (twin) return { tone: 'warn', text: 'Doppelt?' };
  if (!((item.draft?.gross ?? 0) > 0)) return { tone: 'warn', text: item.fx.length ? 'Betrag gefunden' : 'Betrag fehlt' };
  if (item.duplicates.length) return { tone: 'warn', text: 'Schon gebucht?' };
  if (item.draft?.share === 0) return { tone: 'neutral', text: 'Privat' };
  if (item.waiting) return { tone: 'info', text: 'Wartet' };
  if (item.missing.length) return { tone: 'warn', text: 'Angabe fehlt' };
  return { tone: 'ok', text: 'Bereit' };
}

/** Betrag in der Währung des Belegs. */
export function money(cent: number, currency = 'EUR') {
  try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(cent / 100); } catch { return (cent / 100).toFixed(2) + ' ' + currency; }
}

/** Mit Vorzeichen: Ausgaben negativ. */
export const signedAmount = (amount: number, type: 'income' | 'expense' | null | undefined) => type === 'income' ? amount : -amount;

/** Geschäftliche Buchungen ohne Beleg, neueste zuerst. year: 'JJJJ' oder 'alle'. */
export const withoutReceipt = (entries: Entry[], year: string) => entries
  .filter(entry => (year === 'alle' || entry.date.startsWith(year)) && entry.classification !== 'private' && !entry.file_name)
  .sort((a, b) => b.date.localeCompare(a.date));

/** Nach Monat gruppiert, Reihenfolge der Liste bleibt. */
export function byMonth<T extends { date: string }>(items: T[]): [month: string, items: T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) { const key = item.date.slice(0, 7), list = groups.get(key); if (list) list.push(item); else groups.set(key, [item]); }
  return [...groups];
}
