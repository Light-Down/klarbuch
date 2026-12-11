// Günstige Vorstufe vor Haiku: Jev von TypeSafe über die Decisions-API von OpenRouter
// (POST https://openrouter.ai/api/alpha/decisions; Eingabe ca. 0,04 Dollar pro Mio. Tokens, Ausgabe kostenlos).
// Jev beantwortet eine Ja/Nein-Frage (Typ „noul“) mit der Ja-Wahrscheinlichkeit p; Sicherheit = max(p, 1-p).
// Geroutet wird nur zu Anbietern ohne Speicherung (zdr, data_collection: deny).
// Läuft nur, wenn Mark sie unter KI eingeschaltet hat, und nur für den Mail-Vorfilter („ist das eine Rechnung?“).
//   aus       – nichts geht an die Vorstufe (Standard)
//   vergleich – Vorstufe und Haiku antworten beide, entschieden wird mit Haiku; Klarbuch zählt, wie oft beide gleich lagen
//   an        – ist die Vorstufe sicher genug (Schwelle), gilt ihre Antwort; sonst fragt Klarbuch Haiku
// Den OpenRouter-Schlüssel trägt Mark selbst ein (KI-Fenster oder scripts/openrouter-key.sh). Fehler der Vorstufe
// halten nichts auf: dann bleibt alles beim alten Weg über Haiku.
import { json, fail } from './common.mjs';
import { secretVault, settingsStore } from './local-secrets.mjs';
import { berlinDate } from './local-storage.mjs';

const KEY = 'ai/vorstufe', MODES = ['aus', 'vergleich', 'an'];
export const OPENROUTER_DECISIONS = 'https://openrouter.ai/api/alpha/decisions', JEV_MODEL = 'typesafe/jev-1.14';
export const CRITERIA = { true: 'Die Mail ist selbst ein Beleg mit Betrag (Rechnung, Quittung, Zahlungs-/Kaufbestätigung, Abo-Abrechnung).', false: 'Kein Beleg: Newsletter, Werbung, Versandinfo ohne Betrag, Termin, Sicherheitsmail, persönliche Nachricht.' };
const EMPTY_STATS = () => ({ calls: 0, sure: 0, compared: 0, agreed: 0, errors: 0, usd: 0, since: null });
const TASK = 'Ist diese E-Mail selbst ein Beleg (Rechnung, Quittung, Zahlungs- oder Kaufbestätigung mit Betrag, Abo-Abrechnung)? Kein Beleg: Newsletter, Werbung, Versandinfo ohne Betrag, Terminbestätigung, Sicherheitsmail, persönliche Nachricht.';

export function createStage({ store, vault = secretVault(store.dataRoot, 'vorstufe'), fetchImpl = globalThis.fetch, today = berlinDate }) {
  const settings = settingsStore(store);
  const config = () => { const c = { mode: 'aus', threshold: 85, name: 'Jev', ...(settings.get(KEY) || {}) }; return { ...c, url: c.url || OPENROUTER_DECISIONS, model: c.model || JEV_MODEL, stats: { ...EMPTY_STATS(), ...(c.stats || {}) } }; };
  const save = patch => settings.set(KEY, { ...config(), ...patch });
  const bump = (patch) => { const c = config(); save({ stats: { ...c.stats, since: c.stats.since || today(), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, (c.stats[k] || 0) + v])) } }); };

  async function ask(payload) {
    const c = config(), key = await vault.get('api-key');
    if (c.mode === 'aus' || !key) return null;
    try {
      const body = { model: c.model, state: payload, questions: { is_receipt: { type: 'noul', instructions: TASK, criteria: CRITERIA } }, provider: { zdr: true, data_collection: 'deny' } };
      const r = await fetchImpl(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'X-Title': 'Klarbuch' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const d = await r.json(), a = d?.answers?.is_receipt;
      if (!a) throw Error('Antwort ohne is_receipt');
      if (a.type === 'refusal') throw Error('Jev hat die Antwort abgelehnt');
      const p = Number(a.noul);
      if (!(p >= 0 && p <= 1)) throw Error('Antwort passt nicht (noul fehlt)');
      const conf = Math.max(p, 1 - p), sure = c.mode === 'an' && conf * 100 >= c.threshold;
      bump({ calls: 1, sure: sure ? 1 : 0, usd: Number(d.usage?.cost) || 0 });
      return { sure, is_receipt: p >= 0.5, reason: c.name + ': ' + Math.round(p * 100) + ' % Beleg', confidence: conf, via: c.name };
    } catch (e) { bump({ errors: 1 }); console.error('Vorstufe:', e?.message || e); return null; }
  }
  // Nach der Haiku-Antwort: lagen beide gleich? (Grundlage für den 14-Tage-Vergleich)
  function learn(pre, finalIsReceipt) { if (pre && !pre.sure && typeof finalIsReceipt === 'boolean') bump({ compared: 1, agreed: pre.is_receipt === finalIsReceipt ? 1 : 0 }); }

  async function route(request) {
    const u = new URL(request.url);
    if (u.pathname !== '/api/local/ai/vorstufe') return null;
    if (request.method === 'GET') { const c = config(); return json({ ...c, hasKey: !!(await vault.get('api-key')), modes: MODES }); }
    if (request.method !== 'POST' || request.headers.get('Origin') !== u.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const b = await request.json().catch(() => ({}));
    const patch = {};
    if (b.mode !== undefined) { if (!MODES.includes(b.mode)) fail('Unbekannter Modus.'); patch.mode = b.mode; }
    if (b.url !== undefined) { const url = String(b.url).trim(); if (url && !/^https:\/\/[^\s]+$/.test(url)) fail('Bitte eine https-Adresse eintragen.'); patch.url = url; }
    if (b.model !== undefined) patch.model = String(b.model).trim().slice(0, 80) || JEV_MODEL;
    if (b.threshold !== undefined) { const t = Math.round(Number(b.threshold)); if (!(t >= 50 && t <= 99)) fail('Die Schwelle muss zwischen 50 und 99 % liegen.'); patch.threshold = t; }
    if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, 30) || 'Jev';
    if (b.resetStats) patch.stats = EMPTY_STATS();
    if (b.apiKey !== undefined) { const k = String(b.apiKey).trim(); await vault.set('api-key', k); }
    save(patch); settings.audit?.('settings', KEY, 'update', { mode: config().mode, keyChanged: b.apiKey !== undefined });
    return json({ ok: true });
  }
  return { ask, learn, route, config };
}
