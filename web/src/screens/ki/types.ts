// Antworten der KI-Wege. Schlüssel kommen nie vom Server zurück, nur ob einer hinterlegt ist.
export type NoteKind = 'frage' | 'gebucht' | 'plan';

export interface Note {
  id: string;
  created: string;
  kind: NoteKind;
  title: string;
  text: string;
  status: 'open' | 'done';
  /** Zugehöriger Bankumsatz. Fehlt bei allgemeinen Notizen. */
  txId: string | null;
  txStatus: 'open' | 'booking' | 'booked' | 'ignored' | null;
  txAmount: number | null;
  txParty: string | null;
  txSuggestion: { kind: string; category: string; description: string; share: number | null } | null;
}

/** GET local/bank/notes */
export interface Notes {
  notes: Note[];
  open: number;
  waiting: number;
  categories: { expense: string[]; income: string[] };
  mirrored: boolean;
  connected: boolean;
  autoBook: boolean;
  aiReady: boolean;
  nextFetch: string | null;
  lastFetch: string | null;
  schedule: string[];
}

export type Decision =
  | { kind: 'private'; reason: string }
  | { kind: 'income' | 'expense'; description: string; category: string; share: number };

interface RuleBase {
  key: string;
  direction?: 'in' | 'out';
  label: string;
  kind: 'expense' | 'private';
  category: string | null;
  share: number | null;
  description: string | null;
}
export type Rule = RuleBase;
export interface RuleSuggestion extends RuleBase { count: number; last: string; amounts: number[] }
/** GET local/assist/bank-rules */
export interface Rules { rules: Rule[]; suggestions: RuleSuggestion[] }

export interface UsageSum { calls: number; tokens: number; input: number; cacheWrite: number; cacheRead: number; output: number; batchCalls: number; cacheShare: number; usd: number; saved: number }
/** GET local/ai/usage. Kosten in US-Dollar, nicht in Cent. */
export interface Usage {
  today: UsageSum;
  month: UsageSum;
  /** 'JJJJ-MM' */
  monthLabel: string;
  since: string | null;
  days: { day: string; calls: number; usd: number }[];
  features: (UsageSum & { key: string; label: string })[];
  models: string[];
}

/** GET local/receipt-ai/settings */
export interface AiSettings { configured: boolean; keySource: string | null; model: string; models: Record<string, string> }

export type StageMode = 'aus' | 'vergleich' | 'an';
/** GET local/ai/vorstufe */
export interface Stage {
  name: string;
  mode: StageMode;
  modes: StageMode[];
  model: string;
  threshold: number;
  hasKey: boolean;
  stats: { calls: number; sure: number; compared: number; agreed: number; errors: number; usd: number; sureCompared: number; sureAgreed: number; sureMissed: number; rules: number; rulesAgreed: number; since: string | null };
}
