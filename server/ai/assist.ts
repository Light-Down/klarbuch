// Kleine Helfer mit Claude Haiku (günstig, schnell). Alles hier macht nur Vorschläge; gebucht wird nichts.
// 1. Kategorie-Vorschlag beim Buchen: erst aus früheren Buchungen, nur wenn das nichts ergibt fragt Klarbuch Haiku.
// 2. Mail-Vorfilter: Mails ohne Anhang (Newsletter, Werbung, Versandinfos) erkennt Haiku vor dem teuren Einlesen.
// 3. Monats-Check: fehlende Belege, mögliche Doppelbuchungen, fehlende Abo-Belege, offene Bankumsätze und Entwürfe;
//    auf Wunsch prüft Haiku zusätzlich, ob Kategorien und Zuordnungen plausibel sind.
// 4. Regelvorschläge für die Bank: wurde derselbe Empfänger dreimal gleich gebucht, schlägt Klarbuch eine feste Regel vor.
//    Angenommene Regeln wirken beim nächsten Abruf wie die eingebauten Regeln (ohne KI).
// Haiku ist hier fest eingestellt, unabhängig vom Modell fürs Beleg-Einlesen. Höchstens DAILY_LIMIT Aufrufe am Tag.
import Anthropic from '@anthropic-ai/sdk';
import { checkOrigin, errorInfo, fail, json } from '../app/common.ts';
import { settingsStore } from '../store/secrets.ts';
import { berlinDate, currentDb, type Row, type Store } from '../store/storage.ts';
import { grossOf } from '../bank/match.ts';
import { cachedSystem } from './knowledge.ts';
import { learnedMailRows, deriveRules, ruleFor, pdfText, pdfPart } from '../receipts/mail-rules.ts';
import type { MailFacts, Stage } from './stage.ts';
import type { Meter } from './usage.ts';

export const ASSIST_MODEL = 'claude-haiku-5-5';
const DAILY_LIMIT = 300, RULES_KEY = 'bank/learned-rules', DAY = 864e5;

// ---------- Kleinteile, auch für die anderen KI-Module ----------
export const hasTable = (db: ReturnType<typeof currentDb>, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
export function parseJson(text: unknown): Row | null {
  try { return JSON.parse(String(text)); } catch { return null; }
}
/** Inhalt einer Anfrage, die etwas auslöst: nur per POST aus Klarbuch selbst. */
export async function postBody(request: Request): Promise<Row> {
  if (request.method !== 'POST' || !checkOrigin(request)) fail('Die Anfrage wurde nicht akzeptiert.', 403);
  return request.json().catch(() => ({}));
}
const logError = (what: string, e: unknown) => console.error(what + ':', errorInfo(e).status || '', errorInfo(e).message || e);

const letters: Record<string, string> = { ä: 'a', ö: 'o', ü: 'u', ß: 'ss' };
const flat = (value: unknown) => String(value || '').toLowerCase().replace(/[äöüß]/g, letter => letters[letter]!);
export const squash = (value: unknown) => flat(value).replace(/[^a-z0-9]/g, '');
const words = (value: unknown) => flat(value).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^\d+$/.test(w));
const clip = (value: unknown, length: number) => String(value ?? '').trim().slice(0, length);
const euro = (cents: number) => (cents / 100).toFixed(2).replace('.', ',') + ' €';
const de = (date: string) => date.split('-').reverse().join('.');
const day = (...date: [year: number, month: number, day: number]) => new Date(Date.UTC(...date)).toISOString().slice(0, 10);
const isPrivate = (entry: Row) => entry.classification === 'private';

// ---------- Aufrufe an Claude ----------
// Anfrage für einen Haiku-Aufruf mit festem JSON-Schema. Vorne steht immer derselbe Vorspann (Marks Regeln) mit Cache-Marke,
// danach die Aufgabe und zuletzt die Daten. So liest Claude den Vorspann ab dem zweiten Aufruf aus dem Zwischenspeicher.
// effort und Schema bleiben je Funktion gleich, sonst verfällt der Zwischenspeicher.
// Haiku denkt vor der Antwort nach, und das zählt zum Limit. Unter MIN_ROOM bleibt manchmal kein Platz für die Antwort.
// Bezahlt wird nur, was wirklich geschrieben wird.
const MIN_ROOM = 2500, MAX_ROOM = 12000;
export type Params = Anthropic.MessageCreateParamsNonStreaming;
interface Task { system: string; payload: unknown; schema: Record<string, unknown>; maxTokens?: number; ttl?: '1h'; model?: string }
export const jsonParams = ({ model = ASSIST_MODEL, system, payload, schema, maxTokens = MIN_ROOM, ttl }: Task): Params => ({
  model, max_tokens: Math.max(maxTokens, MIN_ROOM), system: cachedSystem(system, ttl),
  output_config: { effort: 'low', format: { type: 'json_schema', schema } },
  messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
});
/** Liest die JSON-Antwort. Eine abgeschnittene Antwort ist kein Ergebnis: Der Fehler trägt dann truncated. */
export function readJson(message: Anthropic.Message) {
  if (message.stop_reason === 'refusal') throw Error('Die KI hat die Anfrage abgelehnt.');
  if (message.stop_reason === 'max_tokens') throw Object.assign(Error('Die Antwort der KI war nicht vollständig.'), { truncated: true });
  return JSON.parse(message.content.find(block => block.type === 'text')?.text ?? '');
}
/** Dieselbe Anfrage mit viermal so viel Platz, oder null, wenn der schon ausgeschöpft ist. */
export const withMoreRoom = (params: Params) =>
  params.max_tokens < MAX_ROOM ? { ...params, max_tokens: Math.min(MAX_ROOM, params.max_tokens * 4) } : null;

interface ClientOptions { apiKey: string; model?: string; baseURL?: string; meter?: Meter }
/** Ein Haiku-Aufruf. Der Verbrauch (auch Cache-Tokens) geht an meter, damit Klarbuch die Kosten anzeigen kann. */
export function anthropicJson({ apiKey, model = ASSIST_MODEL, baseURL, meter = () => {} }: ClientOptions) {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 45000, ...(baseURL && { baseURL }) });
  return async ({ feature = 'sonstiges', ...task }: Task & { feature?: string }): Promise<{ data: any }> => {
    const send = async (params: Params) => {
      const response = await client.messages.create(params);
      meter(feature, response.model, response.usage);
      return response;
    };
    const params = jsonParams({ model, ...task }), more = withMoreRoom(params);
    let response = await send(params);
    if (response.stop_reason === 'max_tokens' && more) response = await send(more);
    return { data: readJson(response) };
  };
}

// ---------- Kategorie aus dem Verlauf ----------
export function categoryFromHistory(entries: Row[], { type, description }: { type: string; description: string }) {
  const key = squash(description), want = words(description);
  if (!key || !want.length) return null;
  const same = entries.filter(e => e.type === type && e.category);
  const mostly = (list: Row[]) => {
    const groups = Map.groupBy(list, e => e.category + '|' + (e.classification || 'operating'));
    const [best] = [...groups.values()].sort((a, b) => b.length - a.length), first = best![0]!;
    return { category: first.category, classification: first.classification || 'operating', count: best!.length, total: list.length, source: 'verlauf' };
  };
  const exact = same.filter(e => squash(e.description) === key);
  if (exact.length) {
    const found = mostly(exact), once = 'So hast du „' + clip(exact[0]!.description, 60) + '“ schon einmal gebucht.';
    return { ...found, reason: found.count === 1 ? once : found.count + '× so gebucht.' };
  }
  // Gleicher Anbieter: erstes Wort (meist der Händler) und mindestens die Hälfte der Wörter gemeinsam.
  const similar = same.filter(e => {
    const w = words(e.description);
    return w[0] === want[0] && want.filter(x => w.includes(x)).length / Math.min(want.length, w.length) >= 0.5;
  });
  if (!similar.length) return null;
  // Ein einzelner Treffer zählt nur, wenn der kürzere Text ganz im längeren steckt.
  const [short, long] = [words(similar[0]!.description), want].sort((a, b) => a.length - b.length) as [string[], string[]];
  if (similar.length === 1 && (short.length < 2 || !short.every(x => long.includes(x)))) return null;
  const found = mostly(similar);
  if (found.count / found.total < 0.75) return null;
  return { ...found, reason: 'Ähnliche Buchungen (' + clip(similar[0]!.description, 50) + ') hast du so gebucht.' };
}

// ---------- Monats-Check (ohne KI) ----------
interface Finding { kind: string; severity: 'hoch' | 'mittel' | 'niedrig'; title: string; detail: string; entryIds: string[] }
interface MonthData { month: string; entries: Row[]; bank?: Row[]; drafts?: Row[]; today?: string }
export function monthFindings({ month, entries, bank = [], drafts = [], today = berlinDate() }: MonthData) {
  const items: Finding[] = [], active = entries.filter(e => !e.archived), inMonth = active.filter(e => e.date.startsWith(month));
  const lines = (rows: Row[], text: (row: Row) => string) => rows.map(row => de(row.date) + ' ' + text(row) + ' ' + euro(row.amount)).join(' · ');
  const noFile = inMonth.filter(e => e.type === 'expense' && !e.file_name && !isPrivate(e));
  if (noFile.length) items.push({
    kind: 'beleg', severity: 'mittel', title: noFile.length + (noFile.length === 1 ? ' Ausgabe' : ' Ausgaben') + ' ohne Beleg',
    detail: lines(noFile.slice(0, 12), e => clip(e.description, 50)), entryIds: noFile.map(e => e.id),
  });
  // Mögliche Doppelbuchung: gleiche Art, gleicher Betrag, höchstens 3 Tage auseinander, ähnlicher Text oder ohne Text-Unterschied.
  for (const [i, a] of inMonth.entries()) for (const b of inMonth.slice(i + 1)) {
    // Verglichen wird der volle Betrag: 87,56 € zu 100 % und dieselben 87,56 € zu 80 % (70,05 €) sind derselbe Kauf.
    const sameAmount = a.amount === b.amount || grossOf(a).gross === grossOf(b).gross;
    if (a.type !== b.type || !sameAmount || Math.abs(Date.parse(a.date) - Date.parse(b.date)) > 3 * DAY) continue;
    const wordsA = words(a.description), wordsB = words(b.description);
    if (wordsA.length && wordsB.length && !wordsA.some(x => wordsB.includes(x))) continue;
    items.push({
      kind: 'doppelt', severity: 'hoch', title: 'Vielleicht doppelt gebucht: ' + clip(a.description, 50) + ' ' + euro(a.amount),
      detail: de(a.date) + ' und ' + de(b.date) + (a.file_name && b.file_name ? ', beide mit Beleg' : ''), entryIds: [a.id, b.id],
    });
  }
  // Laufende Ausgaben, die in mindestens 2 der 3 Vormonate da waren, in diesem Monat aber fehlen.
  const [y, m] = month.split('-').map(Number) as [number, number], before = [1, 2, 3].map(k => day(y, m - 1 - k, 1).slice(0, 7));
  const vendor = (e: Row) => words(e.description)[0] || '', expenses = active.filter(e => e.type === 'expense');
  const booked = new Set(expenses.filter(e => e.date.startsWith(month)).map(vendor));
  const earlier = expenses.filter(e => !isPrivate(e) && before.includes(e.date.slice(0, 7)) && vendor(e));
  const thisMonth = today.slice(0, 7), monthName = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('de-DE', { month: 'long', timeZone: 'UTC' });
  for (const [name, list] of Map.groupBy(earlier, vendor)) {
    const months = new Set(list.map(e => e.date.slice(0, 7))).size, usualDay = Math.max(...list.map(e => Number(e.date.slice(8, 10))));
    const due = thisMonth > month || (thisMonth === month && Number(today.slice(8, 10)) > usualDay + 3);
    if (months < 2 || booked.has(name) || !due) continue;
    const last = list.reduce((a, b) => b.date > a.date ? b : a), seen = 'zuletzt am ' + de(last.date) + ' mit ' + euro(last.amount);
    items.push({
      kind: 'abo', severity: 'mittel', title: clip(last.description, 60) + ' fehlt für ' + monthName,
      detail: 'Kam in ' + months + ' der letzten 3 Monate, ' + seen + '. Beleg oder Abbuchung prüfen.', entryIds: [last.id],
    });
  }
  const openBank = bank.filter(t => t.status === 'open' && t.date.startsWith(month));
  if (openBank.length) items.push({
    kind: 'bank', severity: 'mittel', title: openBank.length + (openBank.length === 1 ? ' Bankumsatz wartet' : ' Bankumsätze warten') + ' auf Zuordnung',
    detail: lines(openBank.slice(0, 8), t => clip(t.party || t.text, 40)), entryIds: [],
  });
  const waiting = drafts.filter(d => ['ready', 'error'].includes(d.status)).length;
  if (waiting) items.push({
    kind: 'entwurf', severity: 'niedrig',
    title: waiting + (waiting === 1 ? ' eingelesener Beleg wartet' : ' eingelesene Belege warten') + ' unter Belege → Einlesen',
    detail: '', entryIds: [],
  });
  return items;
}

// ---------- Was Haiku antworten muss ----------
const text = (description?: string) => ({ type: 'string', ...(description && { description }) });
const object = (properties: Row) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const CATEGORY_SCHEMA = object({
  category: text(),
  private: { type: 'boolean', description: 'true, wenn das eindeutig privat ist (keine Betriebsausgabe/-einnahme).' },
  reason: text('Ein kurzer Satz auf Deutsch.'),
});
const MAIL_SCHEMA = object({ is_receipt: { type: 'boolean' }, reason: text('Höchstens 12 Wörter auf Deutsch.') });
const FINDING_SCHEMA = object({
  id: text(), issue: text('Was auffällt, ein Satz auf Deutsch.'), suggestion: text('Was Mark ändern sollte, z. B. andere Kategorie.'),
});
const REVIEW_SCHEMA = object({ findings: { type: 'array', items: FINDING_SCHEMA } });
const CATEGORY_TASK = 'Wähle für eine neue Buchung die passende Kategorie genau aus der Liste. Orientiere dich an Marks bisherigen Buchungen.';
const MAIL_TASK = 'Klarbuch liest Belege aus E-Mails (aus einem Gmail-Label oder dem Posteingang). Entscheide, ob diese E-Mail selbst ein Beleg ist: Rechnung, Quittung, Zahlungs- oder Kaufbestätigung mit Betrag, Abo-Abrechnung. Kein Beleg: Newsletter, Werbung, Versand- oder Lieferinfo ohne Betrag, Terminbestätigung, Passwort- oder Sicherheitsmail, persönliche Nachricht. Im Zweifel is_receipt=true.';
const REVIEW_TASK = 'Prüfe die Buchungen eines Monats. Melde nur echte Auffälligkeiten: Kategorie passt nicht zur Beschreibung, etwas Privates ist als betrieblich gebucht (oder umgekehrt), Einnahme/Ausgabe vertauscht, ungewöhnlich hoher Betrag für die Art. Keine Kleinigkeiten, keine Stilfragen. Wenn alles plausibel ist, gib eine leere Liste zurück. Höchstens 10 Einträge.';

interface Rule {
  key: string; direction?: 'in' | 'out'; label: string; kind: 'private' | 'expense'; category: string | null; share: number | null;
  description: string | null; created: string; basedOn: number;
}
interface MailPart { type: string; data: Uint8Array; disposition?: string; charset?: string; name?: string }
interface Mail { from: string; subject: string; parts: MailPart[] }
interface Options {
  store: Store; apiKey: () => Promise<string | null>; meter?: Meter; prefilterStage?: Stage | null;
  clientFactory?: typeof anthropicJson; today?: () => string; now?: () => number;
}

export function createAssist({
  store, apiKey, clientFactory = anthropicJson, meter = () => {}, prefilterStage: stage = null, today = berlinDate, now = Date.now,
}: Options) {
  const db = currentDb(store), settings = settingsStore(store);
  const rows = (sql: string, ...values: string[]): Row[] => db.prepare(sql).all(...values);
  const usage = { day: '', calls: 0 };
  const limitReached = () => usage.day === today() && usage.calls >= DAILY_LIMIT;

  /** Antwort von Haiku; null ohne Schlüssel oder wenn das Tageslimit erreicht ist. */
  async function ai(task: Task & { feature: string }): Promise<any> {
    const key = await apiKey();
    if (!key || limitReached()) return null;
    if (usage.day !== today()) Object.assign(usage, { day: today(), calls: 0 });
    usage.calls++;
    return (await clientFactory({ apiKey: key, meter })(task)).data;
  }

  // ---- 1. Kategorie-Vorschlag ----
  async function suggestCategory(body: Row) {
    const type = body.type === 'income' ? 'income' : 'expense', description = clip(body.description, 150);
    const categories = (Array.isArray(body.categories) ? body.categories : []).map(c => clip(c, 40)).filter(Boolean).slice(0, 25);
    if (description.length < 3) return null;
    const entries = rows('SELECT description,type,category,classification FROM entries WHERE archived=0 ORDER BY date DESC LIMIT 2000');
    const known = categoryFromHistory(entries, { type, description });
    if (known && (!categories.length || categories.includes(known.category))) return known;
    if (!categories.length) return null;
    const examples = entries.filter(e => e.type === type && categories.includes(e.category)).slice(0, 30);
    const answer = await ai({
      feature: 'kategorie', system: CATEGORY_TASK, schema: CATEGORY_SCHEMA,
      payload: {
        art: type === 'income' ? 'Einnahme' : 'Ausgabe', beschreibung: description, betrag_euro: Number(body.amount) || null, kategorien: categories,
        bisherige_buchungen: examples.map(e => ({ text: clip(e.description, 80), kategorie: e.category })),
      },
    }).catch(e => logError('Kategorie-Vorschlag', e));
    if (!categories.includes(answer?.category)) return null;
    return { category: answer.category, classification: answer.private ? 'private' : 'operating', reason: clip(answer.reason, 160), source: 'ki' };
  }

  // ---- 2. Mail-Vorfilter (nur für Mails ohne Beleg-Anhang) ----
  function mailText({ parts }: Mail) {
    const body = (type: string) => parts.find(p => p.type === type && p.disposition !== 'attachment');
    const decode = ({ charset, data }: MailPart) => {
      try { return new TextDecoder(String(charset || 'utf-8').toLowerCase().replace(/^(us-)?ascii$/, 'utf-8')).decode(data); }
      catch { return Buffer.from(data).toString('latin1'); }
    };
    const plain = body('text/plain'), html = body('text/html');
    if (plain || !html) return plain ? decode(plain) : '';
    return decode(html).replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
  }
  let senderRules: { at: number; rules: ReturnType<typeof deriveRules> } | null = null;
  async function mailPrefilter(mail: Mail) {
    // Tageslimit erreicht: nicht raten, sondern später noch einmal (der Posteingang wartet dann bis morgen).
    if (limitReached()) return { later: true };
    // Bekannter Absender (alle bisherigen Belege gleich eingeordnet): nur wenn die Vorstufe „an“ ist, ohne KI als Beleg
    // durchlassen. Im Vergleich entscheidet weiter Haiku; Klarbuch zählt nur, ob die Regel gleich lag.
    if (!senderRules || now() - senderRules.at > 600000) senderRules = { at: now(), rules: deriveRules(learnedMailRows(db)) };
    const rule = stage && ruleFor(senderRules.rules, mail.from, mail.subject);
    if (rule && stage?.config().mode === 'an') return { receipt: true, via: 'Regel' };
    const payload: MailFacts = {
      von: clip(mail.from, 160), betreff: clip(mail.subject, 200), text: mailText(mail).replace(/\s+/g, ' ').trim().slice(0, 2500),
    };
    // „Rechnung im Anhang“: den Text des PDFs mitgeben, damit die Mail Inhalt hat.
    const pdf = pdfPart(mail), attached = pdf && await pdfText(pdf.data);
    if (attached) payload.anhang = attached;
    const pre = stage && await stage.ask(payload).catch(() => null);
    if (pre?.sure) return pre.is_receipt ? { receipt: true, via: pre.via } : { receipt: false, reason: pre.reason, via: pre.via };
    const answer = await ai({ feature: 'mail-filter', system: MAIL_TASK, payload, schema: MAIL_SCHEMA }).catch(e => logError('Mail-Vorfilter', e));
    if (typeof answer?.is_receipt === 'boolean') {
      stage?.learn(pre, answer.is_receipt);
      if (rule) stage?.learnRule(answer.is_receipt);
    }
    return answer?.is_receipt === false ? { receipt: false, reason: clip(answer.reason, 120) || 'Kein Beleg' } : { receipt: true };
  }

  // ---- 3. Monats-Check ----
  async function monthCheck(month: string | null, withAi: boolean) {
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('Ungültiger Monat.');
    const [y, m] = month.split('-').map(Number) as [number, number];
    const entries = rows(`SELECT id,date,description,type,amount,category,classification,file_name,archived,note FROM entries
      WHERE archived=0 AND date>=? AND date<? ORDER BY date`, day(y, m - 4, 1), day(y, m, 1));
    const bank = hasTable(db, 'bank_transactions') ? rows('SELECT date,amount,party,text,status FROM bank_transactions WHERE date LIKE ?', month + '-%') : [];
    const drafts = hasTable(db, 'receipt_drafts') ? rows("SELECT status FROM receipt_drafts WHERE status IN ('ready','error')") : [];
    const inMonth = entries.filter(e => e.date.startsWith(month));
    const items = monthFindings({ month, entries, bank, drafts, today: today() }), ai = withAi ? await review(month, inMonth.slice(0, 200), items) : null;
    const order = { hoch: 0, mittel: 1, niedrig: 2 };
    return { month, items: items.sort((a, b) => order[a.severity] - order[b.severity]), ai, entries: inMonth.length };
  }
  /** Lässt Haiku die Buchungen prüfen und ergänzt, was auffällt, in items. */
  async function review(month: string, list: Row[], items: Finding[]) {
    if (!list.length) return { status: 'leer' };
    const use: Record<string, string> = { private: 'privat', asset: 'Anschaffung' };
    const buchungen = list.map(e => ({
      id: e.id, datum: e.date, art: e.type === 'income' ? 'Einnahme' : 'Ausgabe', beschreibung: clip(e.description, 100),
      betrag_euro: e.amount / 100, kategorie: e.category, zuordnung: use[e.classification] ?? 'betrieblich',
    }));
    try {
      const answer = await ai({ feature: 'monatscheck', system: REVIEW_TASK, payload: { monat: month, buchungen }, schema: REVIEW_SCHEMA });
      if (!answer) return { status: 'aus', text: 'Kein KI-Schlüssel hinterlegt oder Tageslimit erreicht.' };
      const found = ((answer.findings || []) as Row[]).flatMap(f => {
        const e = list.find(entry => entry.id === f.id);
        return e ? [{
          kind: 'ki', severity: 'niedrig' as const, title: clip(e.description, 50) + ' (' + de(e.date) + ', ' + euro(e.amount) + ')',
          detail: clip(f.issue, 200) + (f.suggestion ? ' Vorschlag: ' + clip(f.suggestion, 160) : ''), entryIds: [e.id],
        }] : [];
      }).slice(0, 10);
      items.push(...found);
      return { status: 'ok', count: found.length };
    } catch (e) {
      logError('Monats-Check KI', e);
      return { status: 'fehler', text: 'Claude war nicht erreichbar. Die Prüfung ohne KI steht oben.' };
    }
  }

  // ---- 4. Gelernte Bank-Regeln ----
  const stored = (): { rules: Rule[]; dismissed: string[] } => ({ rules: [], dismissed: [], ...settings.get(RULES_KEY) });
  const txKey = (tx: Row) => squash(tx.party) || squash(words(tx.text).slice(0, 3).join(' '));
  const directionOf = (tx: Row) => tx.amount < 0 ? 'out' : 'in';
  // Alte Regeln haben noch keine Richtung, sie galten immer für Abbuchungen.
  const ruleId = ({ key, direction }: Pick<Rule, 'key' | 'direction'>) => key + '|' + (direction || 'out');
  function learnedRule(tx: Row) {
    const key = txKey(tx), direction = directionOf(tx), rule = key && stored().rules.find(r => ruleId(r) === ruleId({ key, direction }));
    if (!rule) return null;
    const known = { confidence: 'hoch', source: 'regel', auto: true, rule: rule.key }, reason = 'Deine Regel für „' + rule.label + '“';
    if (rule.kind === 'private') return { kind: 'private', reason: reason + ': privat. Automatisch aussortiert.', ...known };
    if (direction !== 'out') return null;
    return { kind: 'expense', description: rule.description, category: rule.category, share: rule.share, reason: reason + '.', ...known };
  }
  function ruleSuggestions() {
    if (!hasTable(db, 'bank_transactions')) return [];
    const { rules, dismissed } = stored(), known = new Set([...rules.map(ruleId), ...dismissed]);
    const decided = rows(`SELECT date,amount,party,text,decision FROM bank_transactions
      WHERE status IN ('booked','ignored') AND decision IS NOT NULL ORDER BY date DESC LIMIT 3000`).flatMap(tx => {
      const d = parseJson(tx.decision), key = txKey(tx), direction = directionOf(tx) as 'in' | 'out';
      return key.length >= 3 && (d?.kind === 'private' || (d?.kind === 'expense' && direction === 'out')) ? [{ ...tx, key, direction, d } as Row] : [];
    });
    const same = ({ d }: Row) => d.kind === 'private' ? 'private' : 'expense|' + d.category + '|' + d.share;
    return [...Map.groupBy(decided, tx => ruleId(tx as Rule))].flatMap(([id, list]) => {
      const { key, direction, party, text, date, d } = list[0]!;
      if (list.length < 3 || known.has(id) || new Set(list.map(same)).size !== 1) return [];
      return [{
        key, direction, label: clip(party || text, 60), kind: d.kind, category: d.category || null, share: d.share ?? null,
        description: d.kind === 'expense' ? clip(d.description, 150) : null, count: list.length, last: date, amounts: list.slice(0, 3).map(tx => tx.amount),
      }];
    }).sort((a, b) => b.count - a.count).slice(0, 20);
  }
  function updateRules(body: Row) {
    const all = stored(), wanted = { key: clip(body.key, 80), direction: body.direction === 'in' ? 'in' : 'out' } as const;
    const { key, direction } = wanted, others = all.rules.filter(r => ruleId(r) !== ruleId(wanted));
    if (!/^[a-z0-9]{3,80}$/.test(key)) fail('Unbekannte Regel.');
    const save = (change: Partial<typeof all>, action: string, value: unknown = wanted) => {
      settings.set(RULES_KEY, { ...all, ...change });
      settings.audit('settings', RULES_KEY, 'learned_rule_' + action, value);
    };
    if (body.action === 'dismiss') save({ dismissed: [...new Set([...all.dismissed, ruleId(wanted)])].slice(-500) }, 'dismiss');
    else if (body.action === 'delete') {
      if (others.length === all.rules.length) fail('Regel nicht gefunden.', 404);
      save({ rules: others }, 'delete');
    } else if (body.action === 'accept') {
      const found = ruleSuggestions().find(s => ruleId(s) === ruleId(wanted));
      if (!found) fail('Dieser Vorschlag ist nicht mehr aktuell.', 409);
      const { label, kind, category, share, count } = found, created = new Date(now()).toISOString();
      const description = kind === 'expense' && body.description !== undefined ? clip(body.description, 150) : found.description;
      if (kind === 'expense' && body.description !== undefined && !description) fail('Bitte eine Beschreibung eintragen.');
      const rule: Rule = { key, direction, label, kind, category, share, description, created, basedOn: count };
      save({ rules: [...others, rule] }, 'add', rule);
      // Offene Umsätze dieses Empfängers bekommen den Regel-Vorschlag sofort (gebucht wird erst beim nächsten Abruf oder per Klick).
      const open = rows("SELECT id,amount,party,text FROM bank_transactions WHERE status='open'").filter(tx => learnedRule(tx)?.rule === key);
      const update = db.prepare('UPDATE bank_transactions SET suggestion=?,updated=?,version=version+1 WHERE id=?');
      for (const tx of open) update.run(JSON.stringify(learnedRule(tx)), created, tx.id);
      return { ok: true, rule, applied: open.length };
    } else fail('Unbekannte Aktion.');
    return { ok: true };
  }

  async function route(request: Request) {
    const { pathname, searchParams } = new URL(request.url);
    if (!pathname.startsWith('/api/local/assist/')) return null;
    const name = pathname.slice('/api/local/assist/'.length);
    if (request.method === 'GET' && name === 'month-check') return json(await monthCheck(searchParams.get('month'), searchParams.get('ai') === '1'));
    if (request.method === 'GET' && name === 'bank-rules') return json({ rules: stored().rules, suggestions: ruleSuggestions() });
    if (request.method !== 'POST') fail('Methode nicht erlaubt.', 405);
    const body = await postBody(request);
    if (name === 'category') return json({ suggestion: await suggestCategory(body) });
    if (name === 'bank-rules') return json(updateRules(body));
    fail('Unbekannte Funktion.', 404);
  }
  return { route, mailPrefilter, learnedRule, usage };
}
