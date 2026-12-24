// Buchungen filtern, summieren und nach Monaten ordnen. Ohne React, damit ein Node-Test die Regeln direkt prüfen kann.
import type { Entry, Invoice } from '../../api/types.ts';

export type TypeFilter = 'all' | Entry['type'];
/** year: 'JJJJ' oder 'alle'; month: 'JJJJ-MM' oder leer. */
export interface Filter { text: string; type: TypeFilter; category: string; year: string; month: string; missing: boolean }

/** Aus einer Zahlung zu einer Rechnung entstanden. Solche Buchungen korrigiert man über die Zahlung. */
export const fromPayment = (entry: Pick<Entry, 'id'>) => entry.id.startsWith('invpay:') || entry.id.startsWith('payment:');
/** Gleiche Regel wie die Zahl an „Belege“: Privates und Zahlungen zu Rechnungen brauchen keinen eigenen Beleg. */
export const missesReceipt = (entry: Entry) => !entry.file_name && entry.classification !== 'private' && !fromPayment(entry);

/** Filter aus der Adresse. Ein Monat bringt sein Jahr mit; ohne Angabe gilt das laufende Jahr. */
export function filterOf(query: URLSearchParams, day: string): Filter {
  const type = query.get('art'), month = /^\d{4}-(0[1-9]|1[0-2])$/.test(query.get('monat') ?? '') ? query.get('monat')! : '', year = query.get('jahr') ?? '';
  return {
    text: query.get('q') ?? '', type: type === 'income' || type === 'expense' ? type : 'all', category: query.get('kategorie') ?? '', month,
    year: month ? month.slice(0, 4) : /^\d{4}$/.test(year) || year === 'alle' ? year : day.slice(0, 4), missing: query.get('beleg') === 'fehlt'
  };
}

const matches = (entry: Entry, { text, category, missing }: Filter) => {
  const words = text.trim().toLowerCase();
  return (!category || entry.category === category) && (!missing || missesReceipt(entry)) && (!words || [entry.description, entry.category, entry.note].join(' ').toLowerCase().includes(words));
};
const inPeriod = (entry: Entry, { year, month }: Filter) => month ? entry.date.startsWith(month) : year === 'alle' || entry.date.startsWith(year);
const byDate = (a: Entry, b: Entry) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created);

export function sums(entries: Entry[]) {
  let income = 0, expense = 0, missing = 0;
  for (const entry of entries) { if (entry.type === 'income') income += entry.amount; else expense += entry.amount; if (missesReceipt(entry)) missing++; }
  return { count: entries.length, income, expense, balance: income - expense, missing };
}

/** rows: Treffer; counts: Anzahl je Art bei sonst gleichem Filter; elsewhere: Treffer außerhalb des Zeitraums. */
export function select(entries: Entry[], filter: Filter) {
  const found = entries.filter(entry => matches(entry, filter)), here = found.filter(entry => inPeriod(entry, filter));
  const ofType = (type: TypeFilter, list: Entry[]) => type === 'all' ? list : list.filter(entry => entry.type === type);
  const rows = ofType(filter.type, here).sort(byDate);
  return { rows, counts: { all: here.length, income: ofType('income', here).length, expense: ofType('expense', here).length }, elsewhere: ofType(filter.type, found).length - rows.length };
}

/** Monate, neueste zuerst. Die Summen gelten für den ganzen Monat, auch wenn nur ein Teil der Zeilen gezeigt wird. */
export function byMonth(rows: Entry[], limit: number) {
  const groups = new Map<string, Entry[]>();
  for (const entry of rows) { const key = entry.date.slice(0, 7), list = groups.get(key); if (list) list.push(entry); else groups.set(key, [entry]); }
  let left = limit;
  return [...groups].map(([month, list]) => { const shown = list.slice(0, Math.max(0, left)); left -= shown.length; return { month, shown, ...sums(list) }; }).filter(group => group.shown.length);
}

export const yearsOf = (entries: Entry[], ...always: string[]) => [...new Set([...always.filter(year => /^\d{4}$/.test(year)), ...entries.map(entry => entry.date.slice(0, 4))])].sort().reverse();

export const standardCategories = ['Dienstleistungen', 'Warenverkauf', 'Material & Waren', 'Software & Abos', 'Büro & Telefon', 'Fahrtkosten', 'Versicherungen', 'Sonstiges'];
/** Die festen Kategorien und alles, was schon einmal benutzt wurde. */
export const categoriesOf = (entries: Entry[]) => [...standardCategories, ...[...new Set(entries.map(entry => entry.category))].filter(name => name && !standardCategories.includes(name)).sort((a, b) => a.localeCompare(b, 'de'))];

/** Zählt eine Buchung zum Umsatz nach § 19 UStG? 2 steht für ältere Buchungen ohne Angabe. */
export const countsAsTurnover = (entry: Pick<Entry, 'turnover' | 'type' | 'classification'>) => entry.turnover === 1 || (entry.turnover === 2 && entry.type === 'income' && entry.classification === 'operating');

/** Rechnung und Zahlung zu jeder Buchung, die aus einer Zahlung stammt. */
export function paymentsByEntry(invoices: Invoice[]) {
  const found = new Map<string, { invoice: Invoice; paymentId: string }>();
  for (const invoice of invoices) for (const payment of invoice.payments) found.set(payment.entry_id, { invoice, paymentId: payment.id });
  return found;
}

/** Prüft einen gewählten Beleg wie der Server. Gibt den Hinweis zurück oder null, wenn alles passt. */
export const receiptProblem = (file: { name: string; size: number }) =>
  file.size > 10 * 1024 * 1024 ? 'Der Beleg darf höchstens 10 MB groß sein.' : /\.(pdf|jpe?g|png|xml)$/i.test(file.name) ? null : 'Bitte PDF, JPG, PNG oder XML auswählen.';
