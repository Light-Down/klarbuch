// Antworten der Einstellungs-Wege. Beträge in Cent.
import type { LocalStatus } from '../../api/types.ts';

export interface FullStatus extends LocalStatus {
  archiveRoot: string;
  dataRoot: string;
  driveRoot: string | null;
  driveCopy?: { at: string } | null;
  yearArchive?: { last: { year: string; at: string } | null; next: string; due: string | null; error: string | null };
  driveArchive?: { copied: number; pending: number; error?: string | null; label?: string } | null;
  automations?: { paymentConfirmations: { state: string; error?: string }[]; feeEvidence: { state: string; error?: string }[] };
}

export interface SenderData { sender: string; address: string; taxId: string; iban: string; email: string }

export type TemplateKind = 'standard' | 'advance' | 'final';
export type Templates = Record<TemplateKind, { pdf: string; stripe: string }>;
export interface Brand {
  id: string;
  name: string;
  from: string;
  replyTo: string;
  /** Steht nur im Design „Olenberg Media“ auf der Rechnung. */
  phone?: string;
  color: string;
  logoBackground?: string;
  logo: string;
  text: string;
  invoiceDesign: 'classic' | 'matchmaker-v1' | 'true-love-v1' | 'olenberg-media-v1';
  invoiceIntro: string;
  invoiceClosing: string;
  /** Pakete werden im Rechnungs-Editor gepflegt und hier nur unverändert mitgeschickt. */
  products: unknown[];
  smtp: Smtp;
  /** Eigenständiges Postfach. Leer oder nicht gesetzt: Der Zugang steht direkt in der Marke. */
  mailboxId?: string;
  emailTemplates: Templates;
  passwordConfigured: boolean;
  smtpStatus: SmtpStatus;
}
export interface Smtp { host: string; port: number; user: string }
export type SmtpStatus = { state: 'verified' | 'failed'; error?: string; at?: string } | null;
export interface Mailbox { id: string; from: string; smtp: Smtp; passwordConfigured: boolean; smtpStatus: SmtpStatus; brands: { id: string; name: string }[] }
export interface Mailboxes { mailboxes: Mailbox[] }
export interface Brands { profiles: Brand[]; archiveBcc: string; sender: Partial<SenderData> }


export interface StripeStatus {
  configured: boolean;
  account: string | null;
  name: string | null;
  expires: string | null;
  pending: { account: string; expires: string; claimUrl: string } | null;
}
export interface StripeRow {
  id: string;
  date: string;
  kind: 'receipt' | 'refund' | 'fee' | 'payout' | 'unsupported';
  description: string;
  currency: string;
  amount: number;
  fee: number;
  net: number;
  importable: boolean;
  alreadyImported: boolean;
  invoiceId: string | null;
  error: string | null;
}
export interface StripePreview { token: string; rows: StripeRow[]; invoices: { id: string; number: string; customer: string; status: string }[] }
export interface LinkPayment { state: string; invoiceId: string; amount: number; message?: string | null }
export interface LinkStatus { configured: boolean; listener: string; syncError: string | null; lastSync: { at?: string } | string | null; payments: LinkPayment[] }

export interface ContractStatus { enabled: boolean; running?: boolean; error?: string | null; lastSync?: { at: string; total: number } | null }

export interface OnlineObject { key: string; id: string; [field: string]: unknown }
export interface OnlineStatus { enabled: boolean; lastSync: { at: string; sequence: number } | null; error: string | null; objects: OnlineObject[]; conflicts: { reason?: string; message?: string; type?: string }[] }

export interface LiveCopyStatus { available: boolean; running?: boolean; reason?: string; sourceAt?: string; info: { sourceAt: string; invoices: number; entries: number; bank: number; secretError?: string } | null }
export interface MailStatus { enabled: boolean; passwordStored: boolean; lastError: string | null; inbox: boolean; folder: string; lastRun: string | null }
export interface AiUsage { month: { usd: number; calls: number }; monthLabel: string }
export interface RestorePreview { token: string; created: string; entries: number; invoices: number; payments: number; files: number; income: number; expense: number; native: boolean }
