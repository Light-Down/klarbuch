// Rechnung der Jahresübersicht, unverändert aus report2.js übernommen. Ohne React und ohne eigene Importe, damit der Test
// (tests/neu/berichte.mjs) sie Cent für Cent mit der alten Ansicht vergleichen kann. Beträge in Cent.
import type { Entry } from '../../api/types';

export const shortMonths = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
type Row = Pick<Entry, 'date' | 'type' | 'amount' | 'category' | 'classification' | 'file_name'>;
const sum = (rows: Row[]) => rows.reduce((total, row) => total + row.amount, 0);

export const entriesOfYear = <T extends Row>(entries: T[], year: number) => entries.filter(entry => entry.date.startsWith(year + '-'));

/** Zahlen eines Jahres. Private Vorgänge zählen nirgends mit, auch nicht bei den Kategorien. */
export function yearFigures(entries: Row[], year: number) {
  const rows = entriesOfYear(entries, year).filter(row => row.classification !== 'private');
  const incomeRows = rows.filter(row => row.type === 'income'), expenseRows = rows.filter(row => row.type === 'expense');
  const income = sum(incomeRows), expense = sum(expenseRows), surplus = income - expense;
  const months = shortMonths.map((_, index) => {
    const inMonth = (row: Row) => Number(row.date.slice(5, 7)) === index + 1;
    return { income: sum(incomeRows.filter(inMonth)), expense: sum(expenseRows.filter(inMonth)), count: rows.filter(inMonth).length };
  });
  const best = months.reduce((top, item, index) => item.income > months[top]!.income ? index : top, 0);
  const byCategory = new Map<string, number>();
  for (const row of expenseRows) byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amount);
  const categories = [...byCategory].map(([name, amount]) => ({ name, amount, percent: Math.round(amount / (expense || 1) * 100) })).sort((a, b) => b.amount - a.amount);
  return {
    income, expense, surplus, months, categories,
    incomeCount: incomeRows.length, expenseCount: expenseRows.length, count: rows.length, receipts: rows.filter(row => row.file_name).length,
    /** Anteil des Überschusses an den Einnahmen in Prozent, null ohne Einnahmen. */
    share: income ? Math.round(surplus / income * 100) : null,
    /** Monat (0 bis 11) mit den höchsten Einnahmen, null ohne Einnahmen. */
    best: months[best]!.income ? best : null
  };
}

/** Auswahl der Jahre wie bisher: nächstes Jahr bis 2020. */
export const reportYears = (today: string) => Array.from({ length: Number(today.slice(0, 4)) + 1 - 2019 }, (_, index) => Number(today.slice(0, 4)) + 1 - index);
/** Jahr aus der Adresse, sonst das laufende. */
export const pickYear = (text: string | null, today: string) => reportYears(today).find(year => String(year) === text) ?? Number(today.slice(0, 4));
/** Monat 'JJJJ-MM' aus der Adresse, sonst der laufende. */
export const pickMonth = (text: string | null, today: string) => text && /^\d{4}-(0[1-9]|1[0-2])$/.test(text) && reportYears(today).includes(Number(text.slice(0, 4))) ? text : today.slice(0, 7);
export const shiftMonth = (month: string, by: number) => {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return Math.floor(at / 12) + '-' + String(at % 12 + 1).padStart(2, '0');
};
