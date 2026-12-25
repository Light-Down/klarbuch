// Antworten von /api/local/receipt-ai, /api/local/receipts und /api/local/mail-receipts. Server und Oberfläche teilen sich
// diese Beschreibung. Beträge in Cent, Tage 'JJJJ-MM-TT'.

/** Was sich am Entwurf ändern lässt. gross ist der volle Betrag, gebucht wird der Anteil share (0 bis 100). */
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
/** Feste Regel der Person zu diesem Beleg (ownerRule in server/bank/rules.ts). */
export interface Rule {
  kind: 'private' | 'business' | 'ask';
  reason?: string;
  description?: string;
  category?: string;
  share?: number;
  mixed?: unknown;
  work?: unknown;
}
/** Was die KI gelesen hat, geprüft. Beträge in der Währung des Belegs. */
export interface Extraction {
  isReceipt: boolean;
  direction: DraftFields['type'];
  documentType: string;
  vendor: string;
  invoiceNumber: string;
  invoiceDate: string;
  currency: string;
  gross: number;
  net: number;
  vat: number;
  vatRate: number;
  description: string;
  category: string;
  share: number;
  shareReason: string;
  confidence: 'hoch' | 'mittel' | 'niedrig';
  paidFromBalance: boolean;
  /** Nur die Mail eines Zahlungsdienstes (z. B. PayPal) zum Kauf, nicht die Rechnung des Verkäufers. */
  paymentNotice?: boolean;
  hints: string;
  shareFromComment?: true;
  paidCash?: true;
  rule?: Rule;
}
/** Woher der Beleg kam. null: von Hand hochgeladen. */
export type Origin = {
  kind: string;
  comment?: string;
  subject?: string;
  from?: string;
  /** Bewusst aus „Privat“ zurückgeholt: Klarbuch legt ihn nicht wieder ab. */
  restored?: boolean;
  /** Anteil von Hand gesetzt: Der Abgleich nimmt diesen, nicht den der letzten Buchung. */
  shareByHand?: boolean;
  /** Genauere Herkunft. „ask“: zum Zuweisen hochgeladen, wartet jetzt wie ein Scan auf die Abbuchung. */
  via?: string;
  /** Beim Zuweisen als neuer Beleg zurückgelegt. */
  later?: boolean;
} | null;
/** Abbuchung, die zu einem Beleg in fremder Währung passen könnte. */
export interface FxHit { id: string; date: string; amount: number; party: string; status: string }

export interface Draft {
  id: string;
  created: string;
  /** accepted: in den letzten 24 Stunden gebucht. filed: ohne Buchung bei den Dokumenten. */
  status: 'pending' | 'ready' | 'error' | 'accepted' | 'filed' | 'private' | 'discarded';
  origin: Origin;
  fileName: string;
  contentType: string;
  error: string | null;
  model: string | null;
  entryId: string | null;
  version: number;
  extraction: Extraction | null;
  draft: DraftFields | null;
  /** Was wirklich gebucht wird: Anteil am Betrag. */
  booking: { amount: number; note: string } | null;
  /** Fehlende Angaben, ohne die nicht gebucht werden kann. */
  missing: string[];
  /** Ähnliche Buchungen, schon als Satz formuliert. */
  duplicates: string[];
  /** Wartet auf die Abbuchung vom Konto. */
  waiting: boolean;
  fx: FxHit[];
}
export interface PrivateReceipt {
  id: string;
  fileName: string;
  origin: Origin;
  reason: string | null;
  draft: DraftFields | null;
  version: number;
  updated: string;
}
export interface AiState { configured: boolean; keySource: string | null; model: string; models: Record<string, string> }
export interface ReceiptState extends AiState { categories: string[]; drafts: Draft[]; private: PrivateReceipt[] }

export interface ScanAnswer {
  id: string;
  state: 'working' | 'error' | 'private' | 'duplicate' | 'attached' | 'booked' | 'check' | 'waiting';
  draft: DraftFields | null;
  amount: number;
  currency: string;
  original: number;
  text?: string | null;
  entry?: { description: string; date: string } | null;
}

/** Beleg zum Zuweisen mit Vorschlag (server/receipts/batch.ts). */
export interface BatchItem {
  id: string;
  state: 'working' | 'error' | 'open' | 'done';
  version: number;
  fileName: string;
  /** Die hochgeladene Datei liegt noch beim Entwurf. Nach dem Anhängen, Ablegen oder Verwerfen nicht mehr. */
  hasFile: boolean;
  /** Neuer Name für Buchung und Datei. */
  title: string;
  newName: string;
  date: string;
  gross: number;
  currency: string;
  original: number;
  /** Vorschlag: entry:<id>, document, wait, later, private oder discard. */
  choice: string;
  /** Warum, was fehlt, oder was daraus geworden ist. */
  hint: string;
  entries: { id: string; date: string; description: string; amount: number }[];
}
export interface BatchAnswer { items: BatchItem[] }
export interface BatchResult { settled: number; errors: { id: string; error: string }[] }

export interface LibraryItem {
  source: 'entry' | 'document';
  id: string;
  date: string;
  /** Bei Dokumenten null, ebenso type und category. */
  amount: number | null;
  type: DraftFields['type'] | null;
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
export interface Library {
  receipts: LibraryItem[];
  documents: LibraryItem[];
  configured: boolean;
  /** So viele benennt die KI gerade. */
  naming: number;
}

export interface SkippedMail { from: string; subject: string; reason: string }
export interface MailResult { mails: number; imported: number; reason: string; skipped?: number; skippedList?: SkippedMail[] }
export interface InboxResult {
  checked: number;
  cheapSkipped: number;
  known: number;
  fetched: number;
  notReceipt: number;
  haiku: number;
  aiSkipped: number;
  imported: number;
  /** Tageslimit der KI erreicht, der Rest kommt beim nächsten Mal dran. */
  postponed: boolean;
  reason: string;
  skippedList?: SkippedMail[];
}
export interface MailState {
  user: string;
  folder: string;
  enabled: boolean;
  passwordStored: boolean;
  lastRun: string | null;
  lastError: string | null;
  lastResult: MailResult | null;
  /** Auch den ganzen Posteingang durchsuchen. */
  inbox: boolean;
  ignoreFrom: string[];
  inboxResult: InboxResult | null;
  running: boolean;
  everyMinutes: number;
}
