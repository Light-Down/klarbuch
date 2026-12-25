// Zahlen an der Navigation.
import { useMemo } from 'react';
import { invoiceData, useRead } from '../api/client.ts';
import type { Entry, Invoice } from '../api/types.ts';
import { today } from '../lib/format.ts';
import { plannedDay } from '../lib/planned.ts';
import type { ScreenId } from './areas';

export interface Badge { count: number; warn?: boolean; label: string }

export function invoiceBadge(invoices: Invoice[], day = today()): Badge {
  const all = invoices.map(invoice => ({ invoice, data: invoiceData(invoice) }));
  // Anzahlungen, zu denen es schon eine Schlussrechnung gibt (auch als Entwurf, aber nicht storniert oder gelöscht).
  const settled = new Set(all.filter(({ invoice, data }) => invoice.kind === 'final' && invoice.status !== 'cancelled' && !data.draftDeletedAt).flatMap(({ data }) => [...(data.advanceIds ?? []), ...(data.sourceAdvanceId ? [data.sourceAdvanceId] : [])]));
  let count = 0, warn = false;
  for (const { invoice, data } of all) {
    if (data.draftDeletedAt || plannedDay(invoice, data, day)) continue;
    const cancelled = invoice.status === 'cancelled' || invoice.kind === 'cancellation';
    if (!invoice.number) count++;
    else if (!cancelled && !data.historical && invoice.remaining > 0 && data.dueDate && data.dueDate < day) { count++; warn = true; }
    else if (invoice.kind === 'advance' && invoice.status === 'paid' && !settled.has(invoice.id)) count++;
  }
  return { count, warn, label: count + ' Rechnungen zu erledigen' };
}

export function receiptBadge(entries: Entry[], year = today().slice(0, 4)): Badge {
  const count = entries.filter(entry => entry.date.startsWith(year) && entry.classification !== 'private' && !entry.file_name).length;
  return { count, label: count + ' fehlende Belege' };
}

export function useBadges(): Partial<Record<ScreenId, Badge>> {
  const invoices = useRead('invoices').data, entries = useRead('entries').data, notes = useRead('local/bank/notes', { refetchInterval: 5 * 60_000 }).data;
  const day = today(), bills = useMemo(() => invoices && invoiceBadge(invoices, day), [invoices, day]), receipts = useMemo(() => entries && receiptBadge(entries, day.slice(0, 4)), [entries, day]);
  return {
    ...(bills && { invoices: bills }),
    ...(receipts && { receipts }),
    ...(notes && { bank: { count: notes.waiting, label: notes.waiting + ' Umsätze zu prüfen' }, ki: { count: notes.open, label: notes.open + ' offene Rückfragen' } })
  };
}
