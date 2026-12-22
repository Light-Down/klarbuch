// Betreff und Nachricht, die Klarbuch vorschlägt, und die Antworten der Versandwege. Texte wie in der alten Ansicht.
import { invoiceData } from '../../../api/client';
import type { Invoice } from '../../../api/types';
import { euro } from '../../../lib/format';
import { kindTitle, type Brand, type InvoiceKind } from '../editor/brands';

export type DocumentKind = 'invoice' | 'balance' | 'receipt' | 'invoice-receipt';

/** Zustand eines Versands auf dem Server. */
export interface Delivery {
  id: string;
  state: 'sent' | 'failed' | 'unknown' | 'queued' | 'pending' | 'sending';
  mode: string;
  to: string;
  to2?: string;
  subject: string;
  at: string;
  sentAt?: string;
  bcc?: string;
  bccStatus?: string;
  recipientWarning?: string;
  archiveWarning?: string;
  backupWarning?: string;
  error?: string;
}
export interface Duplicate { state: string; at: string; to: string; subject: string }

export interface MailPreview {
  token: string;
  to: string;
  to2?: string;
  bcc?: string;
  from: string;
  subject: string;
  automaticConfirmation: boolean;
  remaining: number;
  linkUrl: string | null;
  html: string;
  attachment: string;
  recentDelivery: Duplicate | null;
}

interface Extra { customerEmail?: string; profileId?: string; externalImport?: { paymentDiscrepancy?: boolean } }
export const mailData = (invoice: Invoice) => invoiceData(invoice) as ReturnType<typeof invoiceData> & Extra;

/** Zahlungsbestätigung gibt es erst für die vollständig bezahlte Schlussrechnung. */
export const canConfirmPayment = (row: Invoice) => !!row.number && row.kind === 'final' && row.status !== 'cancelled' && row.remaining === 0 && row.paid_amount > 0;
/** Übernommene Rechnung, deren Original-PDF andere Zahlungen nennt: Verschickt wird die Zahlungsübersicht. */
export const balanceOnly = (row: Invoice) => !!mailData(row).externalImport?.paymentDiscrepancy;

export function documentChoices(row: Invoice): (readonly [DocumentKind, string])[] {
  const balance = balanceOnly(row), confirm = canConfirmPayment(row);
  return [
    !balance && ['invoice', kindTitle(row.kind)] as const,
    !!row.number && ['balance', 'Zahlungsübersicht'] as const,
    confirm && ['receipt', 'Zahlungsbestätigung'] as const,
    confirm && !balance && ['invoice-receipt', 'Rechnung und Zahlungsbestätigung'] as const
  ].filter(choice => !!choice);
}

export function suggestion(row: Invoice, kind: DocumentKind, brand: Brand | undefined, stripe: boolean): { subject: string; text: string } {
  const name = brand?.name ?? '', end = '\n\nViele Grüße\n' + name;
  if (kind === 'receipt') return { subject: 'Zahlungsbestätigung zu ' + row.number, text: 'Hallo,\n\nim Anhang findest du die Zahlungsbestätigung zur vollständig bezahlten Schlussrechnung.' + end };
  if (kind === 'invoice-receipt') return { subject: 'Schlussrechnung und Zahlungsbestätigung · ' + row.number, text: 'Hallo,\n\nim Anhang findest du die Schlussrechnung und die Zahlungsbestätigung. Der Betrag ist vollständig beglichen.' + end };
  if (kind === 'balance') return {
    subject: 'Zahlungsübersicht zu Rechnung ' + row.number,
    text: 'Hallo,\n\nim Anhang findest du die aktuelle Zahlungsübersicht zu Rechnung ' + row.number + '. Erhalten / verrechnet: ' + euro(row.paid_amount) + '. Offen: ' + euro(row.remaining) + '.'
      + (row.remaining > 0 ? ' Bitte begleiche den Restbetrag mit der Rechnungsnummer als Verwendungszweck.' : ' Die Rechnung ist vollständig ausgeglichen.') + '\n\nBei Fragen melde dich gern bei mir.' + end
  };
  return { subject: kindTitle(row.kind) + ' ' + (row.number ?? 'für ' + mailData(row).customer), text: brand?.emailTemplates?.[row.kind as InvoiceKind]?.[stripe ? 'stripe' : 'pdf'] || brand?.text || '' };
}

/** PDF-Dateien zum Herunterladen für die gewählte Dokumentart. */
export function downloads(row: Invoice, kind: DocumentKind): { href: string; file: string; name: string }[] {
  const id = encodeURIComponent(row.id), number = row.number ?? 'Rechnung';
  const all = {
    invoice: { href: '/invoice/' + id, file: number + '.pdf', name: kindTitle(row.kind) + ' als PDF' },
    balance: { href: '/api/local/invoices/' + id + '/payment-statement', file: 'Zahlungsuebersicht-' + number + '.pdf', name: 'Zahlungsübersicht als PDF' },
    receipt: { href: '/api/local/invoices/' + id + '/payment-confirmation', file: 'Zahlungsbestaetigung-' + number + '.pdf', name: 'Zahlungsbestätigung als PDF' }
  };
  return kind === 'invoice-receipt' ? [all.invoice, all.receipt] : [all[kind]];
}

export const isEmail = (text: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text);
