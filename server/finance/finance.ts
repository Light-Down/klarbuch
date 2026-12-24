// Finanzen: dritter Arbeitsbereich neben Buchhaltung und CRM. Liest die Kontoumsätze (bank_transactions) nur,
// bucht nichts und ändert keine Buchung. Eigene Tabellen: finance_items (Abos und feste Zahlungen),
// finance_questions (Rückfragen an Mark), finance_plans (geplante Anschaffungen), finance_merchants
// (gemerkte Kategorien je Händler), finance_signals (Hinweise aus E-Mails).
// 1. Jeder Umsatz bekommt einen Händler und eine Kategorie (merchants.ts: Regeln, gemerkte Zuordnung, auf Wunsch Haiku).
// 2. Wiederkehrende Zahlungen werden erkannt (recurring.ts: Rhythmus aus den Abständen, bekannte Abo-Anbieter schon ab der 1. Zahlung).
// 3. Bleibt eine Zahlung aus, fällt sie aus der Vorschau und Klarbuch fragt nach (gekündigt, einmalig, kommt noch).
//    Eine E-Mail mit Kündigungsbestätigung beantwortet die Frage von allein.
// 4. Geplante Anschaffungen: Betrag und Zielmonat ergeben eine Rücklage pro Monat; der Ausblick (calc.ts) rechnet aus,
//    was in den nächsten Monaten frei bleibt.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { anthropicJson, ASSIST_MODEL, jsonParams, squash } from '../ai/assist.ts';
import { fail, json, now } from '../app/common.ts';
import { berlinDate, currentDb, type Row } from '../store/storage.ts';
import {
  addDays,
  addMonths,
  CATEGORIES,
  comingFrom,
  cumulative,
  diffDays,
  dueOf,
  isDay,
  isIncome,
  isInterval,
  lastDay,
  monthDiff,
  monthEnd,
  monthOf,
  monthSummary,
  nextDate,
  outlook,
  perMonth,
  planCovered,
  planRate,
  rhythm,
  spendingCategories,
  sumUp,
  upcoming,
  type Finance,
  type Question,
  type StoredItem,
  type StoredPlan,
} from './calc.ts';
import { clip, enrich, merchantOf, type BankRow, type EnrichedTx } from './merchants.ts';
import { detect } from './recurring.ts';
import {
  labelRequest,
  purchaseRequest,
  signalRequest,
  sortRequest,
  type LabelAnswer,
  type PurchaseAnswer,
  type SignalAnswer,
  type SortAnswer,
} from './requests.ts';

export { CATEGORIES, INTERVALS, perMonth } from './calc.ts';
export { kindOf, merchantOf } from './merchants.ts';

const AI_DAILY = 40;
const MAIL_WORDS =
  /k[üu]ndigung|gek[üu]ndigt|cancel|storniert|abo\b|abonnement|subscription|mitgliedschaft|membership|verl[äa]ngert|renew|testphase|trial|probeabo|willkommen bei|welcome to|zahlungsplan|preis[äa]nderung|price change/i;
const ORDER_WORDS =
  /bestell|order|rechnung|invoice|beleg|receipt|quittung|ihr einkauf|dein einkauf|zahlung(?:sbest| erhalten)|payment|kaufbest|gekauft|purchase|buchungsbest/i;

const uid = () => randomBytes(12).toString('hex');
const euro = (cent: number) => (cent / 100).toFixed(2).replace('.', ',') + ' €';
const german = (day: string) => day.split('-').reverse().join('.');
const euroToCent = (amount: unknown) => Math.max(0, Math.round((Number(amount) || 0) * 100));
/** Buchungstexte, die mehr Nummern als Inhalt tragen, bekommen eine kurze Zeile. */
export const noisyText = (text: string) => text.length > 60 || /\d{6,}/.test(text) || (text.match(/\d/g) || []).length > 10;
const cleanLabel = (value: unknown) =>
  clip(clip(String(value || '').replace(/\b\d{5,}\b/g, ''), 500).replace(/^[\s.,;:–-]+|[\s.,;:–-]+$/g, ''), 70);

interface MailPart {
  type: string;
  disposition?: string;
  charset?: string;
  data: Uint8Array;
}
export interface Mail {
  subject: string;
  from: string;
  date: string;
  messageId?: string;
  parts?: MailPart[];
}
function mailText({ parts = [] }: Mail) {
  const find = (type: string) => parts.find(part => part.type === type && part.disposition !== 'attachment');
  const part = find('text/plain') || find('text/html');
  if (!part) return '';
  let text;
  try {
    text = new TextDecoder(part.charset || 'utf-8').decode(part.data);
  } catch {
    text = Buffer.from(part.data).toString('latin1');
  }
  return clip(
    text
      .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' '),
    2500,
  );
}

// ---------- Eingaben prüfen ----------
const money = (value: unknown) => {
  const cent = Math.round(
    Number(
      String(value ?? '')
        .replace(/\./g, '')
        .replace(',', '.'),
    ) * 100,
  );
  return cent > 0 && cent <= 100000000 ? cent : fail('Bitte einen Betrag eintragen.');
};
const named = (value: unknown, length: number, message: string) => {
  const name = clip(value, length);
  return name.length >= 2 ? name : fail(message);
};
const itemName = (value: unknown) => named(value, 60, 'Bitte einen Namen eintragen.');
const planName = (value: unknown) => named(value, 80, 'Bitte eintragen, was du anschaffen willst.');
const validInterval = (value: unknown) => (isInterval(value) ? value : fail('Bitte einen Rhythmus wählen.'));
const validDay = (value: unknown, message: string) => (isDay(value) ? value : fail(message));
const validMonth = (value: unknown) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value)) ? String(value) : fail('Bitte einen Monat wählen.'));

interface Options {
  store: { readonly sqlite: DatabaseSync };
  apiKey?: () => Promise<string | null | undefined>;
  clientFactory?: (options: any) => (request: any) => Promise<{ data: any }>;
  /** Zählt den Verbrauch, siehe server/ai/usage.ts. */
  meter?: (...usage: any[]) => void;
  /** Sammelaufträge zum halben Preis, siehe server/ai/batch.ts. */
  batch?: {
    enqueue(kind: string, key: string, job: object): unknown;
    on(kind: string, handler: (answer: any, meta: any) => unknown): void;
  } | null;
  today?: () => string;
  invoices?: () => { remaining: number }[];
}
export function createFinance({
  store,
  apiKey = async () => null,
  clientFactory = anthropicJson,
  meter = () => {},
  batch = null,
  today = berlinDate,
  invoices = () => [],
}: Options) {
  const db = currentDb(store);
  db.exec(`CREATE TABLE IF NOT EXISTS finance_items (
    id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, merchant TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, direction TEXT NOT NULL,
    amount INTEGER NOT NULL, previous INTEGER, interval TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
    next_due TEXT, status TEXT NOT NULL, basis TEXT NOT NULL, user_state TEXT, user_name TEXT, user_interval TEXT, ended_at TEXT, snooze_until TEXT,
    note TEXT NOT NULL DEFAULT '', manual INTEGER NOT NULL DEFAULT 0, business INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS finance_questions (
    id TEXT PRIMARY KEY, item_key TEXT NOT NULL, kind TEXT NOT NULL, period TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', answer TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE (item_key, kind, period));
  CREATE TABLE IF NOT EXISTS finance_plans (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL, due TEXT NOT NULL, start TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS finance_merchants (
    key TEXT PRIMARY KEY, name TEXT, category TEXT, sub INTEGER, source TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS finance_signals (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, provider TEXT NOT NULL, merchant TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, interval TEXT,
    effective TEXT, summary TEXT NOT NULL, sender TEXT NOT NULL, subject TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE, item_key TEXT, status TEXT NOT NULL DEFAULT 'open');
  CREATE TABLE IF NOT EXISTS finance_labels (tx_id TEXT PRIMARY KEY, label TEXT NOT NULL, source TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS finance_purchases (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, provider TEXT NOT NULL, merchant TEXT NOT NULL, amount INTEGER NOT NULL, date TEXT, what TEXT NOT NULL,
    subject TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE)`);

  // ---- Datenbank ----
  type Fields = Record<string, SQLInputValue>;
  const all = <T = Row>(sql: string, ...values: SQLInputValue[]) => db.prepare(sql).all(...values) as T[];
  const byId = <T = Row>(table: string, id: string) => db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) as T | undefined;
  /** Neue Zeile. Vorhandene bleiben unverändert, außer end sagt, was dann gilt. */
  const insert = (table: string, row: Fields, end = 'ON CONFLICT DO NOTHING') =>
    db.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).fill('?')}) ${end}`).run(...Object.values(row));
  const update = (table: string, id: string, fields: Partial<Record<keyof StoredItem | keyof StoredPlan | 'answer', SQLInputValue>>) =>
    db
      .prepare(`UPDATE ${table} SET ${Object.keys(fields).map(key => key + '=?')},updated=? WHERE id=?`)
      .run(...Object.values(fields), now(), id);
  const created = () => ({ created: now(), updated: now() });
  const updateItem = (id: string, fields: Partial<StoredItem>) => update('finance_items', id, fields as Fields);

  function load() {
    const known = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bank_transactions'").get();
    const rows = known
      ? all<BankRow>('SELECT id,account,date,amount,party,text,suggestion,decision,result FROM bank_transactions ORDER BY date,id')
      : [];
    return enrich(
      rows,
      new Map(all('SELECT * FROM finance_merchants').map(row => [row.key, { ...row, sub: row.sub === null ? undefined : !!row.sub }])),
    );
  }
  const ask = (item_key: string, kind: Question['kind'], period: string, title: string, text: string) =>
    insert('finance_questions', {
      id: uid(),
      item_key,
      kind,
      period,
      title: clip(title, 160),
      text: clip(text, 600),
      status: 'open',
      ...created(),
    });
  const closeQuestions = (itemKey: string, answer: string) =>
    db
      .prepare("UPDATE finance_questions SET status='done',answer=?,updated=? WHERE item_key=? AND status='open'")
      .run(answer, now(), itemKey);

  const usage = { day: '', calls: 0 };
  async function ai<T>(request: object): Promise<T | null> {
    const key = await apiKey();
    if (!key) return null;
    if (usage.day !== today()) Object.assign(usage, { day: today(), calls: 0 });
    if (usage.calls >= AI_DAILY) return null;
    usage.calls++;
    return (await clientFactory({ apiKey: key, model: ASSIST_MODEL, meter })(request)).data;
  }

  // ---- Abgleich der erkannten Posten mit dem gespeicherten Stand. Schreibt nur, wenn sich etwas geändert hat. ----
  function sync(txs = load()) {
    const day = today(),
      stored = new Map(all<StoredItem>('SELECT * FROM finance_items').map(item => [item.key, item]));
    const baseline = [...stored.values()].every(item => item.manual),
      txIds = new Map<string, string[]>();
    let changed = 0;
    for (const found of detect(txs)) {
      const { key, merchant, name, category, direction, amount, previous, count, first, last, basis } = found,
        business = found.business ? 1 : 0;
      txIds.set(key, found.txIds);
      const old = stored.get(key);
      if (!old) {
        // Erster Lauf: alles Vorhandene still übernehmen. Später: Neues als neu markieren, bei bloßem Hinweis nachfragen.
        const isNew = !baseline && diffDays(txs[0].date, first) >= 20,
          status = basis === 'hinweis' && isNew ? 'candidate' : 'active';
        insert('finance_items', {
          id: uid(),
          key,
          merchant,
          name,
          category,
          direction,
          amount,
          previous,
          interval: found.interval,
          count,
          first_seen: first,
          last_seen: last,
          next_due: nextDate(last, found.interval),
          status,
          basis,
          note: isNew ? 'neu' : '',
          business,
          ...created(),
        });
        const text = `Am ${german(first)} wurden ${euro(amount)} abgebucht. Der Text klingt nach einem Abo oder Vertrag. Läuft das weiter?`;
        if (status === 'candidate') ask(key, 'neu', monthOf(first), name + ': ist das ein Abo?', text);
        changed++;
        continue;
      }
      let { status, note } = old;
      if (last > old.last_seen) {
        // Wieder abgebucht: ausgebliebene Posten leben auf, außer Mark hat „kein Abo“ gesagt.
        if (['lapsed', 'onetime'].includes(status) && old.user_state !== 'notsub' && count >= 2) {
          status = 'active';
          note = '';
          closeQuestions(key, 'wieder abgebucht');
        }
        if (status === 'ended' && old.user_state === 'cancelled' && (!old.ended_at || last > addDays(old.ended_at, 3))) {
          const text = `Am ${german(last)} gingen ${euro(amount)} ab, obwohl der Posten als gekündigt markiert ist.`;
          ask(key, 'trotzdem', last, old.user_name || old.name + ' wurde trotz Kündigung abgebucht', text);
        }
        if (status === 'candidate' && count >= 2 && basis === 'rhythmus') {
          status = 'active';
          closeQuestions(key, 'zweite Abbuchung');
        }
      }
      const interval = old.user_interval || found.interval;
      const fields: Partial<StoredItem> = {
        amount,
        previous,
        count,
        first_seen: first,
        last_seen: last,
        next_due: nextDate(last, interval),
        status,
        interval,
        name: old.user_name ? old.name : name,
        category,
        note,
        business,
      };
      if (Object.entries(fields).some(([field, value]) => old[field as keyof StoredItem] !== value)) {
        updateItem(old.id, { ...fields, basis });
        changed++;
      }
    }
    // Ausgebliebene Zahlungen: nach der Wartefrist aus der Vorschau nehmen und (außer bei offensichtlichen Einmalzahlungen) nachfragen.
    // Jeder Posten einzeln: Auch ein UPDATE ohne Treffer gilt als Schreiben, und dann müsste jedes Ansehen in die Warteschlange (server/app/read-beside.ts).
    const cancelled = all("SELECT * FROM finance_signals WHERE kind='gekuendigt'");
    for (const item of all<StoredItem>("SELECT * FROM finance_items WHERE status='active'")) {
      const { id, key, interval } = item,
        due = dueOf(item),
        ended = item.ended_at && item.ended_at <= day;
      if (!ended && (item.manual ? due >= day : diffDays(due, day) <= rhythm(interval).grace)) continue;
      changed++;
      const signal = cancelled.find(row => row.merchant === item.merchant || row.item_key === key);
      if (ended) updateItem(id, { status: 'ended' });
      else if (item.manual) updateItem(id, { next_due: comingFrom(due, interval, day), last_seen: due });
      else if (signal) {
        updateItem(id, { status: 'ended', ended_at: signal.effective || due, note: 'Laut E-Mail gekündigt' });
        closeQuestions(key, 'laut E-Mail gekündigt');
      } else if (item.count <= 1 && !item.user_state && item.basis === 'hinweis')
        updateItem(id, { status: 'onetime', note: 'Kam nur einmal, zählt als Einmalzahlung' });
      else {
        updateItem(id, { status: 'lapsed', note: 'Nicht mehr abgebucht' });
        const income = item.direction === 'in',
          expected = `Erwartet um den ${german(due)} (${euro(item.amount)}), `;
        const once =
          item.count <= 1 ? 'Es gab bisher nur diese eine Abbuchung. War das einmalig oder hast du gekündigt?' : 'Hast du gekündigt?';
        const title = `${item.user_name || item.name} wurde nicht mehr ${income ? 'überwiesen' : 'abgebucht'}`;
        ask(key, 'fehlt', due, title, expected + (income ? 'bisher nicht eingegangen.' : `zuletzt am ${german(item.last_seen)}. ${once}`));
      }
    }
    return { changed, txIds };
  }

  // ---- Kurze Zeilen für Umsätze: „wofür“ aus der Bestell- oder Rechnungsmail, sonst fasst Haiku den Buchungstext zusammen ----
  type Labels = Map<string, { label: string; source: 'mail' | 'ki' }>;
  const labels = (): Labels =>
    new Map(all('SELECT tx_id,label,source FROM finance_labels').map(row => [row.tx_id, { label: row.label, source: row.source }]));
  const putLabel = (tx_id: string, label: string, source: 'mail' | 'ki') =>
    insert(
      'finance_labels',
      { tx_id, label, source, updated: now() },
      `ON CONFLICT(tx_id) DO UPDATE SET label=excluded.label,source=excluded.source,updated=excluded.updated
       WHERE finance_labels.source!='mail' OR excluded.source='mail'`,
    );
  /** Kauf aus der Mail passt zum Umsatz: gleicher Betrag, Abbuchung bis 3 Tage vor und 12 Tage nach dem Kaufdatum, Händler passt (auch über PayPal). */
  function matchPurchases(txs: EnrichedTx[], have: Labels) {
    const open = new Set(all("SELECT * FROM finance_purchases WHERE what!='' AND amount>0"));
    let matched = 0;
    for (const t of txs) {
      if (t.amount >= 0 || have.get(t.id)?.source === 'mail') continue;
      const hit = [...open].find(({ amount, date, merchant }) => {
        const days = date ? diffDays(date, t.date) : 0;
        const similar = () =>
          merchant.length >= 4 && (t.key.includes(merchant) || merchant.includes(t.key) || squash(t.text).includes(merchant));
        return amount === -t.amount && days >= -3 && days <= 12 && (merchant === t.key || similar());
      });
      if (!hit) continue;
      open.delete(hit);
      putLabel(t.id, hit.what, 'mail');
      matched++;
    }
    return matched;
  }
  const pendingLabels = (txs: EnrichedTx[], have: Labels) =>
    txs.filter(t => (t.kind === 'aus' || t.kind === 'ein') && !have.has(t.id) && noisyText(t.text) && diffDays(t.date, today()) <= 120);
  let labelling = false;
  async function aiLabels() {
    if (labelling) return { labelled: 0, busy: true };
    labelling = true;
    try {
      const txs = load(),
        mailed = matchPurchases(txs, labels()),
        open = pendingLabels(txs, labels()).reverse(),
        part = open.slice(0, 30);
      if (!open.length) return { labelled: mailed, open: 0 };
      const umsaetze = part.map(t => ({
        id: t.id,
        haendler: t.name,
        zahlweg: t.via || 'Konto/Karte',
        betrag_euro: t.amount / 100,
        text: clip(t.text, 300),
      }));
      const answer = await ai<LabelAnswer>({ ...labelRequest, payload: { umsaetze } });
      if (!answer) return { labelled: mailed, open: open.length, unavailable: true };
      let labelled = mailed;
      // Auch ohne brauchbare Antwort wird jeder Umsatz abgehakt, damit nichts zweimal gefragt wird.
      for (const t of part) {
        const text = cleanLabel(answer.labels?.find(row => row.id === t.id)?.label),
          label = squash(text) === squash(t.name) ? '' : text;
        putLabel(t.id, label, 'ki');
        if (label) labelled++;
      }
      return { labelled, open: open.length - part.length };
    } finally {
      labelling = false;
    }
  }

  // ---- E-Mail-Hinweise: wird für jede abgerufene Mail aufgerufen (nur lesen, nie blockieren) ----
  interface MailMeta {
    id: string;
    from: string;
    subject: string;
  }
  /** Nicht eilig: als Sammelauftrag (halber Preis), das Ergebnis kommt meist innerhalb einer Stunde. */
  async function readMail<T, R>(
    request: { feature: string },
    payload: object,
    meta: MailMeta,
    apply: (answer: T | null, meta: MailMeta) => R,
  ) {
    if (!batch) return apply(await ai<T>({ ...request, payload }), meta);
    batch.enqueue(request.feature, meta.id, {
      feature: request.feature,
      params: jsonParams({ ...request, payload, ttl: '1h' } as any),
      meta,
    });
    return { queued: true };
  }
  async function mailSignal(mail: Mail) {
    const subject = clip(mail.subject, 200),
      from = clip(mail.from, 160),
      id = clip(mail.messageId || from + '|' + subject + '|' + mail.date, 200);
    if (!subject) return null;
    const known = (table: string) => !!db.prepare(`SELECT 1 FROM ${table} WHERE message_id=?`).get(id);
    const seen = known('finance_signals'),
      bought = known('finance_purchases');
    if (seen && bought) return null;
    const text = mailText(mail),
      head = { von: from, betreff: subject },
      meta = { id, from, subject };
    // Die letzten 15 Aufrufe des Tages bleiben für Umsätze und Abo-Hinweise.
    if (!bought && ORDER_WORDS.test(subject + ' ' + text.slice(0, 600)) && (usage.day !== today() || usage.calls < AI_DAILY - 15))
      await readMail(purchaseRequest, { ...head, datum: clip(mail.date, 40), text: text.slice(0, 2000) }, meta, applyPurchase).catch(
        () => null,
      );
    if (seen || !MAIL_WORDS.test(subject + ' ' + text.slice(0, 1200))) return null;
    return readMail(signalRequest, { ...head, datum: clip(mail.date, 60), text }, meta, applySignal);
  }
  function applyPurchase(answer: PurchaseAnswer | null, { id, subject }: MailMeta) {
    if (!answer) return;
    const what = answer.is_purchase ? cleanLabel(answer.what) : '',
      provider = clip(answer.provider, 60);
    // Auch „kein Kauf“ wird gemerkt, damit dieselbe Mail nicht noch einmal gelesen wird.
    insert('finance_purchases', {
      id: uid(),
      at: now(),
      provider,
      merchant: provider && merchantOf({ party: provider }).key,
      amount: what ? euroToCent(answer.amount_euro) : 0,
      date: isDay(answer.date) ? answer.date : null,
      what,
      subject,
      message_id: id,
    });
  }
  function applySignal(answer: SignalAnswer | null, { id, from, subject }: MailMeta) {
    const provider = clip(answer?.provider, 60);
    if (!answer || answer.kind === 'nichts' || !provider) return null;
    const { kind } = answer,
      merchant = merchantOf({ party: provider }).key,
      items = all<StoredItem>('SELECT * FROM finance_items');
    const similar = (item: StoredItem) => merchant.length >= 4 && (item.merchant.includes(merchant) || merchant.includes(item.merchant));
    const item = items.find(row => row.merchant === merchant) || items.find(similar);
    const effective = isDay(answer.effective_date) ? answer.effective_date : null,
      amount = euroToCent(answer.amount_euro);
    const summary = clip(answer.summary, 300),
      month = monthOf(today());
    insert('finance_signals', {
      id: uid(),
      at: now(),
      kind,
      provider,
      merchant: item?.merchant || merchant,
      amount,
      interval: isInterval(answer.interval) ? answer.interval : null,
      effective,
      summary,
      sender: from,
      subject,
      message_id: id,
      item_key: item?.key || null,
      status: 'open',
    });
    if (kind === 'gekuendigt' && !item) {
      const text = summary + ' Auf dem Konto finde ich dazu keinen Posten. Lief das über ein anderes Konto?';
      ask('mail:' + merchant, 'kuendigung', month, provider + ': Kündigung per E-Mail bestätigt', text);
    } else if (kind === 'gekuendigt' && item && item.status !== 'ended') {
      // Kündigung zu einem späteren Termin: bis dahin weiter in der Vorschau, danach beendet der Abgleich den Posten.
      const later = effective && effective > today();
      if (later) updateItem(item.id, { ended_at: effective, note: `Gekündigt zum ${german(effective)} (laut E-Mail)` });
      else updateItem(item.id, { status: 'ended', ended_at: effective || today(), note: 'Laut E-Mail gekündigt' });
      closeQuestions(item.key, 'laut E-Mail gekündigt');
    } else if (kind === 'neu' && !item) {
      const text = ' Soll ich es schon in die Vorschau nehmen, bevor die erste Abbuchung da ist?';
      ask(
        'mail:' + merchant,
        'neu',
        month,
        provider + ': neues Abo laut E-Mail',
        summary + (amount ? ` Betrag: ${euro(amount)}.` : '') + text,
      );
    } else if (kind === 'neu' && item?.status === 'candidate') {
      updateItem(item.id, { status: 'active', note: 'neu' });
      closeQuestions(item.key, 'laut E-Mail ein Abo');
    } else if (kind === 'preis' && item)
      ask(item.key, 'preis', month, (item.user_name || item.name) + ': Preisänderung angekündigt', summary);
    return { kind, provider };
  }

  // ---- Haiku ordnet unbekannte Händler ein (ein Aufruf für bis zu 40 Händler) ----
  const isUnknown = (t: EnrichedTx) => t.kind === 'aus' && t.category === 'sonstiges';
  async function aiSort() {
    const known = new Set(all('SELECT key FROM finance_merchants').map(row => row.key));
    const unknown = Map.groupBy(
      load().filter(t => isUnknown(t) && !known.has(t.key)),
      t => t.key,
    );
    if (!unknown.size) return { sorted: 0, unknown: 0 };
    const haendler = [...unknown.values()].slice(0, 40).map(([t]) => ({
      key: t.key,
      haendler: t.name,
      beispiel: clip(t.text, 120),
      betrag_euro: -t.amount / 100,
      zahlweg: t.via || 'Konto/Karte',
    }));
    const answer = await ai<SortAnswer>({ ...sortRequest, payload: { haendler } });
    if (!answer) return { sorted: 0, unknown: unknown.size, unavailable: true };
    let sorted = 0;
    for (const { key, name, category, subscription } of answer.merchants || []) {
      if (!unknown.has(key) || !CATEGORIES[category] || isIncome(category)) continue;
      insert(
        'finance_merchants',
        { key, name: clip(name, 40) || null, category, sub: subscription ? 1 : 0, source: 'ki', updated: now() },
        `ON CONFLICT(key) DO UPDATE SET name=excluded.name,category=excluded.category,sub=excluded.sub,source=excluded.source,updated=excluded.updated
         WHERE finance_merchants.source!='mark'`,
      );
      if (category !== 'sonstiges') sorted++;
    }
    return { sorted, unknown: unknown.size };
  }

  // ---- Ansicht ----
  function view(asked: string | null): Finance {
    const day = today(),
      current = monthOf(day),
      txs = load(),
      { txIds } = sync(txs);
    matchPurchases(txs, labels());
    const have = labels(),
      months = [...new Set([...txs.map(t => monthOf(t.date)), current])];
    const month = asked && months.includes(asked) ? asked : current,
      isCurrent = month === current,
      lastMonth = addMonths(month, -1);
    const items = all<StoredItem>('SELECT * FROM finance_items ORDER BY direction DESC, amount DESC').map(item => ({
      ...item,
      tx_ids: txIds.get(item.key) || [],
    }));
    const itemOfTx = new Map(items.flatMap(item => item.tx_ids.map(id => [id, item.id] as const)));
    const before = monthSummary(txs, lastMonth),
      ups = upcoming(items, day, addDays(day, 45));
    const rest = isCurrent ? ups.filter(u => u.date <= monthEnd(month)) : [];
    const plans = all<StoredPlan>('SELECT * FROM finance_plans ORDER BY status DESC, due, created');
    // Ausblick reicht bis zur spätesten geplanten Anschaffung (mindestens 6, höchstens 12 Monate).
    const horizon = Math.min(
      12,
      Math.max(6, ...plans.filter(plan => plan.status === 'open').map(plan => monthDiff(current, plan.due) + 1)),
    );
    const fixed = items.filter(item => item.status === 'active' && item.direction === 'out'),
      open = invoices();
    return {
      today: day,
      month,
      months,
      isCurrent,
      hasBank: txs.length > 0,
      firstDate: txs[0]?.date || null,
      lastDate: txs.at(-1)?.date || null,
      accounts: new Set(txs.map(t => t.account)).size,
      summary: {
        ...monthSummary(txs, month),
        previous: { month: lastMonth, income: before.income, spent: before.spent, hasData: before.count > 0 },
        restOut: sumUp(rest, 'out'),
        restIn: sumUp(rest, 'in'),
        fixedPerMonth: fixed.reduce((sum, item) => sum + perMonth(item), 0),
        fixedCount: fixed.length,
      },
      series: {
        current: cumulative(txs, month, isCurrent ? day : null),
        previous: before.count ? cumulative(txs, lastMonth) : [],
        days: lastDay(month),
      },
      transactions: txs
        .filter(t => t.date.startsWith(month))
        .reverse()
        .map(({ id, date, amount, name, key, via, kind, category, text, business }) => ({
          id,
          date,
          amount,
          name,
          key,
          via,
          kind,
          category,
          label: CATEGORIES[category] || '',
          text: clip(text, 160),
          short: have.get(id)?.label || '',
          business,
          item: itemOfTx.get(id) || null,
        })),
      items: items.map(item => ({
        id: item.id,
        key: item.key,
        name: item.user_name || item.name,
        category: item.category,
        label: CATEGORIES[item.category] || '',
        direction: item.direction,
        amount: item.amount,
        previous: item.previous,
        interval: item.interval,
        intervalLabel: rhythm(item.interval).label,
        perMonth: perMonth(item),
        count: item.count,
        first: item.first_seen,
        last: item.last_seen,
        next: item.status === 'active' ? dueOf(item) : null,
        status: item.status,
        basis: item.basis,
        note: item.note,
        ended: item.ended_at,
        manual: !!item.manual,
        business: !!item.business,
        confirmed: item.user_state === 'confirmed',
      })),
      upcoming: ups,
      questions: all<Question>(
        "SELECT id,item_key,kind,title,text,created FROM finance_questions WHERE status='open' ORDER BY created DESC",
      ).map(question => ({ ...question, item: items.find(item => item.key === question.item_key)?.id || null })),
      plans: plans.map(plan => ({ ...plan, ...planRate(plan), covered: planCovered(plan, current) })),
      outlook: outlook({ items, plans, txs, today: day, months: horizon }),
      openInvoices: { count: open.length, amount: open.reduce((sum, invoice) => sum + invoice.remaining, 0) },
      categories: spendingCategories,
      unknown: new Set(txs.filter(isUnknown).map(t => t.key)).size,
      labelsOpen: pendingLabels(txs, have).length,
      signals: all<Finance['signals'][number]>('SELECT at,kind,provider,summary,subject FROM finance_signals ORDER BY at DESC LIMIT 8'),
    };
  }

  // ---- Änderungen ----
  /** Posten von Hand (z. B. ein Abo über ein anderes Konto) oder aus einer E-Mail, bevor die erste Abbuchung da ist. */
  const addItem = (
    item: Pick<
      StoredItem,
      'id' | 'key' | 'merchant' | 'name' | 'category' | 'direction' | 'amount' | 'interval' | 'next_due' | 'basis' | 'note' | 'manual'
    >,
  ) =>
    insert('finance_items', {
      ...item,
      count: 0,
      first_seen: today(),
      last_seen: today(),
      status: 'active',
      user_state: 'confirmed',
      ...created(),
    });

  function changeItem(item: StoredItem, body: Row) {
    const { id, manual } = item,
      day = today();
    const set = (fields: Partial<StoredItem>, answer: string) => {
      updateItem(id, fields);
      closeQuestions(item.key, answer);
    };
    switch (body.action) {
      case 'cancel': {
        const at = isDay(body.date) ? body.date : day,
          fields = { user_state: 'cancelled', ended_at: at };
        return set(
          at > day ? { ...fields, note: 'Gekündigt zum ' + german(at) } : { ...fields, status: 'ended', note: 'Gekündigt' },
          'gekündigt',
        );
      }
      case 'onetime':
        return set({ status: 'onetime', user_state: 'onetime', note: 'Einmalzahlung' }, 'einmalig');
      case 'notsub':
        return set({ status: 'onetime', user_state: 'notsub', note: 'Kein Abo' }, 'kein Abo');
      case 'confirm':
      case 'reactivate': {
        const fields: Partial<StoredItem> = { status: 'active', user_state: 'confirmed', ended_at: null, note: '' };
        const interval = isInterval(body.interval) ? body.interval : null;
        if (body.action === 'reactivate') fields.snooze_until = comingFrom(item.next_due, interval ?? item.interval, day);
        if (interval) Object.assign(fields, { interval, user_interval: interval, next_due: nextDate(item.last_seen, interval) });
        return set(fields, 'läuft weiter');
      }
      case 'wait':
        return set({ status: 'active', snooze_until: comingFrom(item.next_due, item.interval, addDays(day, 1)), note: '' }, 'kommt noch');
      case 'edit': {
        const fields: Partial<StoredItem> = {};
        if (body.name !== undefined) fields.user_name = itemName(body.name);
        if (fields.user_name && manual) fields.name = fields.user_name;
        if (body.interval !== undefined) {
          fields.interval = fields.user_interval = validInterval(body.interval);
          if (!manual) fields.next_due = nextDate(item.last_seen, fields.interval);
        }
        if (body.amount !== undefined && manual) fields.amount = money(body.amount);
        if (body.next !== undefined && manual) fields.next_due = validDay(body.next, 'Bitte ein Datum eintragen.');
        if (Object.keys(fields).length) updateItem(id, fields);
        return;
      }
      case 'delete':
        if (!manual) fail('Nur von Hand angelegte Posten lassen sich löschen. Erkannte Posten bitte als „kein Abo“ markieren.', 409);
        db.prepare('DELETE FROM finance_items WHERE id=?').run(id);
        return;
      default:
        fail('Unbekannte Aktion.');
    }
  }
  function answerQuestion(question: Row, { action }: Row) {
    const signal =
      action === 'add' &&
      question.item_key.startsWith('mail:') &&
      (db.prepare("SELECT * FROM finance_signals WHERE merchant=? AND kind='neu' ORDER BY at DESC").get(question.item_key.slice(5)) as
        Row | undefined);
    if (signal && signal.amount) {
      const { merchant, provider, amount, effective } = signal,
        interval = isInterval(signal.interval) ? signal.interval : 'monthly';
      const next_due = effective && effective >= today() ? effective : nextDate(today(), interval);
      addItem({
        id: uid(),
        key: 'out:' + merchant,
        merchant,
        name: provider,
        category: 'abos',
        direction: 'out',
        amount,
        interval,
        next_due,
        basis: 'mail',
        note: 'neu',
        manual: 0,
      });
    }
    update('finance_questions', question.id, { status: 'done', answer: clip(action || 'erledigt', 40) });
  }
  function changePlan(plan: StoredPlan, body: Row) {
    const set = (fields: Partial<StoredPlan>) => update('finance_plans', plan.id, fields);
    const given = (field: string) => body[field] !== undefined;
    if (body.action === 'delete') db.prepare('DELETE FROM finance_plans WHERE id=?').run(plan.id);
    else if (body.action === 'done') set({ status: 'done' });
    else if (body.action === 'reopen') set({ status: 'open' });
    else if (body.action === 'edit') {
      const amount = given('amount') ? money(body.amount) : plan.amount,
        zero = ['', 0, '0'].includes(body.saved);
      // Beim Ändern beginnt die Rechnung neu im laufenden Monat, das schon Zurückgelegte bleibt als Startguthaben.
      set({
        name: planName(given('name') ? body.name : plan.name),
        amount,
        due: given('due') ? validMonth(body.due) : plan.due,
        saved: Math.min(amount, !given('saved') ? plan.saved : zero ? 0 : money(body.saved)),
        start: monthOf(today()),
        note: given('note') ? clip(body.note, 200) : plan.note,
      });
    } else if (body.action === 'save') {
      const saved = Number(body.saved);
      if (!Number.isInteger(saved) || saved < 0 || saved > 100000000) fail('Bitte einen gültigen Betrag eintragen.');
      set({ saved: Math.min(plan.amount, saved), start: monthOf(today()) });
    } else fail('Unbekannte Aktion.');
  }

  async function route(request: Request) {
    const { pathname, searchParams, origin } = new URL(request.url),
      root = '/api/local/finance';
    if (!pathname.startsWith(root)) return null;
    if (pathname === root && request.method === 'GET') return json(view(searchParams.get('month')));
    if (request.method !== 'POST' || request.headers.get('Origin') !== origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const body: Row = await request.json().catch(() => ({})),
      path = pathname.slice(root.length);
    const [, table, rowId] = path.match(/^\/(items|questions|plans)\/([0-9a-f]{24})$/) ?? [],
      id = uid();
    if (table) {
      const row = byId<any>('finance_' + table, rowId);
      if (!row) fail({ items: 'Posten', questions: 'Frage', plans: 'Plan' }[table] + ' nicht gefunden.', 404);
      ({ items: changeItem, questions: answerQuestion, plans: changePlan })[table]!(row, body);
      return json({ ok: true });
    }
    switch (path) {
      case '/ai-sort':
        return json(await aiSort());
      case '/labels':
        return json(await aiLabels());
      case '/merchant': {
        const key = clip(body.key, 60),
          { category } = body;
        if (!key || !CATEGORIES[category] || isIncome(category)) fail('Bitte eine Kategorie wählen.');
        insert(
          'finance_merchants',
          { key, category, source: 'mark', updated: now() },
          "ON CONFLICT(key) DO UPDATE SET category=excluded.category,source='mark',updated=excluded.updated",
        );
        return json({ ok: true });
      }
      case '/items': {
        const name = itemName(body.name),
          interval = validInterval(body.interval);
        const next_due = validDay(body.next, 'Bitte das Datum der nächsten Zahlung eintragen.'),
          direction = body.direction === 'in' ? 'in' : 'out';
        const category =
          CATEGORIES[body.category] && (direction === 'out' || isIncome(body.category))
            ? body.category
            : direction === 'in'
              ? 'eingang'
              : 'sonstiges';
        addItem({
          id,
          key: 'hand:' + id,
          merchant: squash(name).slice(0, 40),
          name,
          category,
          direction,
          amount: money(body.amount),
          interval,
          next_due,
          basis: 'hand',
          note: '',
          manual: 1,
        });
        return json({ ok: true, id });
      }
      case '/plans': {
        const name = planName(body.name),
          due = validMonth(body.due),
          amount = money(body.amount),
          saved = body.saved ? Math.min(amount, money(body.saved)) : 0;
        const start = monthOf(today());
        if (due < start) fail('Der Zielmonat liegt in der Vergangenheit.');
        insert('finance_plans', { id, name, amount, due, start, saved, note: clip(body.note, 200), status: 'open', ...created() });
        return json({ ok: true, id });
      }
    }
    fail('Unbekannte Funktion.', 404);
  }
  batch?.on(purchaseRequest.feature, applyPurchase);
  batch?.on(signalRequest.feature, applySignal);
  return { route, sync, transactions: load, mailSignal };
}
