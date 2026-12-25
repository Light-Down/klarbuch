// Gemeinsames für Rechnungsbild, PDF, E-Rechnung und Versand. Ohne Node-Module, die Oberfläche darf es mitnutzen.
import type { AdvanceMode } from './calc.ts';
import type { PlanPart } from './plan.ts';

export { esc } from '../store/html.ts';

export const MEDIA_DESIGN = 'olenberg-media-v1';
export const designs = ['classic', 'matchmaker-v1', 'true-love-v1', MEDIA_DESIGN];

export interface InvoiceItem { description: string; quantity: number; unit: string; price: number; amount: number }
export interface Brand {
  id: string; name: string; from: string; replyTo: string; phone?: string; color: string; logoBackground: string; logo?: string;
  text: string; invoiceDesign: string; invoiceIntro: string; invoiceClosing: string;
}
/** Inhalt der Spalte „data“ einer Rechnung. */
export interface InvoiceData {
  sender: string; address: string; taxId: string; iban: string; email: string;
  customer: string; customerAddress: string; customerEmail?: string;
  date: string; serviceDate: string; dueDate: string; intro?: string; note?: string;
  items: InvoiceItem[];
  profileId?: string; brandSnapshot?: Brand;
  advanceIds?: string[]; advances?: { id: string; number: string; total: number; date: string }[]; sourceAdvanceId?: string;
  advanceBasis?: { items: InvoiceItem[]; mode: AdvanceMode; value: number; total?: number; amount?: number };
  originalNumber?: string; correctionReason?: string; draftDeletedAt?: string; payCode?: boolean;
  historical?: { reconstructedAt: string; reference: string; evidence: string; paymentDate: string };
  /** Teilrechnung eines Zahlungsplans. */
  plan?: PlanPart;
  externalImport?: { paymentDiscrepancy?: boolean };
}
export const dataOf = (row: { data?: string }): InvoiceData => JSON.parse(row.data!);

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }), number = new Intl.NumberFormat('de-DE');
export const eur = (cent: number) => money.format(cent / 100);
export const count = (value: number) => number.format(value);
export const date = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString('de-DE');

const titles: Record<string, string> = { advance: 'Anzahlungsrechnung', final: 'Schlussrechnung', cancellation: 'Stornorechnung' };
export const invoiceTitle = (kind: string) => titles[kind] ?? 'Rechnung';
/** Summe der verrechneten Anzahlungen. */
export const credited = (data: InvoiceData) => (data.advances ?? []).reduce((sum, advance) => sum + advance.total, 0);
