// Antworten von /api/local/receipt-ai, /api/local/receipts und /api/local/mail-receipts. Beträge in Cent.

/** Was du am Entwurf ändern kannst. gross ist der volle Betrag, gebucht wird der Anteil share (0 bis 100). */
export interface DraftFields {
  date: string;
  vendor: string;
  invoiceNumber: string;
  description: string;
  type: 'income' | 'expense';
  gross: number;
  share: number;
  category: string;
  note: string;
}

export interface Draft {
  id: string;
  created: string;
  /** accepted: in den letzten 24 Stunden gebucht. */
  status: 'pending' | 'ready' | 'error' | 'accepted';
  origin: { kind: string; comment?: string; subject?: string; from?: string } | null;
  fileName: string;
  contentType: string;
  error: string | null;
  entryId: string | null;
  version: number;
  extraction: { documentType?: string; currency?: string; gross?: number; hints?: string } | null;
  draft: DraftFields | null;
  /** Was wirklich gebucht wird: Anteil am Betrag. */
  booking: { amount: number; note: string } | null;
  /** Fehlende Angaben, ohne die nicht gebucht werden kann. */
  missing: string[];
  /** Ähnliche Buchungen, schon als Satz formuliert. */
  duplicates: string[];
  /** Wartet auf die Abbuchung vom Konto. */
  waiting: boolean;
  /** Abbuchungen, die zu einem Beleg in fremder Währung passen könnten. */
  fx: { id: string; date: string; amount: number; party: string; status: string }[];
}

export interface PrivateReceipt { id: string; fileName: string; origin: Draft['origin']; reason: string; draft: DraftFields | null; version: number }

export interface ReceiptState { configured: boolean; categories: string[]; drafts: Draft[]; private: PrivateReceipt[] }

export interface LibraryItem {
  source: 'entry' | 'document';
  id: string;
  date: string;
  /** Bei Dokumenten null. */
  amount: number | null;
  type: 'income' | 'expense' | null;
  category: string | null;
  fileName: string;
  url: string;
  /** Kann die KI die Datei lesen? */
  readable: boolean;
  title: string;
  party: string;
  kind: string;
  origin: 'ki' | 'hand' | 'regel' | 'buchung' | 'datei';
  /** false: Der Name sagt noch nicht, worum es geht. */
  clear: boolean;
}
export interface Library { receipts: LibraryItem[]; documents: LibraryItem[]; configured: boolean; /** So viele benennt die KI gerade. */ naming: number }

export interface MailState {
  user: string;
  folder: string;
  enabled: boolean;
  passwordStored: boolean;
  lastRun: string | null;
  lastError: string | null;
  lastResult: { mails: number; imported: number; skipped: number; skippedList?: { from: string; subject: string; reason: string }[] } | null;
  /** Auch den ganzen Posteingang durchsuchen. */
  inbox: boolean;
  inboxResult: { checked: number; imported: number; aiSkipped: number; postponed: number } | null;
  running: boolean;
  everyMinutes: number;
}

export type ScanState = 'working' | 'error' | 'private' | 'duplicate' | 'attached' | 'booked' | 'check' | 'waiting';
export interface ScanAnswer {
  id: string;
  state: ScanState;
  draft: DraftFields | null;
  amount: number;
  currency: string;
  original: number;
  text: string;
  entry: { description: string; date: string } | null;
}
