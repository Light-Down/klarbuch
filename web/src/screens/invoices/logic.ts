// Regeln der Rechnungsliste ohne React (Test: tests/neu/rechnungen-liste.mjs).
import type { Invoice, InvoiceData, Payment } from '../../api/types.ts';
import { date, daysBetween, euro } from '../../lib/format.ts';
import { plannedDay } from '../../lib/planned.ts';

/** Stornorechnungen kommen vom Server mit dem Zustand „issued“. */
export type Row = Omit<Invoice, 'status'> & { status: Invoice['status'] | 'issued' };

/** Felder aus Invoice.data, die Liste und Einzelansicht zusätzlich brauchen. */
export interface Data extends Omit<InvoiceData, 'historical'> {
  customerAddress?: string; customerEmail?: string; sender?: string; iban?: string; intro?: string; note?: string;
  advances?: { id?: string; number: string; total: number; date?: string }[];
  brandSnapshot?: { name: string };
  originalNumber?: string; correctionReason?: string;
  sourceContractId?: string; sourceContractNumber?: string;
  externalImport?: { paymentDiscrepancy?: boolean };
  advanceBasis?: { total?: number };
  historical?: { reference: string; evidence: string };
}

/** Weg oder Adresse einer Rechnung: „invoices/<id>[/aktion]“. */
export const invoicePath = (id: string, action = '') => 'invoices/' + encodeURIComponent(id) + (action && '/' + action);
export const isEmail = (text: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text);

export type Group = 'draft' | 'open' | 'paid' | 'cancelled';
export type State = 'draft' | 'open' | 'partial' | 'paid' | 'cancelled' | 'overdue' | 'planned';

export interface Item {
  row: Row; data: Data; issued: boolean;
  /** Storniert oder selbst eine Stornorechnung. */
  cancelled: boolean;
  remaining: number; overdue: boolean; lateDays: number;
  /** Schlussrechnung zu dieser Anzahlung. */
  final: Row | null;
  /** Bis zu diesem Tag ist nichts zu tun: Rechnungsdatum eines Entwurfs oder Termin zu einer bezahlten Anzahlung. */
  planned: string | null;
  sub: string; state: State; group: Group;
}

export const kindName = { standard: 'Rechnung', advance: 'Anzahlung', final: 'Schlussrechnung', cancellation: 'Storno' } as const;
export const stateName: Record<State, string> = { draft: 'Entwurf', open: 'Offen', partial: 'Teilbezahlt', paid: 'Bezahlt', cancelled: 'Storniert', overdue: 'Überfällig', planned: 'Geplant' };
export const groupName: Record<Group, string> = { draft: 'Entwürfe', open: 'Offen', paid: 'Bezahlt', cancelled: 'Storniert' };

export function buildItems(rows: Row[], day: string): Item[] {
  const parsed = rows.map(row => ({ row, data: JSON.parse(row.data) as Data })), byId = new Map(rows.map(row => [row.id, row]));
  // Je Anzahlung die passende Schlussrechnung; eine ausgestellte geht vor einem Entwurf.
  const finals = new Map<string, Row>();
  for (const { row, data } of parsed) {
    if (row.kind !== 'final' || row.status === 'cancelled' || data.draftDeletedAt) continue;
    for (const id of new Set([...(data.advanceIds ?? []), ...(data.sourceAdvanceId ? [data.sourceAdvanceId] : [])])) { const known = finals.get(id); if (!known || (!known.number && row.number)) finals.set(id, row); }
  }
  return parsed.map(({ row, data }) => {
    const issued = !!row.number, cancelled = row.status === 'cancelled' || row.kind === 'cancellation';
    const remaining = issued && !cancelled ? row.remaining : 0, overdue = remaining > 0 && !!data.dueDate && data.dueDate < day;
    const final = row.kind === 'advance' ? finals.get(row.id) ?? null : null;
    const planned = final || cancelled ? null : plannedDay(row, data, day);
    let sub = '';
    if (row.kind === 'final' && data.advanceIds?.length) sub = 'Mit Anzahlung ' + data.advanceIds.map(id => byId.get(id)?.number || 'Entwurf').join(', ') + ' verrechnet';
    else if (final) sub = 'Schlussrechnung ' + (final.number || 'als Entwurf vorhanden');
    else if (row.kind === 'advance' && row.status === 'paid') sub = planned ? 'Schlussrechnung am ' + date(planned) : 'Schlussrechnung fehlt noch';
    else if (data.plan) sub = partName(data.plan);
    if (data.externalImport?.paymentDiscrepancy) sub = 'Original-PDF mit abweichenden Zahlungsangaben';
    if (row.status === 'cancelled' && row.direct_paid > 0) sub = 'Noch beim Kunden auszugleichen: ' + euro(row.direct_paid);
    if (row.paid_amount > 0 && remaining > 0) sub = euro(row.paid_amount) + ' erhalten' + (sub ? ' · ' + sub : '');
    const state: State = !issued ? (planned ? 'planned' : 'draft') : cancelled ? 'cancelled' : overdue ? 'overdue' : remaining > 0 ? (row.status === 'partial' ? 'partial' : 'open') : 'paid';
    return { row, data, issued, cancelled, remaining, overdue, lateDays: overdue ? daysBetween(data.dueDate, day) : 0, final, planned, sub, state, group: !issued ? 'draft' : cancelled ? 'cancelled' : remaining > 0 ? 'open' : 'paid' };
  });
}

export const active = (items: Item[]) => items.filter(item => !item.data.draftDeletedAt);
export const deletedDrafts = (items: Item[]) => items.filter(item => !item.issued && item.data.draftDeletedAt).sort((a, b) => b.data.draftDeletedAt!.localeCompare(a.data.draftDeletedAt!));
export const inYear = (items: Item[], year: string) => year === 'alle' ? items : items.filter(item => item.data.date.startsWith(year));

const sum = (items: Item[], value: (item: Item) => number) => items.reduce((total, item) => total + value(item), 0);
export function totals(items: Item[]) {
  const open = items.filter(item => item.remaining > 0), overdue = items.filter(item => item.overdue), real = items.filter(item => item.issued && item.row.kind !== 'cancellation');
  const received = sum(real, item => item.row.direct_paid), billed = sum(real.filter(item => !item.cancelled), item => Math.max(0, item.row.total));
  return { open: sum(open, item => item.remaining), openCount: open.length, overdue: sum(overdue, item => item.remaining), overdueCount: overdue.length, received, billed, percent: billed ? Math.min(100, Math.round(received / billed * 100)) : 0 };
}

export function search(items: Item[], group: Group | 'all', text: string) {
  const wanted = text.trim().toLowerCase();
  return items.filter(item => (group === 'all' || item.group === group) && (!wanted || item.data.customer.toLowerCase().includes(wanted) || (item.row.number ?? '').toLowerCase().includes(wanted)));
}

/** Überfällige zuerst, dann Entwürfe, dann bezahlte Anzahlungen ohne Schlussrechnung. Gleiche Regel wie die Zahl an der Navigation. */
export function todos(items: Item[]) {
  const late = items.filter(item => item.overdue && !item.data.historical).sort((a, b) => b.lateDays - a.lateDays);
  return [...late.map(item => ({ type: 'late' as const, item })), ...items.filter(item => !item.issued && !item.planned).map(item => ({ type: 'draft' as const, item })), ...items.filter(needsFinal).map(item => ({ type: 'final' as const, item }))];
}
const needsFinal = (item: Item) => item.row.kind === 'advance' && item.row.status === 'paid' && !item.final && !item.planned;
/** Was noch kommt, das Nächste zuerst: Entwürfe für später und Schlussrechnungen zu künftigen Terminen. */
export const upcoming = (items: Item[]) => items.filter(item => item.planned).sort((a, b) => a.planned!.localeCompare(b.planned!));

export const partName = ({ index, count }: NonNullable<Data['plan']>) => 'Teilrechnung ' + index + ' von ' + count;
/** Alle gültigen Teilrechnungen desselben Zahlungsplans. */
export function planOf(items: Item[], { data }: Item) {
  const parts = items.filter(item => data.plan && item.data.plan?.id === data.plan.id && !item.cancelled && !item.data.draftDeletedAt).sort((a, b) => a.data.plan!.index - b.data.plan!.index);
  return { parts, total: sum(parts, item => item.row.total), paid: sum(parts, item => item.row.paid_amount) };
}

/** Was mit einer Rechnung möglich ist. Der Server prüft dieselben Regeln noch einmal. */
export function can({ row, data, issued, cancelled, remaining, planned }: Item) {
  const document = row.kind === 'cancellation', own = issued && !document && !data.historical, live = own && !cancelled;
  return {
    draft: !issued, issue: !issued && !planned, send: live, pay: live && remaining > 0, refund: own && row.direct_paid > 0, cancel: live,
    replace: own && row.status === 'cancelled', final: issued && !cancelled && row.kind === 'advance' && row.direct_paid === row.total,
    statement: issued && !cancelled && remaining > 0 && row.paid_amount > 0, confirmation: live && row.kind === 'final' && remaining === 0 && row.paid_amount > 0
  };
}

export type Step = 'issue' | 'send' | 'pay' | 'final' | 'refund' | 'replace';
/** Der nächste sinnvolle Schritt. sent: Gibt es schon einen Versand? undefined, solange das nicht bekannt ist. */
export function nextStep(item: Item, sent?: boolean): { step: Step | null; title: string; text: string } {
  const { row, data, remaining } = item, allowed = can(item);
  if (allowed.draft && item.planned) return { step: null, title: 'Geplant für den ' + date(item.planned), text: 'An diesem Tag schlägt Klarbuch dir das Ausstellen vor. Soll es früher losgehen, ändere das Rechnungsdatum.' };
  if (allowed.draft) return { step: 'issue', title: 'Noch ein Entwurf', text: data.sourceContractId ? 'Aus dem Vertrag ' + (data.sourceContractNumber || '') + '. Bitte den Shootingtag (' + date(data.serviceDate) + ') prüfen.' : 'Prüfe die Angaben und stelle die Rechnung dann aus.' };
  if (allowed.refund && row.status === 'cancelled') return { step: 'refund', title: 'Noch beim Kunden auszugleichen', text: euro(row.direct_paid) + ' sind eingegangen. Erfasse die Rückzahlung, sobald du sie überwiesen hast.' };
  if (row.kind === 'cancellation') return { step: null, title: 'Stornorechnung', text: 'Sie hebt die Rechnung ' + (data.originalNumber || '') + ' auf.' };
  if (allowed.replace) return { step: 'replace', title: 'Storniert', text: 'Für eine korrigierte Rechnung kannst du einen Ersatzentwurf erstellen.' };
  if (data.historical && !allowed.final) return { step: null, title: 'Nachgetragen', text: 'Gekennzeichnete Rekonstruktion. Sie wird nicht neu ausgestellt oder verschickt.' };
  if (allowed.pay && item.overdue) return { step: 'pay', title: 'Seit ' + days(item.lateDays) + ' überfällig', text: 'Fällig war der ' + date(data.dueDate) + '. Offen sind noch ' + euro(remaining) + '.' };
  if (allowed.pay && sent === false) return { step: 'send', title: 'Noch nicht verschickt', text: 'Aus Klarbuch wurde diese Rechnung noch nicht gesendet.' };
  if (allowed.pay) return { step: 'pay', title: 'Wartet auf Zahlung', text: 'Offen sind ' + euro(remaining) + (data.dueDate ? ', fällig am ' + date(data.dueDate) : '') + '.' };
  if (allowed.final && item.planned) return { step: null, title: 'Anzahlung bezahlt', text: 'Am ' + date(item.planned) + ' schlägt Klarbuch dir die Schlussrechnung vor. Die Anzahlung ist dann schon abgezogen.' };
  if (allowed.final && !item.final) return { step: 'final', title: 'Anzahlung bezahlt', text: 'Die Schlussrechnung fehlt noch.' };
  if (allowed.final && !item.final?.number) return { step: 'final', title: 'Anzahlung bezahlt', text: 'Die Schlussrechnung liegt als Entwurf bereit.' };
  return { step: null, title: 'Erledigt', text: 'Diese Rechnung ist vollständig bezahlt.' };
}
/** „1 Tag“ oder „12 Tagen“, für „seit …“. */
export const days = (count: number) => count + (count === 1 ? ' Tag' : ' Tagen');

/** Ein Satz, was das Speichern bewirkt. wrong: So nimmt der Server es nicht an. */
export function paymentEffect(row: Pick<Row, 'remaining' | 'direct_paid'>, action: 'pay' | 'refund', amount: number | null): { text: string; wrong: boolean } | null {
  if (!amount) return null;
  if (amount < 0) return { text: 'Bitte einen positiven Betrag eingeben.', wrong: true };
  if (action === 'refund') return amount > row.direct_paid ? { text: 'Das ist mehr, als eingegangen ist.', wrong: true } : { text: 'Danach sind ' + euro(row.direct_paid - amount) + ' eingegangen. Die Rückzahlung steht im Verlauf und in der Historie.', wrong: false };
  const rest = row.remaining - amount;
  if (rest < 0) return { text: 'Das ist ' + euro(-rest) + ' mehr als offen. Bitte den Betrag prüfen.', wrong: true };
  return { text: rest ? 'Danach sind noch ' + euro(rest) + ' offen. Status: Teilbezahlt.' : 'Damit ist die Rechnung vollständig bezahlt.', wrong: false };
}

export const paymentName = (payment: Payment) => payment.kind === 'refund' ? 'Rückzahlung' : 'Zahlung';

export { giroCode, qrCode } from '../../../../server/invoices/qr-code.ts';
