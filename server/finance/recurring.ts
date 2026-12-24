// Abos und feste Zahlungen (und regelmäßige Eingänge) in den angereicherten Umsätzen erkennen.
import { diffDays, type Direction, type Interval } from './calc.ts';
import { isBenefit, type EnrichedTx } from './merchants.ts';

/** Ergebnis je Posten. amount: letzter Betrag, positiv. previous: der Betrag davor, wenn er abweicht. */
export interface Found {
  key: string;
  merchant: string;
  name: string;
  category: string;
  direction: Direction;
  amount: number;
  previous: number | null;
  interval: Interval;
  count: number;
  first: string;
  last: string;
  basis: 'rhythmus' | 'art' | 'anbieter' | 'hinweis';
  business: boolean;
  txIds: string[];
}

// Kategorien, in denen gleiche Beträge kein Hinweis auf ein Abo sind (mehrmals Tanken oder Einkaufen ist normal).
const NOT_RECURRING = ['lebensmittel', 'essen', 'shopping', 'freizeit', 'bargeld', 'personen'];
// PayPal ohne Händler (Geld an Freunde) und Bargeld sind nie ein Abo.
const NEVER = ['paypal', 'bargeld', 'unbekannt'];
const RANGES: [from: number, to: number, interval: Interval][] = [
  [6, 8, 'weekly'],
  [12, 16, 'biweekly'],
  [26, 35, 'monthly'],
  [82, 100, 'quarterly'],
  [170, 195, 'halfyearly'],
  [350, 380, 'yearly'],
];

/** Rhythmus aus den Abständen in Tagen, null ohne erkennbare Regel. */
export function intervalFromGaps(gaps: number[]): Interval | null {
  const middle = gaps.toSorted((a, b) => a - b)[Math.floor(gaps.length / 2)];
  if (!gaps.length || gaps.some(gap => Math.abs(gap - middle) > Math.max(4, middle * 0.2))) return null;
  if (middle >= 26 && gaps.every(gap => gap <= 29)) return 'fourweekly';
  return RANGES.find(([from, to]) => middle >= from && middle <= to)?.[2] ?? null;
}

function basisOf(
  t: EnrichedTx,
  direction: Direction,
  interval: Interval | null,
  count: number,
  sameAmounts: boolean,
): Found['basis'] | null {
  if (direction === 'in') {
    if (t.category === 'kunden' || (t.category === 'eingang' && !interval)) return null;
    if (interval) return 'rhythmus';
    return t.category === 'gehalt' || (t.category === 'leistung' && isBenefit(t.party)) ? 'art' : null;
  }
  const usual = NOT_RECURRING.includes(t.category);
  if (interval) {
    const steady = count >= 3 || (sameAmounts && !['weekly', 'biweekly'].includes(interval));
    return t.sub || t.hint || (!usual && steady) ? 'rhythmus' : null;
  }
  if (count > 1) return null;
  return t.sub ? 'anbieter' : t.hint && !usual ? 'hinweis' : null;
}

export function detect(txs: EnrichedTx[]) {
  const groups = Map.groupBy(
    txs.filter(t => (t.kind === 'aus' || t.kind === 'ein') && !NEVER.includes(t.key)),
    t => (t.kind === 'ein' ? 'in:' : 'out:') + t.key,
  );
  const items: Found[] = [];
  for (const [group, list] of groups) {
    const direction = group.startsWith('in:') ? 'in' : 'out';
    // Beträge bündeln (±10 %, mindestens 50 Cent): zwei Tarife desselben Anbieters sind zwei Abos, 12,99 → 13,99 ist eine Preiserhöhung.
    const clusters: { txs: EnrichedTx[]; last: number }[] = [];
    for (const t of list.toSorted((a, b) => a.date.localeCompare(b.date))) {
      const amount = Math.abs(t.amount),
        cluster = clusters.find(c => Math.abs(c.last - amount) <= Math.max(50, c.last * 0.1));
      if (!cluster) clusters.push({ txs: [t], last: amount });
      else {
        cluster.txs.push(t);
        cluster.last = amount;
      }
    }
    for (const cluster of clusters) {
      const [first] = cluster.txs,
        byDay = new Map<string, number>();
      // Mehrere Abbuchungen am selben Tag sind ein Termin (z. B. zwei Hostinger-Pakete).
      for (const t of cluster.txs) byDay.set(t.date, (byDay.get(t.date) || 0) + Math.abs(t.amount));
      const days = [...byDay.keys()],
        amounts = [...byDay.values()],
        multi = Math.round(cluster.txs.length / days.length);
      const interval = intervalFromGaps(days.slice(1).map((day, i) => diffDays(days[i], day)));
      const sameAmounts = cluster.txs.every(t => Math.abs(Math.abs(t.amount) - cluster.last) <= Math.max(5, cluster.last * 0.03));
      const basis = basisOf(first, direction, interval, days.length, sameAmounts);
      if (!basis) continue;
      const amount = amounts.at(-1)!,
        previous = amounts.at(-2);
      items.push({
        // Grobe Betragsstufe, damit zwei Abos beim selben Anbieter getrennte Schlüssel haben.
        key: group + (clusters.length > 1 ? ':' + Math.round(cluster.last / 50) * 50 : ''),
        merchant: first.key,
        name: first.name + (multi > 1 ? ' (' + multi + '×)' : ''),
        category: first.category,
        direction,
        amount,
        previous: previous && Math.abs(previous - amount) > Math.max(5, amount * 0.02) ? previous : null,
        interval: interval ?? 'monthly',
        count: days.length,
        first: days[0],
        last: days.at(-1)!,
        basis,
        business: cluster.txs.some(t => t.business),
        txIds: cluster.txs.map(t => t.id),
      });
    }
  }
  return items;
}
