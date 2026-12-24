// Rechnen für den Finanzbereich: Tage und Monate, Rhythmus, Monatssummen, Vorschau, Rücklagen, Ausblick.
// Ohne Node-Module, weil auch die Oberfläche (web/src/screens/finance) diese Datei benutzt.
// Beträge in Cent, Tage 'JJJJ-MM-TT', Monate 'JJJJ-MM'.

// ---------- Kategorien und Rhythmus ----------
export const CATEGORIES = {
  wohnen: 'Wohnen & Energie',
  lebensmittel: 'Lebensmittel & Drogerie',
  essen: 'Essen gehen & Lieferdienst',
  mobil: 'Auto & Unterwegs',
  abos: 'Abos & Software',
  telefon: 'Handy & Internet',
  versicherung: 'Versicherungen',
  gesundheit: 'Gesundheit & Sport',
  shopping: 'Einkäufe & Kleidung',
  freizeit: 'Freizeit',
  personen: 'An Personen',
  bargeld: 'Bargeld',
  gebuehren: 'Bank & Gebühren',
  behoerde: 'Ämter & Beiträge',
  sonstiges: 'Sonstiges',
  gehalt: 'Lohn & Gehalt',
  kunden: 'Kundenzahlungen',
  leistung: 'Leistungen & Erstattungen',
  eingang: 'Sonstige Eingänge',
} as Record<string, string>;
export const isIncome = (category: string | null) => ['gehalt', 'kunden', 'leistung', 'eingang'].includes(category ?? '');
export const spendingCategories = Object.entries(CATEGORIES)
  .filter(([id]) => !isIncome(id))
  .map(([id, label]) => ({ id, label }));

export type Interval = 'weekly' | 'biweekly' | 'fourweekly' | 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';
interface Rhythm {
  label: string;
  days?: number;
  months?: number;
  perMonth: number;
  /** Wartefrist in Tagen. */ grace: number;
}
export const INTERVALS: Record<Interval, Rhythm> = {
  weekly: { label: 'wöchentlich', days: 7, perMonth: 52 / 12, grace: 4 },
  biweekly: { label: 'alle 2 Wochen', days: 14, perMonth: 26 / 12, grace: 5 },
  fourweekly: { label: 'alle 4 Wochen', days: 28, perMonth: 13 / 12, grace: 7 },
  monthly: { label: 'monatlich', months: 1, perMonth: 1, grace: 8 },
  quarterly: { label: 'vierteljährlich', months: 3, perMonth: 1 / 3, grace: 14 },
  halfyearly: { label: 'halbjährlich', months: 6, perMonth: 1 / 6, grace: 18 },
  yearly: { label: 'jährlich', months: 12, perMonth: 1 / 12, grace: 21 },
};
export const isInterval = (value: unknown): value is Interval => typeof value === 'string' && Object.hasOwn(INTERVALS, value);
export const rhythm = (interval: Interval) => INTERVALS[interval] || INTERVALS.monthly;
export const perMonth = (item: Record<string, any>) => Math.round(item.amount * rhythm(item.interval).perMonth);

// ---------- Datum (ISO-Tage, ohne Zeitzonen-Fallen) ----------
const toMs = (day: string) => Date.parse(day + 'T00:00:00Z');
export const isDay = (value: unknown): value is string => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !isNaN(toMs(String(value)));
export const addDays = (day: string, count: number) => new Date(toMs(day) + count * 864e5).toISOString().slice(0, 10);
export const diffDays = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / 864e5);
export const monthOf = (day: string) => day.slice(0, 7);
const monthNumber = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
export function addMonths(month: string, count: number) {
  const total = monthNumber(month) + count;
  return String(Math.floor(total / 12)).padStart(4, '0') + '-' + String((total % 12) + 1).padStart(2, '0');
}
export const monthDiff = (from: string, to: string) => monthNumber(to) - monthNumber(from);
export const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
/** Gleicher Tag im Zielmonat; den 31. gibt es nicht überall, dann der letzte Tag. */
const sameDayIn = (month: string, day: number) => month + '-' + String(Math.min(day, lastDay(month))).padStart(2, '0');
export const monthEnd = (month: string) => sameDayIn(month, 31);
export function nextDate(date: string, interval: Interval) {
  const { days, months = 1 } = rhythm(interval);
  return days ? addDays(date, days) : sameDayIn(addMonths(monthOf(date), months), Number(date.slice(8, 10)));
}
/** Der erste Termin ab date, der nicht vor from liegt. */
export function comingFrom(date: string, interval: Interval, from: string) {
  while (date < from) date = nextDate(date, interval);
  return date;
}

// ---------- Umsätze, Posten und Pläne ----------
export type Direction = 'in' | 'out';
/** 'intern' sind Umbuchungen im Konto, 'storno' Rücklastschriften samt Abbuchung. Beide zählen weder als Einnahme noch als Ausgabe. */
export type Kind = 'ein' | 'aus' | 'intern' | 'storno' | 'hinweis';
export interface Tx {
  id: string;
  date: string;
  amount: number;
  kind: Kind;
  category: string;
}
/** Ein Posten (Abo, feste Zahlung, regelmäßiger Eingang), wie er in finance_items steht. */
export interface StoredItem {
  id: string;
  key: string;
  merchant: string;
  name: string;
  category: string;
  direction: Direction;
  amount: number;
  previous: number | null;
  interval: Interval;
  count: number;
  first_seen: string;
  last_seen: string;
  next_due: string;
  status: 'active' | 'candidate' | 'lapsed' | 'ended' | 'onetime';
  basis: string;
  user_state: string | null;
  user_name: string | null;
  user_interval: Interval | null;
  ended_at: string | null;
  snooze_until: string | null;
  note: string;
  manual: 0 | 1;
  business: 0 | 1;
  tx_ids?: string[];
}
export interface StoredPlan {
  id: string;
  name: string;
  amount: number;
  due: string;
  start: string;
  saved: number;
  note: string;
  status: 'open' | 'done';
}

const total = <T>(list: T[], amount: (item: T) => number) => list.reduce((sum, item) => sum + amount(item), 0);

export interface CategorySum {
  id: string;
  label: string;
  amount: number;
  count: number;
}
export function monthSummary(txs: Tx[], month: string) {
  const inMonth = txs.filter(t => t.date.startsWith(month)),
    of = (kind: Kind) => inMonth.filter(t => t.kind === kind);
  const byCategory = (kind: Kind) => {
    const sums = new Map<string, CategorySum>();
    for (const t of of(kind)) {
      const sum = sums.get(t.category) ?? { id: t.category, label: CATEGORIES[t.category] || t.category, amount: 0, count: 0 };
      sum.amount += Math.abs(t.amount);
      sum.count++;
      sums.set(t.category, sum);
    }
    return [...sums.values()].sort((a, b) => b.amount - a.amount);
  };
  const sum = (kind: Kind) => total(of(kind), t => t.amount);
  return {
    month,
    income: sum('ein'),
    spent: -sum('aus'),
    internal: sum('intern'),
    reversed: of('storno').filter(t => t.amount < 0).length,
    categories: byCategory('aus'),
    incomeCategories: byCategory('ein'),
    count: of('aus').length + of('ein').length,
  };
}
/** Ausgaben je Tag aufaddiert (für die Verlaufslinie), bis zum Monatsende oder bis zum Tag until. */
export function cumulative(txs: Tx[], month: string, until: string | null = null) {
  const perDay = Array<number>(until?.startsWith(month) ? Number(until.slice(8, 10)) : lastDay(month)).fill(0);
  for (const t of txs) {
    const day = Number(t.date.slice(8, 10)) - 1;
    if (t.kind === 'aus' && t.date.startsWith(month) && day < perDay.length) perDay[day]! -= t.amount;
  }
  let sum = 0;
  return perDay.map(amount => (sum += amount));
}

/** Nächster Termin eines Postens; „kommt noch“ schiebt ihn hinaus. */
export const dueOf = (item: StoredItem) => (item.snooze_until && item.snooze_until > item.next_due ? item.snooze_until : item.next_due);
export interface Upcoming {
  date: string;
  /** Eigentlicher Termin, wenn er schon vorbei ist. */
  due?: string;
  key: string;
  itemId: string;
  name: string;
  category: string;
  direction: Direction;
  amount: number;
}
/** Kommende Termine aktiver Posten von from bis to. Ein überfälliger Termin in der Wartefrist steht mit due am Tag from. */
export function upcoming(items: StoredItem[], from: string, to: string, overdue = true) {
  const out: Upcoming[] = [];
  for (const item of items) {
    if (item.status !== 'active') continue;
    const { key, id: itemId, name, category, direction, amount } = item,
      first = dueOf(item);
    const stop = item.ended_at && item.ended_at < to ? item.ended_at : to;
    for (let date = first, guard = 0; date <= stop && guard < 120; date = nextDate(date, item.interval), guard++) {
      if (date >= from) out.push({ date, key, itemId, name, category, direction, amount });
      else if (date === first && overdue) out.push({ date: from, due: date, key, itemId, name, category, direction, amount });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}
export const sumUp = (list: Upcoming[], direction: Direction) =>
  total(
    list.filter(u => u.direction === direction),
    u => u.amount,
  );

type Rate = Pick<StoredPlan, 'amount' | 'saved' | 'start' | 'due' | 'status'>;
/** Rücklage je Monat für einen Plan: Restbetrag (ohne Startguthaben) verteilt auf die Monate von start bis vor dem Zielmonat. */
export function planRate(plan: Rate): { rate: number; months: number; rest: number; dueNow?: boolean } {
  const rest = Math.max(0, plan.amount - plan.saved),
    months = Math.max(0, monthDiff(plan.start, plan.due));
  if (plan.status !== 'open' || !rest) return { rate: 0, months, rest };
  return months ? { rate: Math.ceil(rest / months), months, rest } : { rate: 0, months, rest, dueNow: true };
}
/** Was bis zum Monat month rechnerisch zurückgelegt ist (Startguthaben plus die Raten der Monate davor). */
export function planCovered(plan: Rate, month: string) {
  const { rate, months } = planRate(plan);
  return Math.min(plan.amount, plan.saved + rate * Math.min(Math.max(0, monthDiff(plan.start, month)), months));
}

export interface OutlookRow {
  month: string;
  income: number;
  internal: number;
  incomeSoFar: number;
  incomeExpected: number;
  spent: number;
  fixedOut: number;
  /** null, solange für einen Durchschnitt zu wenige Umsätze da sind. */
  everyday: number | null;
  reserve: number;
  purchases: number;
  fromReserve: number;
  free: number;
  parts: { id: string; name: string; kind: 'kauf' | 'ruecklage'; amount: number; fromReserve?: number }[];
}
/**
 * Ausblick ab dem laufenden Monat: feste Eingänge und Ausgaben aus den Posten, übliche Alltagsausgaben
 * (Durchschnitt der letzten vollen Wochen ohne feste Posten), Rücklagen und fällige Anschaffungen.
 */
export function outlook({
  items,
  plans,
  txs,
  today,
  months,
}: {
  items: StoredItem[];
  plans: StoredPlan[];
  txs: Tx[];
  today: string;
  months: number;
}) {
  const fixed = new Set(items.filter(item => item.direction === 'out').flatMap(item => item.tx_ids ?? []));
  // Alltag: alle Ausgaben der letzten bis zu 90 Tage, die zu keinem festen Posten gehören, auf 30 Tage umgerechnet.
  const first = txs.reduce((day, t) => (t.date < day ? t.date : day), today),
    limit = addDays(today, -90),
    since = limit > first ? limit : first;
  const span = Math.max(1, diffDays(since, today) + 1);
  const variable = -total(
    txs.filter(t => t.kind === 'aus' && t.date >= since && t.date <= today && !fixed.has(t.id)),
    t => t.amount,
  );
  const everydayPerMonth = span >= 14 ? Math.round((variable / span) * 30) : null;
  const rows = Array.from({ length: months }, (_, index): OutlookRow => {
    const month = addMonths(monthOf(today), index),
      current = index === 0;
    const ups = upcoming(items, current ? today : month + '-01', monthEnd(month), current);
    const fixedOut = sumUp(ups, 'out'),
      incomeExpected = sumUp(ups, 'in');
    // Umbuchungen im Konto (zurückgehalten oder wieder freigegeben) zählen im laufenden Monat mit: Sie ändern, was verfügbar ist.
    const { income: incomeSoFar, spent, internal } = current ? monthSummary(txs, month) : { income: 0, spent: 0, internal: 0 };
    const share = current ? (lastDay(month) - Number(today.slice(8, 10))) / lastDay(month) : 1;
    const everyday = everydayPerMonth === null ? null : Math.round(everydayPerMonth * share);
    const parts: OutlookRow['parts'] = [];
    for (const plan of plans.filter(item => item.status === 'open')) {
      const { id, name, amount } = plan,
        covered = planCovered(plan, month);
      if (plan.due === month || (current && plan.due < month)) parts.push({ id, name, kind: 'kauf', amount, fromReserve: covered });
      else if (plan.due > month && plan.start <= month) {
        const part = Math.max(0, Math.min(planRate(plan).rate, amount - covered));
        if (part) parts.push({ id, name, kind: 'ruecklage', amount: part });
      }
    }
    const reserve = total(
      parts.filter(part => part.kind === 'ruecklage'),
      part => part.amount,
    );
    const purchases = total(
        parts.filter(part => part.kind === 'kauf'),
        part => part.amount,
      ),
      fromReserve = total(parts, part => part.fromReserve ?? 0);
    const income = incomeSoFar + incomeExpected;
    const free = income + internal - spent - fixedOut - (everyday ?? 0) - reserve - (purchases - fromReserve);
    return {
      month,
      income,
      internal,
      incomeSoFar,
      incomeExpected,
      spent,
      fixedOut,
      everyday,
      reserve,
      purchases,
      fromReserve,
      free,
      parts,
    };
  });
  return { everydayPerMonth, rows };
}

// ---------- Antwort von GET /api/local/finance ----------
export interface Transaction extends Tx {
  name: string;
  /** Händler, für den eine geänderte Kategorie gilt. */
  key: string;
  via: string | null;
  label: string;
  text: string;
  /** Kurze Zeile „wofür“, aus der Bestellmail oder von der KI. */
  short: string;
  business: boolean;
  /** Zugehöriges Abo oder feste Zahlung. */
  item: string | null;
}
export interface Item extends Pick<
  StoredItem,
  'id' | 'key' | 'name' | 'category' | 'direction' | 'amount' | 'previous' | 'interval' | 'count' | 'status' | 'basis' | 'note'
> {
  label: string;
  intervalLabel: string;
  perMonth: number;
  first: string;
  last: string;
  next: string | null;
  ended: string | null;
  manual: boolean;
  business: boolean;
  confirmed: boolean;
}
export interface Question {
  id: string;
  item_key: string;
  kind: 'fehlt' | 'neu' | 'preis' | 'trotzdem' | 'kuendigung';
  title: string;
  text: string;
  created: string;
  item: string | null;
}
/** rate: Rücklage pro Monat, months: Monate bis zum Ziel, covered: bis heute rechnerisch zurückgelegt. */
export type Plan = StoredPlan & ReturnType<typeof planRate> & { covered: number };
export interface Finance {
  today: string;
  month: string;
  months: string[];
  isCurrent: boolean;
  hasBank: boolean;
  firstDate: string | null;
  lastDate: string | null;
  accounts: number;
  summary: ReturnType<typeof monthSummary> & {
    previous: { month: string; income: number; spent: number; hasData: boolean };
    restOut: number;
    restIn: number;
    fixedPerMonth: number;
    fixedCount: number;
  };
  series: { current: number[]; previous: number[]; days: number };
  transactions: Transaction[];
  items: Item[];
  upcoming: Upcoming[];
  questions: Question[];
  plans: Plan[];
  outlook: ReturnType<typeof outlook>;
  openInvoices: { count: number; amount: number };
  categories: { id: string; label: string }[];
  /** Händler, die noch unter „Sonstiges“ stehen. */
  unknown: number;
  /** Umsätze, denen noch eine kurze Zeile fehlt. */
  labelsOpen: number;
  signals: { at: string; kind: string; provider: string; summary: string; subject: string }[];
}
