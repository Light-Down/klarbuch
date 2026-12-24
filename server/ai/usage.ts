// @ts-nocheck
// Was die KI kostet: Aufrufe, Tokens (auch aus dem Zwischenspeicher) und Kosten in US-Dollar, je Tag, Funktion und Modell.
// Jeder Claude-Aufruf in Klarbuch meldet hier seinen Verbrauch (response.usage). Gespeichert werden nur Zahlen, keine Inhalte.
import { json } from '../app/common.ts';
import { berlinDate, currentDb } from '../store/storage.ts';

// US-Dollar je 1 Mio. Tokens (Stand Dezember 2026). Schreiben in den Zwischenspeicher kostet 1,25 × Eingabe,
// Lesen den Preis unter read. Sammelaufträge (Batch) kosten die Hälfte.
export const PRICES = {
  'claude-haiku-5-5': { input: 0.10, output: 0.50, read: 0.01 },
  'claude-sonnet-5-5': { input: 2, output: 10, read: 0.10 },
  'claude-opus-5-5': { input: 4, output: 20, read: 0.20 }
};
export const FEATURES = {
  kategorie: 'Kategorie-Vorschlag', 'mail-filter': 'Mail-Vorfilter', monatscheck: 'Monats-Check', beleg: 'Belege einlesen',
  bank: 'Bankumsätze zuordnen', fragen: 'Fragen an Klarbuch', 'finanzen-abo': 'Abo-Hinweise aus Mails', 'finanzen-kauf': 'Käufe aus Mails',
  'finanzen-text': 'Kurztexte zu Umsätzen', 'finanzen-haendler': 'Händler einordnen', sonstiges: 'Sonstiges'
};

export const tokensOf = u => ({ input: u?.input_tokens || 0, cacheWrite: u?.cache_creation_input_tokens || 0, cacheRead: u?.cache_read_input_tokens || 0, output: u?.output_tokens || 0 });
export function costOf(model, t, batch = false) {
  const p = PRICES[String(model || '').replace(/-\d{8}$/, '')] || PRICES['claude-haiku-5-5'];
  const usd = (t.input * p.input + t.cacheWrite * p.input * 1.25 + t.cacheRead * p.read + t.output * p.output) / 1e6;
  return batch ? usd / 2 : usd;
}
// Ohne Zwischenspeicher und ohne Batch hätte derselbe Verbrauch so viel gekostet.
const fullCostOf = (model, t) => costOf(model, { input: t.input + t.cacheWrite + t.cacheRead, cacheWrite: 0, cacheRead: 0, output: t.output });

export function createAiUsage({ store, today = berlinDate }) {
  const db = currentDb(store);
  db.exec(`CREATE TABLE IF NOT EXISTS ai_usage (day TEXT NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL, batch INTEGER NOT NULL DEFAULT 0,
    calls INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
    output INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, usd_full REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, feature, model, batch))`);

  // Wird nach jedem Aufruf mit response.usage gerufen. Fehler hier dürfen nie einen KI-Aufruf scheitern lassen.
  function record(feature, model, usage, { batch = false } = {}) {
    try {
      if (!usage) return;
      const t = tokensOf(usage), m = String(model || 'unbekannt').replace(/-\d{8}$/, ''), f = FEATURES[feature] ? feature : 'sonstiges';
      db.prepare(`INSERT INTO ai_usage (day,feature,model,batch,calls,input,cache_write,cache_read,output,usd,usd_full) VALUES (?,?,?,?,1,?,?,?,?,?,?)
        ON CONFLICT(day,feature,model,batch) DO UPDATE SET calls=calls+1,input=input+excluded.input,cache_write=cache_write+excluded.cache_write,
        cache_read=cache_read+excluded.cache_read,output=output+excluded.output,usd=usd+excluded.usd,usd_full=usd_full+excluded.usd_full`)
        .run(today(), f, m, batch ? 1 : 0, t.input, t.cacheWrite, t.cacheRead, t.output, costOf(m, t, batch), fullCostOf(m, t));
    } catch (e) { console.error('KI-Verbrauch konnte nicht gezählt werden:', e?.message || e); }
  }

  const sum = rows => {
    const s = { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: 0, usdFull: 0, batchCalls: 0 };
    for (const r of rows) { s.calls += r.calls; s.input += r.input; s.cacheWrite += r.cache_write; s.cacheRead += r.cache_read; s.output += r.output; s.usd += r.usd; s.usdFull += r.usd_full; if (r.batch) s.batchCalls += r.calls; }
    const inAll = s.input + s.cacheWrite + s.cacheRead;
    return { ...s, tokens: inAll + s.output, cacheShare: inAll ? s.cacheRead / inAll : 0, saved: Math.max(0, s.usdFull - s.usd) };
  };
  function summary() {
    const d = today(), month = d.slice(0, 7);
    const rows = db.prepare('SELECT * FROM ai_usage WHERE day>=? ORDER BY day').all(month + '-01');
    const all = db.prepare('SELECT * FROM ai_usage').all();
    const byFeature = new Map();
    for (const r of rows) { if (!byFeature.has(r.feature)) byFeature.set(r.feature, []); byFeature.get(r.feature).push(r); }
    const since = db.prepare('SELECT MIN(day) day FROM ai_usage').get()?.day || null;
    // Aufrufe und Kosten der letzten 14 Tage (für die Balken in den Einstellungen), Tage ohne Aufruf mit 0.
    const start = new Date(d + 'T12:00:00Z'); start.setUTCDate(start.getUTCDate() - 13);
    const recent = db.prepare('SELECT day, SUM(calls) calls, SUM(usd) usd FROM ai_usage WHERE day>=? GROUP BY day').all(start.toISOString().slice(0, 10));
    const days = Array.from({ length: 14 }, (_, i) => { const x = new Date(start); x.setUTCDate(x.getUTCDate() + i); const day = x.toISOString().slice(0, 10), r = recent.find(v => v.day === day); return { day, calls: r?.calls || 0, usd: r?.usd || 0 }; });
    return {
      days,
      today: sum(rows.filter(r => r.day === d)), month: sum(rows), total: sum(all), since, monthLabel: month,
      features: [...byFeature].map(([k, list]) => ({ key: k, label: FEATURES[k] || k, ...sum(list) })).sort((a, b) => b.usd - a.usd),
      models: [...new Set(rows.map(r => r.model))]
    };
  }
  async function route(request) {
    const u = new URL(request.url);
    if (request.method === 'GET' && u.pathname === '/api/local/ai/usage') return json(summary());
    return null;
  }
  return { record, summary, route };
}
