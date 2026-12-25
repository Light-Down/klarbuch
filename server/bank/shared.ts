// Was Bankabruf, Vorschläge und Abgleich gemeinsam haben: Datentypen, Textvergleich, Datum und Beträge.
// Die Oberfläche lädt diese Datei mit, deshalb hier keine Node-Module.
export type Kind = 'invoice' | 'income' | 'expense' | 'private' | 'skip';
/** Bankumsatz, soweit er zum Vergleichen gebraucht wird. amount in Cent, Ausgänge negativ. */
export interface Tx {
  date: string;
  amount: number;
  party: string;
  text: string;
}
export interface BankTx extends Tx {
  id: string;
}
/** Vorschlag zu einem Umsatz. auto: darf ohne Rückfrage gebucht werden, ask: Mark soll ausdrücklich entscheiden. */
export interface Suggestion {
  kind: Kind;
  reason: string;
  confidence: 'hoch' | 'mittel' | 'niedrig';
  source: 'regel' | 'verlauf' | 'ki' | 'ohne-ki' | 'abgleich';
  auto?: boolean;
  ask?: boolean;
  note?: string;
  description?: string;
  category?: string;
  share?: number;
  invoiceId?: string;
  number?: string;
  amount?: number;
  entryId?: string;
}
export interface Decision {
  kind: Kind;
  description?: string;
  category?: string;
  share?: number;
  reason?: string;
  invoiceId?: string;
  amount?: number;
  entryId?: string;
}
export interface OpenInvoice {
  id: string;
  number: string;
  customer: string;
  remaining: number;
}
/** Buchung aus der Tabelle entries. */
export interface Entry {
  id: string;
  date: string;
  description: string;
  type: string;
  amount: number;
  category?: string;
  note?: string | null;
  file_key?: string | null;
  file_name?: string | null;
  archived?: number;
  /** Nummer auf dem Beleg, der schon an der Buchung hängt, und ob er nur die Mail eines Zahlungsdienstes ist. */
  receiptNumber?: string;
  receiptNotice?: boolean;
  /** Anbieter, Beschreibung und Dateiname dieses Belegs. */
  receiptText?: string;
}

export const EXPENSE_CATEGORIES = [
  'Software & Abos',
  'Büro & Telefon',
  'Material & Waren',
  'Fahrtkosten',
  'Versicherungen',
  'Zahlungsgebühren',
  'Bankgebühren',
  'Sonstiges',
];
export const INCOME_CATEGORIES = ['Dienstleistungen', 'Sonstige Einnahmen'];

/** Kleinbuchstaben ohne Akzente, Umlaute ohne Punkte (ü → u). */
export const norm = (text: unknown) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');
/** Wie norm, dazu ohne Leer- und Sonderzeichen: So wird verglichen. */
export const squash = (text: unknown) => norm(text).replace(/[^a-z0-9]/g, '');
export const flatText = (tx: Tx) => squash(tx.party + ' ' + tx.text);

export const DAY = 864e5;
export const dayMs = (date: string) => Date.parse(date + 'T12:00:00Z');
export const addDays = (date: string, days: number) => new Date(dayMs(date) + days * DAY).toISOString().slice(0, 10);
/** Liegt date höchstens before Tage vor und after Tage nach base? */
export function near(date: string, base: string, before: number, after: number) {
  const distance = dayMs(date) - dayMs(base);
  return distance >= -before * DAY && distance <= after * DAY;
}
export const germanDate = (date: unknown) =>
  String(date || '')
    .split('-')
    .reverse()
    .join('.');
export const amountText = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
export const euro = (cents: number) => amountText(cents) + ' €';
/** Fremder Text (KI, Formular) ohne Rand und höchstens so lang. */
export const clip = (value: unknown, length: number) => String(value ?? '').trim().slice(0, length);
/** Geschäftlicher Teil eines Umsatzes in Cent, so wird er gebucht. */
export const businessPart = (cents: number, share: number) => Math.round((Math.abs(cents) * share) / 100);

/** Alle Wörter der Suche müssen vorkommen, in den Feldern, im Betrag („12,50“) oder im Datum. */
export function matchesSearch(search: string, tx: { amount: number; date: string }, fields: (string | undefined)[]) {
  const text = [...fields, amountText(Math.abs(tx.amount)), germanDate(tx.date)].filter(Boolean).join(' ').toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word));
}

export function parseJson(text: string | null | undefined): any {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Zeile aus bank_transactions; suggestion, decision und result sind JSON-Text. */
export interface TxRow extends BankTx {
  iban: string;
  status: 'open' | 'booking' | 'booked' | 'ignored';
  version: number;
  suggestion: string | null;
  decision: string | null;
  result: string | null;
}
