// Antwort von GET /api/local/finance (server/finance/finance.ts, view). Beträge in Cent, Tage 'JJJJ-MM-TT', Monate 'JJJJ-MM'.
export type Interval = 'weekly' | 'biweekly' | 'fourweekly' | 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';
type Direction = 'in' | 'out';

export interface CategorySum { id: string; label: string; amount: number; count: number }
export interface Transaction {
  /** Dieselbe Kennung wie auf der Seite Bankkonto. */
  id: string;
  date: string; amount: number; name: string;
  /** Händler, für den eine geänderte Kategorie gilt. */
  key: string;
  via: string | null;
  kind: 'ein' | 'aus' | 'intern' | 'storno' | 'hinweis';
  category: string; label: string; text: string;
  /** Kurze Zeile „wofür“, aus der Bestellmail oder von der KI. */
  short: string;
  business: boolean;
  /** Zugehöriges Abo oder feste Zahlung. */
  item: string | null;
}
export interface Item {
  id: string; key: string; name: string; category: string; label: string; direction: Direction;
  amount: number; previous: number | null; interval: Interval; intervalLabel: string; perMonth: number;
  count: number; first: string; last: string; next: string | null;
  status: 'active' | 'candidate' | 'lapsed' | 'ended' | 'onetime';
  note: string; ended: string | null; manual: boolean; business: boolean;
}
export interface Upcoming { date: string; /** Eigentlicher Termin, wenn er schon vorbei ist. */ due?: string; itemId: string; name: string; category: string; direction: Direction; amount: number }
export interface Question { id: string; item_key: string; kind: 'fehlt' | 'neu' | 'preis' | 'trotzdem' | 'kuendigung'; title: string; text: string; item: string | null }
export interface Plan {
  id: string; name: string; amount: number; due: string; saved: number; status: 'open' | 'done';
  /** Rücklage pro Monat und Monate bis zum Ziel. */
  rate: number; months: number; dueNow?: boolean;
  /** Bis heute rechnerisch zurückgelegt. */
  covered: number;
}
export interface OutlookRow {
  month: string; income: number; internal: number; incomeSoFar: number; incomeExpected: number; spent: number; fixedOut: number;
  /** null, solange für einen Durchschnitt zu wenige Umsätze da sind. */
  everyday: number | null;
  reserve: number; purchases: number; fromReserve: number; free: number;
  parts: { id: string; name: string; kind: 'kauf' | 'ruecklage'; amount: number }[];
}
export interface Finance {
  today: string; month: string; months: string[]; isCurrent: boolean; hasBank: boolean; firstDate: string | null; lastDate: string | null; accounts: number;
  summary: {
    income: number; spent: number; internal: number; reversed: number; categories: CategorySum[]; incomeCategories: CategorySum[];
    previous: { month: string; income: number; spent: number; hasData: boolean }; restOut: number; restIn: number;
  };
  series: { current: number[]; previous: number[]; days: number };
  transactions: Transaction[]; items: Item[]; upcoming: Upcoming[]; questions: Question[]; plans: Plan[];
  outlook: { everydayPerMonth: number | null; rows: OutlookRow[] };
  openInvoices: { count: number; amount: number };
  categories: { id: string; label: string }[];
  /** Händler, die noch unter „Sonstiges“ stehen. */
  unknown: number;
  /** Umsätze, denen noch eine kurze Zeile fehlt. */
  labelsOpen: number;
  signals: { at: string; kind: string; provider: string; summary: string }[];
}
