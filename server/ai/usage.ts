// Was die KI kostet: Aufrufe, Tokens (auch aus dem Zwischenspeicher) und Kosten in US-Dollar, je Tag, Funktion und Modell.
// Jeder Claude-Aufruf in Klarbuch meldet hier seinen Verbrauch (response.usage). Gespeichert werden nur Zahlen, keine Inhalte.
import { errorInfo, json } from '../app/common.ts';
import { berlinDate, currentDb, type Row, type Store } from '../store/storage.ts';

/** response.usage von Claude, soweit Klarbuch es auswertet. */
export interface ClaudeUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}
export type Meter = (feature: string, model: string, usage: ClaudeUsage | null | undefined, options?: { batch?: boolean }) => void;
interface Tokens { input: number; cacheWrite: number; cacheRead: number; output: number }

// US-Dollar je 1 Mio. Tokens (Stand Dezember 2026). Schreiben in den Zwischenspeicher kostet 1,25 × Eingabe,
// Lesen den Preis unter read. Sammelaufträge (Batch) kosten die Hälfte.
const HAIKU = { input: 0.1, output: 0.5, read: 0.01 };
const PRICES: Record<string, typeof HAIKU> = {
  'claude-haiku-5-5': HAIKU,
  'claude-sonnet-5-5': { input: 2, output: 10, read: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, read: 0.2 },
};
const FEATURES: Record<string, string> = {
  kategorie: 'Kategorie-Vorschlag',
  'mail-filter': 'Mail-Vorfilter',
  monatscheck: 'Monats-Check',
  beleg: 'Belege einlesen',
  bank: 'Bankumsätze zuordnen',
  fragen: 'Fragen an Klarbuch',
  'finanzen-abo': 'Abo-Hinweise aus Mails',
  'finanzen-kauf': 'Käufe aus Mails',
  'finanzen-text': 'Kurztexte zu Umsätzen',
  'finanzen-haendler': 'Händler einordnen',
  sonstiges: 'Sonstiges',
};

const modelName = (model: string | null | undefined) => String(model || 'unbekannt').replace(/-\d{8}$/, '');
export function costOf(model: string | null | undefined, t: Tokens, batch = false) {
  const p = PRICES[modelName(model)] || HAIKU;
  const usd = (t.input * p.input + t.cacheWrite * p.input * 1.25 + t.cacheRead * p.read + t.output * p.output) / 1e6;
  return batch ? usd / 2 : usd;
}

function sum(rows: Row[]) {
  const add = (column: string): number => rows.reduce((total, row) => total + row[column], 0);
  const input = add('input'), cacheWrite = add('cache_write'), cacheRead = add('cache_read'), output = add('output');
  const usd = add('usd'), usdFull = add('usd_full'), read = input + cacheWrite + cacheRead;
  const batchCalls: number = rows.reduce((total, row) => total + (row.batch ? row.calls : 0), 0);
  return {
    calls: add('calls'), input, cacheWrite, cacheRead, output, usd, usdFull, batchCalls,
    tokens: read + output, cacheShare: read ? cacheRead / read : 0, saved: Math.max(0, usdFull - usd),
  };
}

export function createAiUsage({ store, today = berlinDate }: { store: Store; today?: () => string }) {
  const db = currentDb(store);
  db.exec(`CREATE TABLE IF NOT EXISTS ai_usage (day TEXT NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL, batch INTEGER NOT NULL DEFAULT 0,
    calls INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
    output INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, usd_full REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, feature, model, batch))`);

  // Wird nach jedem Aufruf mit response.usage gerufen. Fehler hier dürfen nie einen KI-Aufruf scheitern lassen.
  const record: Meter = (feature, model, usage, { batch = false } = {}) => {
    try {
      if (!usage) return;
      const input = usage.input_tokens || 0, output = usage.output_tokens || 0;
      const cacheWrite = usage.cache_creation_input_tokens || 0, cacheRead = usage.cache_read_input_tokens || 0;
      // Ohne Zwischenspeicher und ohne Batch hätte derselbe Verbrauch so viel gekostet.
      const full = costOf(model, { input: input + cacheWrite + cacheRead, cacheWrite: 0, cacheRead: 0, output });
      db.prepare(`INSERT INTO ai_usage (day,feature,model,batch,calls,input,cache_write,cache_read,output,usd,usd_full) VALUES (?,?,?,?,1,?,?,?,?,?,?)
        ON CONFLICT(day,feature,model,batch) DO UPDATE SET calls=calls+1,input=input+excluded.input,cache_write=cache_write+excluded.cache_write,
        cache_read=cache_read+excluded.cache_read,output=output+excluded.output,usd=usd+excluded.usd,usd_full=usd_full+excluded.usd_full`)
        .run(today(), FEATURES[feature] ? feature : 'sonstiges', modelName(model), batch ? 1 : 0, input, cacheWrite, cacheRead, output,
          costOf(model, { input, cacheWrite, cacheRead, output }, batch), full);
    } catch (e) { console.error('KI-Verbrauch konnte nicht gezählt werden:', errorInfo(e).message || e); }
  };

  function summary() {
    const now = today(), month = now.slice(0, 7);
    const all: Row[] = db.prepare('SELECT * FROM ai_usage ORDER BY day').all(), rows = all.filter(row => row.day >= month + '-01');
    // Aufrufe und Kosten der letzten 14 Tage (für die Balken in den Einstellungen), Tage ohne Aufruf mit 0.
    const days = Array.from({ length: 14 }, (_, i) => {
      const day = new Date(Date.parse(now + 'T12:00:00Z') - (13 - i) * 864e5).toISOString().slice(0, 10);
      const { calls, usd } = sum(all.filter(row => row.day === day));
      return { day, calls, usd };
    });
    const features = [...Map.groupBy(rows, row => row.feature as string)]
      .map(([key, list]) => ({ key, label: FEATURES[key] || key, ...sum(list) }))
      .sort((a, b) => b.usd - a.usd);
    return {
      days, today: sum(rows.filter(row => row.day === now)), month: sum(rows), total: sum(all),
      since: (all[0]?.day ?? null) as string | null, monthLabel: month, features, models: [...new Set(rows.map(row => row.model as string))],
    };
  }
  async function route(request: Request) {
    return request.method === 'GET' && new URL(request.url).pathname === '/api/local/ai/usage' ? json(summary()) : null;
  }
  return { record, summary, route };
}
