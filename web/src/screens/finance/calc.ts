// Rechnungen der Finanzseiten, ohne React (tests/neu/finanzen.mjs vergleicht sie mit der alten Ansicht).
import type { Finance, Item, Plan, Transaction } from './types';

export type LineId = 'income' | 'expected' | 'internal' | 'spent' | 'fixed' | 'everyday' | 'reserve' | 'purchases' | 'open';
export type Cause = 'spent' | 'fixed' | 'reserve' | 'everyday' | 'past';
export interface Budget {
  free: number;
  /** Zeilen in fester Reihenfolge. Zusammen ergeben sie genau `free`. null: noch nicht berechenbar. */
  lines: { id: LineId; cent: number | null }[];
  /** Aufteilung für den Balken, nur Werte über 0. */
  shares: { id: LineId | 'free'; cent: number }[];
  /** Größter Grund, wenn nichts übrig bleibt. */
  cause: Cause | null;
}

export function budget(data: Finance, withOpen: boolean): Budget {
  const s = data.summary, row = data.outlook.rows[0];
  if (!data.isCurrent || !row) {
    const free = s.income + s.internal - s.spent;
    return {
      free, cause: free < 0 ? 'past' : null,
      lines: [{ id: 'income', cent: s.income }, ...(s.internal ? [{ id: 'internal' as const, cent: s.internal }] : []), { id: 'spent', cent: -s.spent }],
      shares: [{ id: 'spent' as const, cent: s.spent }, { id: 'free' as const, cent: free }].filter(part => part.cent > 0)
    };
  }
  const open = withOpen ? data.openInvoices.amount : 0, everyday = row.everyday ?? 0, purchases = row.purchases - row.fromReserve, free = row.free + open;
  const lines: Budget['lines'] = [{ id: 'income', cent: s.income }];
  if (s.restIn) lines.push({ id: 'expected', cent: s.restIn });
  if (s.internal) lines.push({ id: 'internal', cent: s.internal });
  lines.push({ id: 'spent', cent: -s.spent }, { id: 'fixed', cent: -s.restOut }, { id: 'everyday', cent: row.everyday === null ? null : -everyday }, { id: 'reserve', cent: -row.reserve });
  if (row.purchases) lines.push({ id: 'purchases', cent: -purchases });
  if (open) lines.push({ id: 'open', cent: open });
  const income = s.income + Math.max(0, s.internal), spent = s.spent + Math.max(0, -s.internal);
  const causes: [number, Cause][] = [[spent - income, 'spent'], [s.restOut, 'fixed'], [row.reserve + purchases, 'reserve'], [everyday, 'everyday']];
  const shares: Budget['shares'] = [{ id: 'spent', cent: spent }, { id: 'fixed', cent: s.restOut }, { id: 'everyday', cent: everyday }, { id: 'reserve', cent: row.reserve + purchases }, { id: 'free', cent: Math.max(0, row.free) }, { id: 'open', cent: open }];
  return { free, lines, cause: free < 0 ? causes.sort((a, b) => b[0] - a[0])[0]![1] : null, shares: shares.filter(part => part.cent > 0) };
}

/** Ausgaben bis Monatsende, wenn alles so kommt wie bisher. null, wenn der Monat vorbei ist. */
export function projection(data: Finance): number | null {
  const { current, days } = data.series, row = data.outlook.rows[0];
  return data.isCurrent && row && current.length < days ? (current.at(-1) ?? 0) + data.summary.restOut + (row.everyday ?? 0) : null;
}
/** Teilung der Achse: runde Schritte, höchstens fünf Linien. */
export function axis(max: number) {
  const step = [2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000, 1000000].find(size => max / size <= 4.5) ?? 10 ** Math.ceil(Math.log10(max / 4.5));
  return { step, top: Math.max(1, Math.ceil(max / step)) * step };
}

export type Group = 'active' | 'ask' | 'off';
export const groupOf = (item: Item): Group => item.status === 'active' ? 'active' : item.status === 'candidate' || item.status === 'lapsed' ? 'ask' : 'off';
export const itemsOf = (items: Item[], direction: Item['direction'], group: Group) => items.filter(item => item.direction === direction && groupOf(item) === group).sort((a, b) => b.perMonth - a.perMonth);
export const perMonthSum = (items: Item[]) => items.reduce((sum, item) => sum + item.perMonth, 0);

export const monthsBetween = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
export function addMonths(month: string, count: number) {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return Math.floor(total / 12) + '-' + String(total % 12 + 1).padStart(2, '0');
}
/** Rücklage pro Monat, wie der Server sie rechnen wird (planRate). rate 0: nichts mehr zurückzulegen oder schon fällig. */
export function ratePreview(amount: number, saved: number, due: string, today: string) {
  const months = monthsBetween(today, due), rest = Math.max(0, amount - saved);
  return { months, rest, rate: months > 0 && rest ? Math.ceil(rest / months) : 0 };
}
export type PlanState = 'done' | 'full' | 'missing' | 'soon' | 'ok';
export function planState(plan: Plan, today: string): { state: PlanState; missing: number; days: number; dueNow: boolean } {
  const days = Math.round((Date.parse(plan.due + '-15T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 864e5), dueNow = !!plan.dueNow || plan.due <= today.slice(0, 7);
  const missing = plan.status === 'open' && dueNow ? Math.max(0, plan.amount - plan.covered) : 0;
  return { days: Math.max(0, days), dueNow, missing, state: plan.status === 'done' ? 'done' : plan.covered >= plan.amount ? 'full' : missing ? 'missing' : days < 45 ? 'soon' : 'ok' };
}

export interface TxFilter { q: string; kind: 'all' | 'out' | 'in'; category: string }
export function filterTransactions(list: Transaction[], { q, kind, category }: TxFilter) {
  const text = q.trim().toLowerCase();
  return list.filter(t => (kind === 'all' || t.kind === (kind === 'out' ? 'aus' : 'ein')) && (!category || (t.kind === 'aus' && t.category === category))
    && (!text || [t.name, t.text, t.label, t.short].join(' ').toLowerCase().includes(text)));
}
/** Umbuchungen, Zurückgegebenes und Hinweise zählen weder als Eingang noch als Ausgabe. */
export const counts = (t: Transaction) => t.kind === 'ein' || t.kind === 'aus';
export const sumOf = (list: Transaction[]) => list.filter(counts).reduce((sum, t) => sum + t.amount, 0);

/** Kurze, lesbare Zeile statt des rohen Buchungstexts: ohne Nummern, Bankkürzel und Wiederholungen des Händlernamens. */
export function tidy(t: Pick<Transaction, 'name' | 'via' | 'text'>): string {
  const norm = (word: string) => word.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
  const names = (t.name + ' ' + (t.via ?? '')).split(/\s+/).map(norm).filter(word => word.length >= 3);
  const text = t.text
    .replace(/PayPal Europe S\.a\.r\.l\. et Cie S\.C\.A\.?/gi, ' ').replace(/\/?PP\.\d+\.PP\/?/gi, ' ')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:]+/g, ' ').replace(/\bKFN \d+ VJ \d+\b/gi, ' ')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{12,30}\b/g, ' ').replace(/\b[A-Z]{4}DE[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g, ' ')
    .replace(/\b(Ihr Einkauf bei|sagt danke|Kartenzahlung|Lastschrift|Folgeb\.?|End-to-End-Ref\.?:?|Mandatsref\.?:?|Gläubiger-ID:?|SEPA)\b/gi, ' ')
    .replace(/\S*\d{4,}\S*/g, ' ');
  const words: string[] = [];
  for (const raw of text.split(/[\s/]+/)) {
    const word = norm(raw);
    if (word.length < 2 || names.some(name => word.includes(name) || name.includes(word)) || words.some(other => norm(other) === word)) continue;
    words.push(raw.replace(/^[.,;:-]+|[.,;:-]+$/g, ''));
  }
  const out = words.filter(Boolean).join(' ');
  if (out.replace(/[^a-zäöüß]/gi, '').length < 4) return '';
  return out.length > 60 ? out.slice(0, 58).trimEnd() + ' …' : out;
}
