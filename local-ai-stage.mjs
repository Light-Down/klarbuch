// Günstige Vorstufe vor Haiku (z. B. Jev, „Text rein, festes Schema raus, mit Sicherheit in Prozent“).
// Läuft nur, wenn Mark sie unter KI eingeschaltet hat, und nur für den Mail-Vorfilter („ist das eine Rechnung?“).
//   aus       – nichts geht an die Vorstufe (Standard)
//   vergleich – Vorstufe und Haiku antworten beide, entschieden wird mit Haiku; Klarbuch zählt, wie oft beide gleich lagen
//   an        – ist die Vorstufe sicher genug (Schwelle), gilt ihre Antwort; sonst fragt Klarbuch Haiku
// Adresse und Schlüssel trägt Mark selbst ein. Die Anfrage ist bewusst schlicht: POST {input, schema}, Antwort mit den
// Schema-Feldern und confidence (0–1 oder 0–100). Passt der Anbieter nicht dazu, bleibt alles beim alten Weg über Haiku.
import { json, fail } from './common.mjs';
import { secretVault, settingsStore } from './local-secrets.mjs';
import { berlinDate } from './local-storage.mjs';

const KEY = 'ai/vorstufe', MODES = ['aus', 'vergleich', 'an'];
const SCHEMA = { is_receipt: 'boolean', reason: 'string' };
const TASK = 'Ist diese E-Mail selbst ein Beleg (Rechnung, Quittung, Zahlungs- oder Kaufbestätigung mit Betrag, Abo-Abrechnung)? Kein Beleg: Newsletter, Werbung, Versandinfo ohne Betrag, Terminbestätigung, Sicherheitsmail, persönliche Nachricht.';

export function createStage({ store, vault = secretVault(store.dataRoot, 'vorstufe'), fetchImpl = globalThis.fetch, today = berlinDate }) {
  const settings = settingsStore(store);
  const config = () => ({ mode: 'aus', url: '', threshold: 85, name: 'Jev', stats: { calls: 0, sure: 0, compared: 0, agreed: 0, errors: 0, since: null }, ...(settings.get(KEY) || {}) });
  const save = patch => settings.set(KEY, { ...config(), ...patch });
  const bump = (patch) => { const c = config(); save({ stats: { ...c.stats, since: c.stats.since || today(), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, (c.stats[k] || 0) + v])) } }); };

  async function ask(payload) {
    const c = config(), key = await vault.get('api-key');
    if (c.mode === 'aus' || !c.url || !key) return null;
    try {
      const r = await fetchImpl(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ input: TASK + '\n\n' + JSON.stringify(payload), schema: SCHEMA }), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const d = await r.json(), out = d.output || d.result || d.decision || d;
      let conf = Number(d.confidence ?? out.confidence); if (conf > 1) conf /= 100;
      if (typeof out.is_receipt !== 'boolean' || !(conf >= 0 && conf <= 1)) throw Error('Antwort passt nicht zum Schema');
      const sure = c.mode === 'an' && conf * 100 >= c.threshold;
      bump({ calls: 1, sure: sure ? 1 : 0 });
      return { sure, is_receipt: out.is_receipt, reason: String(out.reason || ''), confidence: conf, via: c.name };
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
    if (b.threshold !== undefined) { const t = Math.round(Number(b.threshold)); if (!(t >= 50 && t <= 99)) fail('Die Schwelle muss zwischen 50 und 99 % liegen.'); patch.threshold = t; }
    if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, 30) || 'Jev';
    if (b.resetStats) patch.stats = { calls: 0, sure: 0, compared: 0, agreed: 0, errors: 0, since: null };
    if (b.apiKey !== undefined) { const k = String(b.apiKey).trim(); await vault.set('api-key', k); }
    save(patch); settings.audit?.('settings', KEY, 'update', { mode: config().mode, keyChanged: b.apiKey !== undefined });
    return json({ ok: true });
  }
  return { ask, learn, route, config };
}
