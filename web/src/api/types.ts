// Antworten der bestehenden /api-Wege. Beträge sind immer ganze Cent, Tage immer 'JJJJ-MM-TT'.

export interface Entry {
  id: string;
  date: string;
  description: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  note: string;
  classification: 'operating' | 'asset' | 'private';
  /** 1 zählt zum Umsatz nach § 19 UStG, 0 nicht, 2 ältere Buchung ohne Angabe. */
  turnover: 0 | 1 | 2;
  file_key: string | null;
  file_name: string | null;
  created: string;
  version: number;
  archived: 0 | 1;
}

export interface Payment {
  id: string;
  invoice_id: string;
  date: string;
  amount: number;
  kind: 'receipt' | 'refund';
  entry_id: string;
  created: string;
  legacy?: boolean;
}

export interface Invoice {
  id: string;
  /** null, solange die Rechnung ein Entwurf ist. */
  number: string | null;
  kind: 'standard' | 'advance' | 'final' | 'cancellation';
  status: 'draft' | 'open' | 'partial' | 'paid' | 'cancelled';
  total: number;
  /** JSON-Text, siehe invoiceData(). */
  data: string;
  parent_id: string | null;
  paid_date: string | null;
  created: string;
  version: number;
  payments: Payment[];
  paid_amount: number;
  direct_paid: number;
  remaining: number;
}

/** Felder aus Invoice.data, die die Oberfläche bisher braucht. */
export interface InvoiceData {
  customer: string;
  date: string;
  serviceDate: string;
  dueDate: string;
  items: { description: string; quantity: number; unit: string; price: number }[];
  advanceIds?: string[];
  /** Anzahlung, aus der diese Schlussrechnung entstanden ist. */
  sourceAdvanceId?: string;
  historical?: boolean;
  /** Teilrechnung eines Zahlungsplans. */
  plan?: { id: string; index: number; count: number };
  draftDeletedAt?: string;
}

export interface LocalStatus {
  environment: { id: 'main' | 'test'; label: string; testing: boolean };
  hasData: boolean;
  pdfAvailable: boolean;
  lastBackup: { at: string } | null;
  backupError: string | null;
  archiveError: string | null;
  driveError: string | null;
}

export interface BankNotes {
  /** Offene Rückfragen der KI. */
  open: number;
  /** Bankumsätze, die auf eine Entscheidung warten. */
  waiting: number;
  connected: boolean;
}

/** Alle Lesewege, die die neue Oberfläche kennt. Neue Bildschirme ergänzen hier ihren Weg. */
export interface Reads {
  'entries': Entry[];
  'invoices': Invoice[];
  'local/status': LocalStatus;
  'local/bank/notes': BankNotes;
}
