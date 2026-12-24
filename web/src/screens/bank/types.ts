// Antworten von /api/local/bank. Beträge in Cent, Ausgänge negativ.
import type { Decision, Kind, OpenInvoice, Suggestion } from '../../../../server/bank/shared.ts';
import type { Entry } from '../../api/types.ts';

export type { Kind, OpenInvoice };
export interface Tx {
  id: string; date: string; amount: number; party: string; iban: string; text: string; version: number;
  status: 'open' | 'booking' | 'booked' | 'ignored';
  suggestion: Suggestion | null;
  decision: Decision | null;
  result: { invoiceId?: string; number?: string; entryId?: string; amount?: number } | null;
  /** Lesbare Kurzfassung: wer, wofür, über welchen Dienst. */
  title?: string; what?: string; via?: string;
}
export interface BankState {
  environment: 'main' | 'test'; appId: string; keyStored: boolean; redirectUrl: string; bankName: string;
  /** Gesetzt, wenn die Umsätze aus der Buchhaltung übernommen werden, statt die Bank zu fragen. */
  mirrored: { at: string | null } | null;
  bankOff: boolean; connected: boolean; pending: boolean;
  session: { validUntil: string | null; aspsp: { name: string } | null; accounts: { iban: string; name: string }[] } | null;
  schedule: string[]; nextFetch: string | null; autoBook: boolean; lastFetch: string | null; fetching: boolean; lastError: string | null; aiReady: boolean;
  invoices: OpenInvoice[]; categories: { expense: string[]; income: string[] }; transactions: Tx[];
}
export interface DoneList { total: number; transactions: Tx[] }
export interface TxDetail { transaction: Tx; entryId: string | null; entry: Entry | null }
export interface BookResult { booked: number; ignored: number; errors: string[] }
