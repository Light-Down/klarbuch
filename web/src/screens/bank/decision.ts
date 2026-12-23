// Was mit einem Umsatz passieren soll. Ohne React, damit der Test es direkt laden kann. Regeln wie in der alten Ansicht (bank.js).
import type { BankState, Kind, OpenInvoice, Tx } from './types';

export interface Decision { kind: Kind; invoiceId: string; description: string; category: string; share: number }

export function suggested(tx: Tx): Decision {
  const s = tx.suggestion, income = tx.amount > 0;
  return {
    kind: s?.kind ?? (income ? 'income' : 'expense'), invoiceId: s?.invoiceId ?? '',
    description: s?.description || tx.what || tx.title || tx.party || tx.text,
    category: s?.category || (income ? 'Dienstleistungen' : 'Sonstiges'), share: s?.share ?? 100
  };
}

export function isChanged(tx: Tx, d: Decision) {
  const s = suggested(tx);
  return d.kind !== s.kind || (d.kind === 'invoice' && d.invoiceId !== s.invoiceId)
    || ((d.kind === 'expense' || d.kind === 'income') && (d.category !== s.category || d.description !== s.description))
    || (d.kind === 'expense' && d.share !== s.share);
}

/** Eindeutig erkannt: darf mit „Alle übernehmen“ durch. */
export const isSure = (tx: Tx) => tx.suggestion?.confidence === 'hoch' && !tx.suggestion.note;

export const kindsFor = (tx: Tx): Kind[] => tx.amount > 0 ? ['invoice', 'income', 'private', 'skip'] : ['expense', 'private', 'skip'];
export const kindName: Record<Kind, string> = { invoice: 'Rechnung', income: 'Einnahme', expense: 'Geschäftlich', private: 'Privat', skip: 'Schon erfasst' };

/** Wechselt die Zuordnung und sorgt dafür, dass die Kategorie dazu passt. */
export function withKind(d: Decision, kind: Kind, categories: BankState['categories']): Decision {
  const category = kind === 'expense' && !categories.expense.includes(d.category) ? 'Sonstiges' : kind === 'income' && !categories.income.includes(d.category) ? 'Dienstleistungen' : d.category;
  return { ...d, kind, category };
}

/** Kommt nicht in die Buchhaltung. 0 % geschäftlich behandelt der Server als privat. */
export const isIgnored = (d: Decision) => d.kind === 'private' || d.kind === 'skip' || (d.kind === 'expense' && d.share === 0);
export const actionName = (d: Decision) => isIgnored(d) ? 'Aussortieren' : 'Buchen';

/** Was noch fehlt, bevor gebucht werden kann. null, wenn alles da ist. */
export function missing(d: Decision): string | null {
  if (d.kind === 'invoice' && !d.invoiceId) return 'Bitte eine Rechnung wählen.';
  if ((d.kind === 'income' || d.kind === 'expense') && !d.description.trim()) return 'Bitte eine Beschreibung eintragen.';
  return null;
}

/** Geschäftlicher Teil einer Ausgabe in Cent, gerundet wie beim Buchen auf dem Server. */
export const businessPart = (tx: Tx, share: number) => Math.round(Math.abs(tx.amount) * share / 100);

/** Offene Rechnungen für einen Eingang: genau passender Rest zuerst, zu kleine Reste zuletzt. */
export function rankInvoices(invoices: OpenInvoice[], tx: Tx) {
  const rank = (invoice: OpenInvoice) => invoice.id === tx.suggestion?.invoiceId ? 0 : invoice.remaining === tx.amount ? 1 : invoice.remaining > tx.amount ? 2 : 3;
  return [...invoices].sort((a, b) => rank(a) - rank(b) || b.number.localeCompare(a.number, 'de', { numeric: true }));
}

export const sentence = (text: string | undefined) => { const t = (text ?? '').trim(); return t && !/[.!?]$/.test(t) ? t + '.' : t; };

/** Alle Wörter müssen vorkommen, auch im Betrag („12,50“). Gleiche Regel wie auf dem Server für erledigte Umsätze. */
export function matches(tx: Tx, search: string) {
  const hay = [tx.title, tx.what, tx.party, tx.text, tx.suggestion?.description, tx.suggestion?.category, tx.suggestion?.number, (Math.abs(tx.amount) / 100).toFixed(2).replace('.', ','), tx.date.split('-').reverse().join('.')].filter(Boolean).join(' ').toLowerCase();
  return search.toLowerCase().split(/\s+/).every(word => hay.includes(word));
}
