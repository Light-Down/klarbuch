// Kennzahlen der Übersicht. Gleiche Rechnung wie in der alten Ansicht (overview2.js), ohne React, damit Tests sie direkt prüfen.
import type { BankNotes, Entry, Invoice, InvoiceData } from '../../api/types';
import { daysBetween, euro, euroWhole, monthNames } from '../../lib/format.ts';

export interface Month { income: number; expense: number; incomes: number; expenses: number }
export interface Bill { invoice: Invoice; data: InvoiceData; cancelled: boolean; overdue: boolean }

const isPayment = (entry: Entry) => entry.id.startsWith('invpay:') || entry.id.startsWith('payment:');
/** Buchungen des Jahres, ohne Privates. */
export const businessEntries = (entries: Entry[], year: number) => entries.filter(entry => entry.date.startsWith(year + '-') && entry.classification !== 'private');

export function monthly(entries: Entry[], year: number): Month[] {
  const months = Array.from({ length: 12 }, () => ({ income: 0, expense: 0, incomes: 0, expenses: 0 }));
  for (const entry of businessEntries(entries, year)) {
    const month = months[Number(entry.date.slice(5, 7)) - 1]!;
    if (entry.type === 'income') { month.income += entry.amount; month.incomes++; } else { month.expense += entry.amount; month.expenses++; }
  }
  return months;
}
const used = (month: Month) => month.income > 0 || month.expense > 0;

/** Im laufenden Jahr der aktuelle Monat, sonst der letzte mit Buchungen. */
export function focusMonth(months: Month[], year: number, day: string) {
  if (day.startsWith(year + '-')) return Number(day.slice(5, 7)) - 1;
  const last = months.findLastIndex(used);
  return last < 0 ? 11 : last;
}

/** before: Vormonat (null im Januar); average: Schnitt der Ausgaben seit dem ersten Monat mit Buchungen, 0 ohne Vergleich. */
export function yearFigures(months: Month[], focus: number) {
  const sum = (key: 'income' | 'expense') => months.reduce((total, month) => total + month[key], 0), income = sum('income'), expense = sum('expense');
  const first = months.findIndex(used), earlier = first >= 0 && first < focus ? months.slice(first, focus) : [];
  const average = earlier.length ? earlier.reduce((total, month) => total + month.expense, 0) / earlier.length : 0, now = months[focus]!;
  return {
    income, expense, surplus: income - expense, now, before: focus > 0 ? months[focus - 1]! : null,
    average, percent: average > 0 ? Math.round((now.expense - average) / average * 100) : null
  };
}

export const bills = (invoices: Invoice[], day: string): Bill[] => invoices.flatMap(invoice => {
  const data = JSON.parse(invoice.data) as InvoiceData;
  return data.draftDeletedAt ? [] : [{ invoice, data, cancelled: invoice.status === 'cancelled' || invoice.kind === 'cancellation', overdue: !!data.dueDate && data.dueDate < day }];
});
const unpaid = (list: Bill[]) => list.filter(bill => bill.invoice.number && !bill.cancelled && bill.invoice.remaining > 0);
export function openBills(list: Bill[]) {
  const open = unpaid(list), late = open.filter(bill => bill.overdue), sum = (rows: Bill[]) => rows.reduce((total, bill) => total + bill.invoice.remaining, 0);
  return { count: open.length, sum: sum(open), lateCount: late.length, lateSum: sum(late) };
}

export interface Todo { key: string; kind: 'invoice' | 'bank' | 'ask' | 'receipt' | 'draft'; tone?: 'bad' | 'warn'; text: string; sub: string; action: string; to: string }
const invoicePath = (bill: Bill) => 'invoices/' + encodeURIComponent(bill.invoice.id), names = (list: Bill[]) => list.slice(0, 2).map(bill => bill.data.customer).join(', ') + (list.length > 2 ? ' …' : '');

export function invoiceTodos(list: Bill[], day: string): { late: Todo[]; rest: Todo[] } {
  const late = unpaid(list).filter(bill => bill.overdue).sort((a, b) => a.data.dueDate.localeCompare(b.data.dueDate)).map((bill): Todo => {
    const days = daysBetween(bill.data.dueDate, day), what = bill.invoice.kind === 'advance' ? 'Anzahlung' : bill.invoice.kind === 'final' ? 'Schlussrechnung' : 'Rechnung';
    return { key: bill.invoice.id, kind: 'invoice', tone: 'bad', text: what + ' von ' + bill.data.customer + ' ist ' + (days === 1 ? 'einen Tag' : days + ' Tage') + ' überfällig.', sub: bill.invoice.number + ' · ' + euro(bill.invoice.remaining), action: 'Ansehen', to: invoicePath(bill) };
  });
  const rest: Todo[] = [];
  const drafts = list.filter(bill => !bill.invoice.number && !bill.data.historical).sort((a, b) => a.invoice.created.localeCompare(b.invoice.created)), [draft] = drafts;
  if (draft && drafts.length === 1) {
    const days = daysBetween(draft.invoice.created.slice(0, 10), day);
    rest.push({ key: 'draft', kind: 'draft', text: days > 0 ? 'Ein Rechnungsentwurf wartet seit ' + (days === 1 ? 'einem Tag' : days + ' Tagen') + '.' : 'Ein Rechnungsentwurf wartet aufs Ausstellen.', sub: draft.data.customer + ' · ' + euro(draft.invoice.total), action: 'Öffnen', to: invoicePath(draft) });
  } else if (drafts.length) rest.push({ key: 'draft', kind: 'draft', text: drafts.length + ' Rechnungsentwürfe warten aufs Ausstellen.', sub: names(drafts), action: 'Öffnen', to: 'invoices' });
  // Anzahlungen, zu denen es schon eine Schlussrechnung gibt (auch als Entwurf).
  const settled = new Set(list.filter(bill => bill.invoice.kind === 'final' && bill.invoice.status !== 'cancelled').flatMap(({ data }) => [...data.advanceIds ?? [], ...data.sourceAdvanceId ? [data.sourceAdvanceId] : []]));
  const waiting = list.filter(({ invoice, data }) => invoice.kind === 'advance' && invoice.status === 'paid' && !data.historical && !settled.has(invoice.id)), [advance] = waiting;
  if (advance) rest.push({ key: 'final', kind: 'invoice', text: waiting.length === 1 ? 'Anzahlung von ' + advance.data.customer + ' ist bezahlt, die Schlussrechnung fehlt noch.' : waiting.length + ' Anzahlungen sind bezahlt, die Schlussrechnungen fehlen noch.', sub: waiting.slice(0, 2).map(bill => bill.invoice.number).join(', '), action: 'Öffnen', to: waiting.length === 1 ? invoicePath(advance) : 'invoices' });
  return { late, rest };
}

export function bankTodos(notes: BankNotes): Todo[] {
  return [
    ...notes.waiting > 0 ? [{ key: 'bank', kind: 'bank', tone: 'warn', text: notes.waiting === 1 ? 'Ein Bankumsatz braucht einen Blick.' : notes.waiting + ' Bankumsätze brauchen einen Blick.', sub: 'Buchen, zuordnen oder ausblenden', action: 'Prüfen', to: 'bank' } as const] : [],
    ...notes.open > 0 ? [{ key: 'ask', kind: 'ask', tone: 'warn', text: notes.open === 1 ? 'Eine Rückfrage wartet auf deine Antwort.' : notes.open + ' Rückfragen warten auf deine Antwort.', sub: 'Klarbuch war sich nicht sicher', action: 'Antworten', to: 'ki' } as const] : []
  ];
}

export function receiptTodo(entries: Entry[], year: number): Todo[] {
  const missing = businessEntries(entries, year).filter(entry => entry.type === 'expense' && !entry.file_name && !isPayment(entry));
  if (!missing.length) return [];
  return [{ key: 'receipts', kind: 'receipt', tone: 'warn', text: missing.length === 1 ? 'Zu einer Ausgabe fehlt noch der Beleg.' : 'Zu ' + missing.length + ' Ausgaben fehlt noch der Beleg.', sub: 'zusammen ' + euro(missing.reduce((sum, entry) => sum + entry.amount, 0)), action: 'Nachreichen', to: 'entries?art=expense&beleg=fehlt&jahr=' + year }];
}

export interface Point { month: number; total: number; forecast: boolean }
/** Überschuss Monat für Monat aufgelaufen. Prognose: Schnitt der letzten drei abgeschlossenen Monate, höchstens drei Monate weit. */
export function cashflow(months: Month[], year: number, day: string) {
  const running = day.startsWith(year + '-'), last = running ? Number(day.slice(5, 7)) - 1 : 11;
  let first = months.findIndex(used); if (first < 0) first = Math.max(0, last - 5);
  first = Math.min(first, Math.max(0, last - 3));
  const shown = Array.from({ length: last - first + 1 }, (_, index) => first + index), net = (month: number) => months[month]!.income - months[month]!.expense;
  const closed = shown.filter(month => month < last).slice(-3), average = closed.length ? closed.reduce((sum, month) => sum + net(month), 0) / closed.length : 0;
  let total = 0;
  const points: Point[] = shown.map(month => ({ month, total: total += net(month), forecast: false }));
  if (running && closed.length >= 2) for (let step = 1; step <= Math.min(3, 11 - last); step++) points.push({ month: last + step, total: total + average * step, forecast: true });
  return { first, last, shown, points, averaged: closed.length };
}

/** Skala mit runden Schritten, die immer die Null enthält. */
export function scale(values: number[]) {
  const low = Math.min(0, ...values), high = Math.max(0, ...values), raw = (high - low) / 4 || 10000, power = 10 ** Math.floor(Math.log10(raw)), step = ([1, 2, 2.5, 5].find(size => raw / power <= size) ?? 10) * power;
  const from = Math.floor(low / step) * step, ticks = [from]; while (ticks.at(-1)! < high) ticks.push(ticks.at(-1)! + step);
  return { from, to: ticks.at(-1)! === from ? from + step : ticks.at(-1)!, ticks };
}

export interface TaxSummary { year: number; current: number; previousRecorded: number; prior: number; founding: boolean; status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok'; config: { startYear?: number; priorTurnover?: number; estimatedTax?: number; paidAdvances?: number } }
export interface Limit { name: string; value: number; limit: number; meaning: string; warn: boolean; notes: { text: string; bad?: boolean }[] }
const small = 2_500_000, big = 10_000_000;

/** Grenzen nach § 19 UStG: 25.000 € als Vorjahresumsatz, 100.000 € im laufenden Jahr, im Gründungsjahr 25.000 €. */
export function limits(tax: TaxSummary): Limit[] {
  const { current, year } = tax, next: Limit['notes'] = current > small ? [{ text: 'Für ' + (year + 1) + ' fällt die Kleinunternehmerregelung damit voraussichtlich weg. Bitte steuerlich klären.', bad: true }]
    : current >= small * .8 ? [{ text: 'Bei weiteren ' + euroWhole(small - current) + ' Umsatz überschreitest du die Grenze für ' + (year + 1) + '.' }] : [];
  const first = { name: 'Umsatz ' + year, value: current, limit: small, meaning: 'Zählt als Vorjahr für ' + (year + 1), warn: current >= small * .8, notes: next };
  if (tax.founding) return [{ ...first, notes: [...next, { text: 'Gründungsjahr: Hier gilt die Grenze von ' + euroWhole(small) + ' schon im laufenden Jahr.' }] }];
  return [first, { name: 'Laufendes Jahr', value: current, limit: big, meaning: 'Ab ' + euroWhole(big) + ' endet der Status sofort', warn: current >= big * .8, notes: [{ text: 'Vorjahr ' + (year - 1) + ': ' + euroWhole(tax.prior) + (tax.prior > small ? ', über ' + euroWhole(small) + '.' : ''), bad: tax.prior > small }] }];
}

export interface Reserve { month: string; year: number; rate: number; monthIncome: number; monthReserve: number; payments: { id: string; date: string; description: string; amount: number; reserve: number }[]; stillOpen: number; owed: number; uncertain: boolean }
export function saved(reserve: Reserve) {
  const goal = Math.max(0, reserve.owed), done = Math.max(0, goal - reserve.stillOpen);
  return { goal, done, percent: goal ? Math.min(100, Math.round(done / goal * 100)) : 0 };
}

export const monthShort = (index: number) => monthNames[index]!.slice(0, 3);
