// Vorschläge ohne KI: offene Rechnungen, feste Regeln, schon Gebuchtes und wie Mark einen Händler bisher gebucht hat.
import { fail } from '../app/common.ts';
import { owner } from '../app/owner.ts';
import { merchantOf } from '../finance/finance.ts';
import type { DraftFields as Draft } from '../receipts/types.ts';
import { GENERIC, grossOf } from './compare.ts';
import { mixedShop, ownerRule, privateReason, type OwnerRule } from './rules.ts';
import {
  euro,
  flatText,
  germanDate,
  near,
  norm,
  squash,
  type Decision,
  type Entry,
  type OpenInvoice,
  type Suggestion,
  type Tx,
} from './shared.ts';

const sorted = { confidence: 'hoch', source: 'regel', auto: true } as const;
const asking = { confidence: 'niedrig', source: 'regel', auto: false, ask: true } as const;

/** Tippfehler-tolerant: Abstand mit Vertauschung benachbarter Zeichen (Zahlendreher zählt als 1). Ab 3 Zeichen Längenunterschied immer 3. */
export function editDistance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let before: number[] = [],
    last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length]!;
}
const nameWords = (text: string) =>
  norm(text)
    .split(/[^a-z]+/)
    .filter(word => word.length > 2);
/** 2: alle Namensteile des Kunden stehen im Umsatz, 1: ein längerer davon, 0: keiner. Kleine Tippfehler zählen als Treffer. */
function nameScore(customer: string, text: string) {
  const want = nameWords(customer),
    have = nameWords(text);
  const found = want.filter(word => have.some(h => h === word || (word.length >= 5 && editDistance(h, word) <= 1)));
  return !found.length ? 0 : found.length === want.length ? 2 : found.some(word => word.length > 3) ? 1 : 0;
}

/**
 * Anbieter mit zwei Tarifen, von denen einer privat und einer geschäftlich ist: bis splitAt privat, darüber
 * geschäftlich. Beträge außerhalb (z. B. beide zusammen, Fremdwährung) bleiben zum Nachfragen.
 */
export function planSuggestion(tx: Tx): Suggestion | null {
  const amount = -tx.amount,
    flat = flatText(tx);
  for (const plan of owner.splitPlans) {
    if (amount <= 0 || !new RegExp(plan.match).test(flat)) continue;
    if (amount >= plan.privateFrom && amount < plan.splitAt) return { kind: 'private', reason: plan.privateReason, ...sorted };
    if (amount >= plan.splitAt && amount <= plan.businessTo)
      return {
        kind: 'expense',
        description: plan.description,
        category: plan.category,
        share: 100,
        reason: plan.businessReason,
        ...sorted,
      };
  }
  return null;
}
export function obviousSuggestion(tx: Tx): Suggestion | null {
  const flat = flatText(tx),
    out = tx.amount < 0;
  if (owner.ownAccountPattern && new RegExp(owner.ownAccountPattern).test(squash(tx.party)))
    return { kind: 'private', reason: 'Familie oder eigenes Konto. Automatisch als privat aussortiert.', ...sorted };
  // Kaufhäuser wie Amazon: Der Umsatz nennt die Ware nicht. Immer offen lassen, Mark prüft selbst.
  const shop = out && mixedShop(flat);
  if (shop) return { kind: 'private', reason: shop + '-Kauf. Vermutlich privat, bitte kurz prüfen.', ...asking };
  const hidden = privateReason(flat);
  if (hidden) return { kind: 'private', reason: hidden + '. Automatisch als privat aussortiert.', ...sorted };
  const plan = planSuggestion(tx),
    rule = out && ownerRule(flat, tx.amount);
  if (plan || !rule) return plan;
  if (rule.kind === 'business') {
    const { description, category, share } = rule;
    return { kind: 'expense', description, category, share, reason: 'Geschäftliches Abo laut deiner Vorgabe.', ...sorted };
  }
  // Kamera, Technik und Ähnliches: kann beides sein. Nie automatisch, Mark entscheidet.
  return {
    kind: 'expense',
    description: rule.reason,
    category: 'Material & Waren',
    share: 100,
    ...asking,
    reason: rule.reason + ': geschäftlich? Bitte selbst entscheiden (sonst privat).',
    note: `${rule.reason} für ${euro(-tx.amount)}: geschäftlich (Kamera, Technik fürs Geschäft) oder privat?`,
  };
}
/** Vorschlag für den Umsatz eines Kaufhauses, sobald der Beleg die Ware nennt. Nie automatisch. */
export function mixedSuggestion(d: Draft, rule: Extract<OwnerRule, { kind: 'ask' }>): Suggestion {
  if (!rule.work) {
    const goods = d.description ? ': ' + d.description.slice(0, 120) : '';
    return { kind: 'private', reason: rule.reason + goods + '. Vermutlich privat, bitte kurz prüfen.', ...asking };
  }
  return {
    kind: 'expense',
    description: String(d.description || d.vendor).slice(0, 80),
    category: d.category || 'Material & Waren',
    share: d.share > 0 ? d.share : 100,
    reason: rule.reason + '. Bitte selbst entscheiden (sonst privat).',
    ...asking,
  };
}

/** Wie gut passt ein Eingang zu einer offenen Rechnung? Ab 3 Punkten ein Vorschlag, ab 4 sicher. */
function rateInvoice(tx: Tx, invoice: OpenInvoice) {
  const flat = flatText(tx),
    whole = squash(invoice.number),
    tail = squash(invoice.number.replace(/^.*-/, ''));
  const digits = tail.replace(/^[a-z]+/, '').replace(/^0+/, ''),
    tokens = (norm(tx.text).match(/\d{2,}/g) || []).map(t => t.replace(/^0+/, ''));
  const reasons: string[] = [];
  let score = 0;
  const hit = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };
  if (whole && flat.includes(whole)) hit(3, 'Rechnungsnummer im Verwendungszweck');
  else if (tail.length >= 4 && flat.includes(tail)) hit(2, 'Rechnungsnummer im Verwendungszweck');
  else if (digits.length >= 2 && tokens.some(t => t === digits || (t.length >= 3 && editDistance(t, digits) <= 1)))
    hit(1, 'Nummer fast gleich (Zahlendreher?)');
  if (tx.amount === invoice.remaining) hit(2, 'Betrag passt zum offenen Rest');
  const name = nameScore(invoice.customer, tx.party + ' ' + tx.text);
  if (name) hit(name, name === 2 ? 'Name passt' : 'Name ähnlich');
  return { invoice, score, reason: reasons.join(', ') + '.' };
}
/** Geld von Stripe auf dem Konto. Der Name muss es sagen, im Verwendungszweck eines Kunden kann Stripe auch so stehen. */
export const isStripePayout = (tx: Tx) => tx.amount > 0 && /stripe/.test(norm(tx.party));

/** Regeln vor der KI: eindeutige Fälle ohne KI klären. */
export function ruleSuggestion(tx: Tx, { invoices, entries }: { invoices: OpenInvoice[]; entries: Entry[] }): Suggestion | null {
  const income = tx.amount > 0,
    amount = Math.abs(tx.amount);
  if (income ? isStripePayout(tx) : /stripe/.test(flatText(tx)))
    return {
      kind: 'skip',
      reason: 'Stripe-Auszahlung. Die einzelnen Zahlungen sind schon über Stripe gebucht.',
      confidence: 'hoch',
      source: 'regel',
    };
  if (income) {
    const [best, second] = invoices
      .map(invoice => rateInvoice(tx, invoice))
      .filter(x => x.score >= 3)
      .sort((a, b) => b.score - a.score);
    if (best && best.score > (second?.score ?? 0) && amount <= best.invoice.remaining) {
      const { invoice, score, reason } = best,
        sure = score >= 4;
      return {
        kind: 'invoice',
        invoiceId: invoice.id,
        number: invoice.number,
        amount,
        reason,
        confidence: sure ? 'hoch' : 'mittel',
        source: 'regel',
        auto: sure && amount === invoice.remaining,
      };
    }
  }
  const obvious = obviousSuggestion(tx);
  if (obvious?.kind === 'private') return obvious;
  const twin = entries.find(
    e =>
      near(e.date, tx.date, 5, 5) &&
      (income ? e.type === 'income' && e.amount === amount : e.type === 'expense' && (e.amount === amount || grossOf(e).gross === amount)),
  );
  if (!twin) return obvious;
  return { kind: 'skip', reason: bookedReason(twin), confidence: 'mittel', source: 'regel', entryId: twin.id };
}
export const bookedReason = (e: Entry) => `Schon gebucht: „${e.description}“ am ${germanDate(e.date)}.`;

interface PastTx extends Tx {
  decision: Decision;
}
/**
 * Wie Mark diesen Händler zuletzt gebucht hat (aus erledigten Bankumsätzen). Daraus wird ein Vorschlag,
 * damit die KI nicht noch einmal fragt, was Mark schon entschieden hat.
 */
export function historySuggestion(tx: Tx, past: PastTx[]): Suggestion | null {
  const key = merchantOf(tx).key;
  if (!key || GENERIC.has(key) || tx.amount >= 0) return null;
  const same = past
    .filter(p => p.amount < 0 && ['expense', 'private'].includes(p.decision?.kind) && merchantOf(p).key === key)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);
  const last = same[0];
  if (!last || new Set(same.map(({ decision: d }) => (d.kind === 'private' ? d.kind : d.category + '|' + d.share))).size !== 1) return null;
  const when = same.length === 1 ? 'Wie am ' + germanDate(last.date) + ' gebucht' : `Wie die letzten ${same.length} Male gebucht`;
  const { kind, description, category, share } = last.decision,
    basis = { confidence: 'hoch', source: 'verlauf' } as const;
  if (kind === 'private') return { kind, reason: when + ': privat.', ...basis };
  return {
    kind,
    description: String(description || '').slice(0, 150),
    category,
    share,
    reason: `${when} (${share} % geschäftlich).`,
    ...basis,
  };
}

export const fallbackSuggestion = (tx: Tx): Suggestion => ({
  kind: tx.amount > 0 ? 'income' : 'expense',
  description: (tx.party || tx.text || 'Bankumsatz').slice(0, 80),
  category: tx.amount > 0 ? 'Dienstleistungen' : 'Sonstiges',
  share: 100,
  reason: 'Ohne KI-Vorschlag. Bitte prüfen.',
  confidence: 'niedrig',
  source: 'ohne-ki',
});

/** Mark kann jeden Vorschlag vor dem Buchen ändern. Prüft, was am Ende gebucht werden soll. */
export function validateDecision(d: any, tx: Pick<Tx, 'amount'>, invoices: OpenInvoice[]): Decision {
  if (!d || typeof d !== 'object') fail('Ungültige Auswahl.');
  const kind = String(d.kind || ''),
    text = (value: unknown, length: number) =>
      String(value || '')
        .trim()
        .slice(0, length);
  if (kind === 'private' || kind === 'skip') return { kind, reason: text(d.reason, 200) };
  if (kind === 'invoice') {
    if (tx.amount <= 0) fail('Nur Zahlungseingänge können einer Rechnung zugeordnet werden.');
    const invoice = invoices.find(i => i.id === d.invoiceId) ?? fail('Diese Rechnung ist nicht mehr offen.', 409);
    if (tx.amount > invoice.remaining) fail('Der Eingang ist höher als der offene Rest von ' + invoice.number + '.');
    return { kind, invoiceId: invoice.id, amount: tx.amount };
  }
  if (kind !== 'income' && kind !== 'expense') fail('Bitte eine Zuordnung wählen.');
  if (kind === 'income' && tx.amount <= 0) fail('Ein Ausgang kann keine Einnahme sein.');
  if (kind === 'expense' && tx.amount > 0) fail('Ein Eingang kann keine Ausgabe sein.');
  const description = text(d.description, 150),
    category = text(d.category, 80),
    share = kind === 'income' ? 100 : Math.round(Number(d.share));
  if (!description) fail('Bitte eine Beschreibung eintragen.');
  if (!category) fail('Bitte eine Kategorie wählen.');
  if (!Number.isSafeInteger(share) || share < 0 || share > 100) fail('Der geschäftliche Anteil muss zwischen 0 und 100 % liegen.');
  return { kind, description, category, share };
}
