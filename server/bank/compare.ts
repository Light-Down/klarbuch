// Meint ein Beleg, eine Abbuchung und eine Buchung denselben Kauf? Verglichen werden Anbieter, Bruttobetrag (auch wenn
// nur ein Anteil gebucht ist), Datum und gemeinsame Nummern (Rechnungs-, Beleg-, Transaktionsnummer).
import { merchantOf } from '../finance/finance.ts';
import { vendorWords } from '../receipts/receipt-ai.ts';
import type { DraftFields as Draft } from '../receipts/types.ts';
import type { Row } from '../store/storage.ts';
import { dayMs, near, norm, squash, type BankTx, type Entry, type Tx } from './shared.ts';

/** So viele Tage nach dem Rechnungsdatum darf eine Abbuchung kommen (Vodafone bucht z. B. erst nach ~12 Tagen ab). */
export const MATCH_DAYS = 21;
/** Wörter, die keinen Händler erkennen lassen. */
export const GENERIC = new Set([
  'paypal',
  'unbekannt',
  'software',
  'services',
  'service',
  'galerie',
  'bild',
  'buchhaltungs',
  'europe',
  'payment',
  'payments',
  'online',
  'shop',
  'store',
  'kontofuhrung',
  'entgelte',
  'bahn',
  'zahlung',
  'rechnung',
  'quittung',
  'bestellung',
  'einkauf',
]);

/**
 * Bruttobetrag und geschäftlicher Anteil einer Buchung. Bei anteiligen Buchungen steht beides im Vermerk
 * („87,56 €, davon 80 % geschäftlich“), sonst ist der gebuchte Betrag der Bruttobetrag.
 */
export function grossOf(entry: Row | { amount: number; note?: string | null }): { gross: number; share: number } {
  const [, whole, cents, percent] = String(entry.note || '').match(/(\d[\d.]*),(\d{2}) €, davon (\d{1,3}) % geschäftlich/) ?? [];
  const gross = Number(whole?.replaceAll('.', '')) * 100 + Number(cents),
    share = Number(percent);
  if (share > 0 && share <= 100 && Math.abs(Math.round((gross * share) / 100) - entry.amount) <= 1) return { gross, share };
  return { gross: entry.amount, share: 100 };
}

/**
 * Nummern, an denen sich ein Kauf wiedererkennen lässt: Rechnungs-, Beleg-, Bestell- und Transaktionsnummern.
 * Mandatsreferenz und Gläubiger-ID gehören zum Händler, nicht zum einzelnen Kauf, und zählen deshalb nicht.
 */
export function refsOf(...texts: unknown[]) {
  const refs = new Set<string>();
  const cleaned = texts.map(text =>
    String(text || '')
      .replace(/(Mandatsref\w*|Gl[äa]ubiger-ID|Kundenreferenz)\.?\s*:?\s*\S+/gi, ' ')
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{12,30}\b/g, ' '),
  );
  for (const raw of cleaned.join(' ').split(/[\s,;:·#()„“"'/]+|_{2,}/)) {
    const token = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').replace(/\.(pdf|png|jpe?g|xml)$/i, '');
    const dateOrAmount = /^\d{1,2}\.\d{1,2}\.\d{2,4}$|^\d{4}-\d{2}-\d{2}|^\d+[.,]\d{2}$/;
    if (token.replace(/\D/g, '').length < 5 || dateOrAmount.test(token)) continue;
    // „Invoice-9BF0758D-19628014“ → auch ohne das vorangestellte Wort.
    const parts = token.split(/[-_.]/),
      core = squash(parts.slice(parts.findIndex(part => /\d/.test(part))).join(''));
    if (core.length >= 6) refs.add(core);
  }
  return refs;
}
export const sharedRef = (a: Set<string>, b: Set<string>) => [...a].find(ref => b.has(ref)) ?? null;

/** Wörter, an denen der Händler eines Kontoumsatzes in einer Buchung wiederzufinden ist. */
export const merchantWords = (tx: Tx) =>
  norm(String(merchantOf(tx).name || '').replaceAll('ß', ' '))
    .split(/[^a-z0-9]+/)
    .filter(word => word.length >= 4 && !GENERIC.has(word));
export function vendorIn(vendor: string, text: string) {
  const flat = squash(text);
  return vendorWords(vendor).some((word: string) => !GENERIC.has(word) && flat.includes(word));
}
const entryText = (e: Entry) => e.description + ' ' + (e.note || '');
function nearest<T extends { id: string; date: string }>(list: T[], date: string): T | undefined {
  const distance = (item: T) => Math.abs(dayMs(item.date) - dayMs(date));
  return [...list].sort((a, b) => distance(a) - distance(b) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0];
}

/** same: eine gemeinsame Nummer beweist, dass es derselbe Kauf ist. taken: Die Buchung hat schon einen anderen Beleg. */
export interface EntryHit {
  entry: Entry;
  same: boolean;
  taken?: true;
}
/** Gibt es zu diesem Beleg schon eine Buchung? Eine gemeinsame Nummer schlägt alles andere. */
export function findEntryForDraft(d: Draft, entries: Entry[], meta: { fileName?: string; subject?: string } = {}): EntryHit | null {
  if (d.type !== 'expense' || !(d.gross > 0) || !d.date) return null;
  const refs = refsOf(d.invoiceNumber, meta.fileName, meta.subject);
  const list = entries.filter(
    e =>
      e.type === 'expense' &&
      !e.archived &&
      near(e.date, d.date, 5, MATCH_DAYS + 2) &&
      (grossOf(e).gross === d.gross || e.amount === d.gross),
  );
  const same = nearest(
    list.filter(e => sharedRef(refs, refsOf(e.note, e.description, e.file_name, e.receiptNumber))),
    d.date,
  );
  if (same) return { entry: same, same: true };
  const named = list.filter(e => vendorIn(d.vendor, entryText(e)));
  const free = nearest(
    named.filter(e => !e.file_key),
    d.date,
  );
  if (free) return { entry: free, same: false };
  // Buchung mit Beleg, aber ohne gemeinsame Nummer: kann derselbe Kauf sein (Rechnung und Quittung) oder ein
  // zweiter gleicher Kauf. Das entscheidet der Abgleich nicht selbst.
  const taken = nearest(named, d.date);
  return taken ? { entry: taken, same: false, taken: true } : null;
}

/**
 * Rechnung des Verkäufers und Mail des Zahlungsdienstes zum selben Kauf tragen oft verschiedene Nummern. Zu einer
 * Buchung gehört höchstens eines von jedem: Hat sie erst das andere Stück (und ist sie noch nicht „vollständig“,
 * complete), ist es derselbe Kauf. Hängt dort ein Beleg eines anderen Anbieters (receiptText), ist es kein Gegenstück. Zwei gleiche Stücke bleiben zwei Käufe, z. B. zwei Domains zum selben Preis.
 */
export function findCounterpart(d: Draft, notice: boolean, entries: Entry[], complete: (entryId: string) => boolean): Entry | null {
  if (d.type !== 'expense' || !(d.gross > 0) || !d.date) return null;
  const list = entries.filter(
    e =>
      e.type === 'expense' &&
      !e.archived &&
      e.file_key &&
      (notice ? !e.receiptNotice : e.receiptNotice) &&
      near(e.date, d.date, 4, 7) &&
      grossOf(e).gross === d.gross &&
      vendorIn(d.vendor, entryText(e)) &&
      (!e.receiptText || vendorIn(d.vendor, e.receiptText)) &&
      !complete(e.id),
  );
  return nearest(list, d.date) ?? null;
}

/**
 * Abbuchung zu diesem Beleg: gleicher Betrag, Händler im Bankumsatz, 3 Tage vor bis 21 Tage nach dem Belegdatum
 * (Lastschriften kommen oft erst ein, zwei Wochen nach dem Rechnungsdatum).
 */
export function findBankForDraft<T extends BankTx>(d: Draft, txs: T[]): T | null {
  if (d.type !== 'expense' || !(d.gross > 0) || !d.date) return null;
  const list = txs.filter(t => t.amount === -d.gross && near(t.date, d.date, 3, MATCH_DAYS) && vendorIn(d.vendor, t.party + ' ' + t.text));
  return nearest(list, d.date) ?? null;
}

/**
 * Buchung zu einer offenen Abbuchung: gleicher Bruttobetrag, Händler in der Buchung, 21 Tage vor bis 3 Tage nach der
 * Abbuchung, und noch mit keinem anderen Bankumsatz verbunden (linked). open: alle offenen Umsätze, damit zwei gleiche
 * Käufe (zwei Abbuchungen, zwei Buchungen) nicht als Doppelbuchung gelten.
 */
export function findEntryForTx(tx: BankTx, entries: Entry[], linked = new Set<string>(), open: BankTx[] = [tx]) {
  const words = merchantWords(tx);
  if (tx.amount >= 0 || !words.length) return null;
  const list = entries.filter(
    e =>
      e.type === 'expense' &&
      !e.archived &&
      !linked.has(e.id) &&
      near(e.date, tx.date, MATCH_DAYS, 3) &&
      grossOf(e).gross === -tx.amount &&
      words.some(word => squash(entryText(e)).includes(word)),
  );
  const key = merchantOf(tx).key,
    entry = nearest(list, tx.date);
  const debits = open.filter(t => t.amount === tx.amount && near(t.date, tx.date, 3, 3) && merchantOf(t).key === key).length || 1;
  // Mehr passende Buchungen als Abbuchungen: wahrscheinlich doppelt gebucht. Nicht selbst entscheiden.
  return entry ? { entry, entries: list, double: list.length > debits, debits } : null;
}
