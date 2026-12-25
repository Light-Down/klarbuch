// Bankkonto über Enable Banking (PSD2): Umsätze abrufen, Zahlungseingänge den offenen Rechnungen
// zuordnen und Ausgaben als Entwürfe vorschlagen. Gebucht wird erst, wenn Mark bestätigt; nur eindeutige
// Rechnungszahlungen, klar Privates und bekannte Geschäftsabos erledigt Klarbuch selbst.
// Der private Schlüssel der Enable-Banking-App liegt nur im lokalen Zugangsspeicher
// (Mac-Schlüsselbund bzw. privates Verzeichnis auf dem Fuji) und geht nie an den Browser.
// Aufteilung: connection (Bank), ledger (Umsätze und Buchen), suggest und rules (Vorschläge ohne KI), classify (KI),
// match und compare (Abgleich mit Belegen und Buchungen), readable (Kurzfassung), schedule (Termine).
import { randomBytes } from 'node:crypto';
import type { Meter } from '../ai/usage.ts';
import { errorInfo, fail, json } from '../app/common.ts';
import { owner } from '../app/owner.ts';
import { runtimeState, splitSettings } from '../app/runtime.ts';
import { esc } from '../store/html.ts';
import { secretVault, settingsStore, type Vault } from '../store/secrets.ts';
import type { PayoutResult } from '../crm/stripe.ts';
import { berlinDate, type Row, type Store } from '../store/storage.ts';
import { anthropicClassifier, dropDateRemark, normalizeAi, type ClassifierFactory } from './classify.ts';
import { findBankForDraft } from './compare.ts';
import { bankRequest, checkPrivateKey, isDay, packKey, parseTransaction, REDIRECT_URL } from './connection.ts';
import { createLedger, isBooked, maskIban, type Worker } from './ledger.ts';
import { mixedShop } from './rules.ts';
import { currentSlot, nextSlot, SCHEDULE } from './schedule.ts';
import { fallbackSuggestion, historySuggestion, isStripePayout, mixedSuggestion, obviousSuggestion, ruleSuggestion } from './suggest.ts';
import {
  addDays,
  DAY,
  euro,
  EXPENSE_CATEGORIES,
  flatText,
  germanDate,
  INCOME_CATEGORIES,
  near,
  parseJson,
  type Entry,
  type Suggestion,
  type TxRow,
} from './shared.ts';

export { obviousSuggestion, planSuggestion } from './suggest.ts';

const PORTS = [8787, 8789, 8794];
const CONSENT_DAYS = 180;
const DAILY_LIMIT = 4,
  HOUR = 3600e3,
  SLOT_GAP = 2 * HOUR,
  OPEN_GAP = HOUR / 4,
  MIRROR_EVERY = HOUR / 2;
const CATEGORIES = { expense: EXPENSE_CATEGORIES, income: INCOME_CATEGORIES };

interface Account {
  uid: string;
  iban: string;
  name: string;
}
interface Session {
  id?: string;
  validUntil?: string;
  aspsp?: { name: string; country: string };
  accounts?: Account[];
}
/** Einstellungen und Laufzeit-Zustand der Verbindung. mirror: zuletzt aus der Buchhaltung übernommener Stand. */
interface Config {
  appId: string;
  session?: Session | null;
  since?: string;
  autoBook?: boolean;
  lastBooked?: Record<string, string>;
  pending?: { state: string; at: string; aspsp: Session['aspsp']; psuType: string; since: string; validUntil: string } | null;
  lastSlot?: string;
  lastFetch?: string | null;
  lastFetchKind?: string | null;
  fetchDay?: string;
  fetchCount?: number;
  mirror?: { at?: string; lastFetch?: string | null; lastFetchKind?: string | null; session?: Session | null };
}
type FetchKind = 'manuell' | 'beim Öffnen' | 'automatisch';
interface Options {
  store: Store;
  worker: Worker;
  origin: string;
  environment?: { testing: boolean };
  reconcile?: () => Promise<unknown>;
  backup?: (reason: string) => Promise<unknown>;
  vault?: Vault;
  aiVault?: Vault;
  fetchImpl?: typeof fetch;
  /**
   * 'bank' fragt die Bank selbst ab (nur die Buchhaltung). { mirror: Adresse } übernimmt Konten und Umsätze
   * lesend aus der Buchhaltung (Testumgebung 1). 'off' fragt nie ab (Testumgebung 2).
   */
  source?: 'bank' | 'off' | { mirror: string };
  classifierFactory?: ClassifierFactory;
  meter?: Meter;
  today?: () => string;
  now?: () => number;
  learnedRule?: (tx: TxRow) => Suggestion | null;
  beforeSuggest?: (ids: string[]) => Promise<unknown>;
  /** Klärt mit Stripe, welche Kundenzahlungen in einem Eingang stecken, und bucht fehlende. */
  settlePayout?: (tx: TxRow, taken: Set<string>) => Promise<PayoutResult>;
  changed?: () => void;
}

/** Seite, auf der man nach der Freigabe bei der Bank landet. Bei Erfolg geht es von allein zurück zu Klarbuch. */
const returnPage = (title: string, text: string, ok = false) =>
  new Response(
    `<!doctype html><meta charset="utf-8">${
      ok ? '<meta http-equiv="refresh" content="2;url=/neu/bank">' : ''
    }<title>Klarbuch · ${title}</title>
<body style="font:16px system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#263b32"><h1 style="font-size:22px">${title}</h1>
<p>${esc(text)}</p><p><a href="/neu/bank" style="color:#216352">Zurück zu Klarbuch</a></p></body>`,
    {
      status: ok ? 200 : 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    },
  );

/** Was Klarbuch ohne Rückfrage erledigen darf: klar Privates und Geschäftsabos nach fester Regel. Sonst null. */
function clearDecision(s: Suggestion | null) {
  const byRule = s?.source === 'regel';
  if (s?.kind === 'private' && (byRule ? s.auto : s.confidence === 'hoch' && !s.note))
    return { kind: s.kind, reason: s.reason || 'Von der KI als klar privat erkannt' };
  if (s?.kind !== 'expense' || !byRule || !s.auto) return null;
  return { kind: s.kind, description: s.description, category: s.category, share: s.share };
}

export function createBank({
  store,
  worker,
  origin,
  environment = { testing: false },
  reconcile = async () => {},
  backup = async () => {},
  vault = secretVault(store.dataRoot, 'enable-banking'),
  aiVault = secretVault(store.dataRoot, 'receipt-ai'),
  fetchImpl = globalThis.fetch,
  source = 'bank',
  classifierFactory = anthropicClassifier,
  meter = () => {},
  today = berlinDate,
  now = Date.now,
  learnedRule = () => null,
  beforeSuggest = async () => {},
  settlePayout = async () => null,
  changed = () => {},
}: Options) {
  const stamp = () => new Date(now()).toISOString(),
    port = Number(new URL(origin).port);
  const ledger = createLedger({ store, worker, origin, today, stamp }),
    { db, notes, book } = ledger;
  const mirrorUrl = typeof source === 'object' ? source.mirror : null,
    ownBank = source === 'bank';
  // Zeitstempel und Zähler der Abrufe sind Laufzeit-Zustand (Datei): Ein Abruf ohne neue Umsätze ändert die Datenbank nicht.
  const settings = settingsStore(store),
    runtime = runtimeState(store.dataRoot, 'bank');
  const volatile = ['lastSlot', 'lastFetch', 'lastFetchKind', 'fetchDay', 'fetchCount', 'mirror'];
  const state = splitSettings({ settings, key: 'bank/config', runtime, volatile });
  const config = (): Config => ({ appId: owner.bankAppId, ...state.read() }),
    save = (patch: Partial<Config>) => state.save(patch);
  const status: { fetching: boolean; lastError: string | null } = { fetching: false, lastError: null };
  const aiKey = async () => (await aiVault.get('anthropic')) || process.env.ANTHROPIC_API_KEY;
  const fetchesToday = () => {
    const c = config();
    return c.fetchDay === today() ? c.fetchCount || 0 : 0;
  };
  const settle = () => reconcile().catch(() => {});

  async function call(method: string, path: string, body?: object) {
    if (!ownBank) {
      const why = mirrorUrl
        ? 'Diese Testumgebung fragt die Bank nicht selbst ab. Die Umsätze kommen aus der Buchhaltung.'
        : 'In dieser Testumgebung gibt es keinen Bankabruf.';
      fail(why, 409);
    }
    return bankRequest(
      { appId: config().appId, key: await vault.get('private-key'), now: now(), fetchImpl, onExpired: expired },
      method,
      path,
      body,
    );
  }
  function expired(): never {
    save({ session: null });
    fail('Die Freigabe der Bank ist abgelaufen. Bitte neu verbinden.', 401);
  }

  // ---- Vorschläge ----
  const recentEntries = (from: string) =>
    ledger.all('SELECT id,date,description,type,amount,note FROM entries WHERE archived=0 AND date>=?', addDays(from, -10)) as Entry[];
  /** Liegt zum Umsatz eines Kaufhauses schon ein Beleg bereit, steht die Ware gleich im Vorschlag. */
  function mixedHint(tx: TxRow) {
    if (tx.amount >= 0 || !mixedShop(flatText(tx))) return null;
    try {
      const drafts = ledger.all(
        "SELECT draft,extraction FROM receipt_drafts WHERE status='ready' AND json_extract(extraction,'$.rule.mixed')=1",
      );
      const fitting = drafts.find(({ draft }) => findBankForDraft(JSON.parse(draft), [tx]));
      if (fitting) return mixedSuggestion(JSON.parse(fitting.draft), JSON.parse(fitting.extraction).rule);
    } catch (e) {
      const { message } = errorInfo(e);
      if (!message?.includes('no such table')) console.error('Rückfrage zum Kaufhaus:', message || e);
    }
    return null;
  }
  async function suggest(ids: string[]) {
    const waiting = ledger.openRows(ids).filter(tx => !tx.suggestion);
    if (!waiting.length) return;
    const invoices = ledger.openInvoices(),
      entries = recentEntries(
        waiting
          .map(tx => tx.date)
          .concat(today())
          .sort()[0]!,
      );
    // Wie Mark denselben Händler bisher gebucht hat: Daraus wird ein Vorschlag, bevor die KI gefragt wird.
    const past = ledger
      .rows("status IN ('booked','ignored') AND decision IS NOT NULL ORDER BY date DESC LIMIT 1500")
      .map(tx => ({ ...tx, decision: parseJson(tx.decision) }));
    // Jede Buchung belegt nur eine Abbuchung: zwei gleiche Abbuchungen (zwei Domains am selben Tag) dürfen nicht
    // beide auf dieselbe Buchung zeigen. Schon vergebene Buchungen fallen für den nächsten Umsatz weg.
    const taken = new Set(
      ledger
        .all('SELECT suggestion,decision,result FROM bank_transactions')
        .flatMap(tx => [tx.suggestion, tx.decision, tx.result])
        .map(text => parseJson(text)?.entryId),
    );
    const rest = waiting.filter(tx => {
      const free = entries.filter(e => !taken.has(e.id));
      const s = mixedHint(tx) || ruleSuggestion(tx, { invoices, entries: free }) || learnedRule(tx) || historySuggestion(tx, past);
      if (s) ledger.setSuggestion(tx.id, s);
      if (s?.entryId) taken.add(s.entryId);
      return !s;
    });
    const apiKey = rest.length && (await aiKey());
    if (!apiKey) {
      for (const tx of rest) ledger.setSuggestion(tx.id, fallbackSuggestion(tx));
      return;
    }
    const model = settings.get('receipt-ai/config')?.model || 'claude-sonnet-5-5';
    for (let i = 0; i < rest.length; i += 40) {
      const batch = rest.slice(i, i + 40),
        transactions = batch.map(({ id, date, amount, party, text }) => ({ id, date, amount, party, text }));
      try {
        const { items } = await classifierFactory({ apiKey, model, meter })({ transactions, invoices, today: today() });
        for (const tx of batch) {
          const item = items.find(x => x.id === tx.id),
            { note, ...s } = item ? normalizeAi(item, tx, invoices) : fallbackSuggestion(tx);
          // Ein Buchungstag kurz nach heute ist bei Lastschriften normal und keine Rückfrage wert.
          const remark = note && dropDateRemark(note, tx.date, today());
          ledger.setSuggestion(tx.id, { ...s, ...(remark && { note: remark }) });
        }
      } catch (e) {
        const { message, status: code } = errorInfo(e);
        status.lastError = 'KI-Vorschläge: ' + (message || 'fehlgeschlagen');
        console.error('Bank-KI fehlgeschlagen:', code || '', message || e);
        for (const tx of batch)
          ledger.setSuggestion(tx.id, { ...fallbackSuggestion(tx), reason: 'Die KI war nicht erreichbar. Bitte selbst zuordnen.' });
      }
    }
  }

  // ---- Abruf ----
  /** Holt neue Umsätze (von der Bank oder aus der Buchhaltung), macht Vorschläge und bucht Eindeutiges. */
  async function takeOver(
    how: 'fetch' | 'mirror',
    automatic: boolean,
    load: (add: (tx: Row, suggestion?: string | null) => void) => Promise<void>,
  ) {
    if (status.fetching) fail(how === 'fetch' ? 'Der Abruf läuft schon.' : 'Der Abgleich läuft schon.', 409);
    status.fetching = true;
    const fresh: string[] = [];
    try {
      await load((tx, suggestion) => {
        if (ledger.insert(tx, suggestion)) fresh.push(tx.id);
      });
      status.lastError = null;
    } catch (e) {
      status.lastError = errorInfo(e).message ?? null;
      throw e;
    } finally {
      status.fetching = false;
    }
    if (!fresh.length) return { fetched: 0, autoBooked: 0, questions: 0 };
    settings.audit('bank', how, 'import', { count: fresh.length });
    // Erst der Abgleich mit Belegen und Buchungen: Was dazu gehört, braucht weder KI noch Rückfrage.
    try {
      await beforeSuggest(fresh);
    } catch (e) {
      console.error('Abgleich vor den Vorschlägen:', errorInfo(e).message || e);
    }
    await suggest(fresh);
    return { fetched: fresh.length, ...(await afterFetch(fresh, automatic)) };
  }
  async function fetchTransactions(kind: FetchKind = 'automatisch') {
    const c = config(),
      session = c.session;
    if (!session?.id) fail('Noch kein Bankkonto verbunden.');
    if (session.validUntil && Date.parse(session.validUntil) < now()) expired();
    return takeOver('fetch', kind === 'automatisch', async add => {
      save({ fetchDay: today(), fetchCount: fetchesToday() + 1 });
      for (const { uid } of session.accounts || []) {
        const last = c.lastBooked?.[uid],
          since = last ? addDays(last, -5) : c.since || addDays(today(), -30);
        let continuation: string | undefined,
          pages = 0;
        do {
          const query = new URLSearchParams({ date_from: since, ...(continuation && { continuation_key: continuation }) });
          const out = await call('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${query}`);
          for (const raw of out.transactions || []) {
            const tx = parseTransaction(raw, uid);
            if (tx?.status === 'BOOK' && tx.currency === 'EUR') add(tx);
          }
          continuation = out.continuation_key;
        } while (continuation && ++pages < 50);
        const [newest] = ledger.rows('account=? ORDER BY date DESC LIMIT 1', uid);
        if (newest) save({ lastBooked: { ...config().lastBooked, [uid]: newest.date } });
      }
      save({ lastFetch: stamp(), lastFetchKind: kind });
    });
  }

  /** Die Testumgebung hat nur die Stripe-Sandbox und kann echte Auszahlungen nicht prüfen. */
  const checksStripe = () => !mirrorUrl && config().autoBook !== false;
  /**
   * Auszahlungen von Stripe: Was darin steckt, sind Kundenzahlungen und damit Einnahmen. Geht alles auf, ist der Eingang ohne
   * Rückfrage erledigt. Läuft beim Stripe-Abgleich in der Warteschlange (nicht beim Bankabruf, der daneben läuft), weil dabei
   * auch gebucht werden kann.
   */
  async function stripePayouts() {
    if (!checksStripe()) return;
    for (const tx of ledger.rows("status='open' AND amount>0 ORDER BY date").filter(isStripePayout)) {
      const taken = ledger.all("SELECT json_extract(decision,'$.payoutId') id FROM bank_transactions WHERE decision IS NOT NULL");
      let result: PayoutResult;
      try {
        result = await settlePayout(tx, new Set(taken.map(({ id }) => id).filter(Boolean)));
      } catch (e) {
        console.error('Stripe-Auszahlung:', errorInfo(e).message || e);
        continue;
      }
      if (!result) continue;
      const about = `Stripe: ${euro(tx.amount)} vom ${germanDate(tx.date)}`;
      if ('question' in result) {
        const note =
          result.question +
          ' Bitte die fehlenden Zahlungen unter Einstellungen → Stripe übernehmen, dann erledigt sich der Eingang von allein.';
        if ((parseJson(tx.suggestion) as Suggestion | null)?.note === note) continue;
        ledger.setSuggestion(tx.id, { kind: 'skip', reason: 'Stripe-Auszahlung', confidence: 'niedrig', source: 'regel', note });
        notes.close(tx.id);
        notes.add('frage', about, note, tx.id);
        continue;
      }
      const { reason, payoutId, booked } = result,
        done = { kind: 'skip', reason } as const;
      if (
        !ledger.move(tx.id, 'open', 'ignored', {
          decision: { ...done, payoutId, auto: true },
          suggestion: { ...done, confidence: 'hoch', source: 'regel' },
        })
      )
        continue;
      notes.close(tx.id);
      const added = booked ? ` ${booked === 1 ? 'Eine Zahlung habe' : booked + ' Zahlungen habe'} ich dabei nachgebucht.` : '';
      notes.add('gebucht', about + ' ist als Einnahme gebucht', reason + added + ' Nichts zu tun.', tx.id);
    }
  }

  /** Eindeutige Rechnungszahlungen bucht Klarbuch selbst; zu allem anderen hinterlässt Claude eine Notiz. */
  async function afterFetch(ids: string[], automatic: boolean) {
    const rows = ledger.openRows(ids),
      autoBook = config().autoBook !== false;
    let autoBooked = 0,
      questions = 0,
      autoPrivate = 0;
    for (const tx of rows) {
      const s: Suggestion | null = parseJson(tx.suggestion),
        clear = clearDecision(s),
        from = tx.party || 'Zahlung',
        when = germanDate(tx.date);
      const ask = (title: string, text: string) => {
        notes.add('frage', title, text, tx.id);
        questions++;
      };
      if (clear) {
        try {
          await book(tx.id, clear);
          if (clear.kind === 'private') {
            autoPrivate++;
            continue;
          }
          autoBooked++;
          notes.add(
            'gebucht',
            `${tx.party || 'Abbuchung'}: ${euro(tx.amount)} als ${clear.description} gebucht`,
            `Abbuchung vom ${when}, ${clear.share} % geschäftlich. Falls das nicht stimmt: unter Bankkonto wieder öffnen.`,
            tx.id,
          );
          continue;
        } catch {
          /* Bleibt offen, Mark entscheidet. */
        }
      }
      if (autoBook && s?.kind === 'invoice' && s.auto) {
        try {
          const { number } = await book(tx.id, { kind: 'invoice', invoiceId: s.invoiceId });
          autoBooked++;
          notes.add(
            'gebucht',
            `${from}: ${euro(tx.amount)} zu Rechnung ${number || s.number || ''} gebucht`,
            `Eingang vom ${when}. ${s.reason || ''}${s.note ? ' ' + s.note : ''} Falls das nicht stimmt: Rechnungen → Zahlung stornieren.`,
            tx.id,
          );
        } catch (e) {
          ask(
            `${from}: ${euro(tx.amount)} nicht automatisch gebucht`,
            `Ich wollte den Eingang vom ${when} zu Rechnung ${s.number || ''} buchen, das ging aber nicht: ${errorInfo(e).message} Bitte unter Bankkonto selbst zuordnen.`,
          );
        }
        continue;
      }
      if (!s?.note && (tx.amount <= 0 || s?.kind === 'skip')) continue;
      const guess =
        s?.kind === 'invoice'
          ? `Passt vermutlich zu Rechnung ${s.number || ''}, ich bin mir aber nicht ganz sicher.`
          : s?.kind === 'income'
            ? 'Ich finde keine passende offene Rechnung und habe es als Einnahme vorgeschlagen.'
            : '';
      const why = [s?.note, guess, s?.reason && !s.note ? 'Begründung: ' + s.reason : ''].filter(Boolean).join(' ');
      ask(`${tx.party || 'Unbekannt'}: ${euro(tx.amount)} vom ${when}`, why + ' Bitte unter Bankkonto prüfen und bestätigen.');
    }
    if (autoBooked) await settle();
    const payouts = checksStripe() ? rows.filter(isStripePayout).length : 0,
      waiting = rows.length - autoBooked - autoPrivate - payouts,
      plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    notes.add(
      'plan',
      `${automatic ? 'Automatischer Abruf' : 'Abruf'}: ${plural(rows.length, 'neue Umsatz', 'neue Umsätze')}`,
      [
        autoBooked
          ? plural(autoBooked, 'Zahlung habe ich', 'Zahlungen habe ich') + ' automatisch zu Rechnungen gebucht.'
          : 'Keine Zahlung passte eindeutig zu einer offenen Rechnung.',
        autoPrivate &&
          plural(autoPrivate, 'klar private Umsatz habe ich', 'klar private Umsätze habe ich') + ' ohne Rückfrage aussortiert.',
        payouts && 'Geld von Stripe gleiche ich in den nächsten Minuten mit den Kundenzahlungen ab.',
        waiting
          ? `${plural(waiting, 'Umsatz wartet', 'Umsätze warten')} unter Bankkonto auf deine Bestätigung${questions ? `, zu ${questions} habe ich dir eine Frage notiert` : ''}.`
          : 'Es wartet nichts auf dich.',
        `Nächster Abruf: ${nextSlot(now())} Uhr.`,
      ]
        .filter(Boolean)
        .join(' '),
    );
    return { autoBooked, questions };
  }

  /** Für die Testumgebung: Konten und Umsätze, wie die Bank sie geliefert hat (ohne Sitzungskennung, ohne Buchungsstand). */
  function mirrorExport() {
    const { session, lastFetch = null, lastFetchKind = null } = config();
    return {
      format: 'klarbuch-bank-spiegel',
      version: 1,
      at: stamp(),
      lastFetch,
      lastFetchKind,
      session: session
        ? {
            validUntil: session.validUntil || null,
            aspsp: session.aspsp || null,
            accounts: (session.accounts || []).map(({ uid, name, iban }) => ({ uid, name: name || '', iban: maskIban(iban) })),
          }
        : null,
      transactions: ledger.all(
        'SELECT id,account,date,amount,currency,party,iban,text,suggestion,created FROM bank_transactions ORDER BY date,created',
      ),
    };
  }
  /**
   * Testumgebung 1: übernimmt die Umsätze lesend aus der Buchhaltung. Es gibt keine Anfrage an die Bank und nichts
   * geht zurück; was hier gebucht wird, bleibt in der Testumgebung.
   */
  async function mirrorPull() {
    if (!mirrorUrl) fail('Diese Umgebung übernimmt keine Bankdaten.', 409);
    const { fetched, ...summary } = await takeOver('mirror', false, async add => {
      const options = { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) };
      const res = await fetchImpl(mirrorUrl + '/api/local/bank/mirror', options).catch(() =>
        fail('Die Buchhaltung ist gerade nicht erreichbar. Die Bankdaten werden beim nächsten Mal übernommen.', 502),
      );
      const out = (await res.json().catch(() => null)) as ReturnType<typeof mirrorExport> | null;
      if (!res.ok || out?.format !== 'klarbuch-bank-spiegel' || !Array.isArray(out.transactions))
        fail('Die Buchhaltung hat keine Bankdaten geliefert.', 502);
      const clip = (value: unknown, length: number) => String(value || '').slice(0, length);
      for (const t of out.transactions) {
        if (!/^[0-9a-f]{32}$/.test(t?.id || '') || !isDay(t.date) || !Number.isSafeInteger(t.amount) || t.currency !== 'EUR') continue;
        const suggestion = parseJson(t.suggestion);
        add(
          { ...t, account: clip(t.account, 200), party: clip(t.party, 300), iban: clip(t.iban, 40), text: clip(t.text, 2000) },
          suggestion && JSON.stringify(suggestion),
        );
      }
      // Eine früher hier gespeicherte Bank-Freigabe wird nicht mehr gebraucht und nicht mehr benutzt.
      const stored = settings.get('bank/config');
      if (stored?.session || stored?.pending) save({ session: null, pending: null });
      save({
        mirror: {
          at: stamp(),
          lastFetch: out.lastFetch || null,
          lastFetchKind: out.lastFetchKind || null,
          session: (out.session as Session) || null,
        },
      });
    });
    return { fetched, mirrored: true, ...summary };
  }

  // ---- Verbinden ----
  async function finishSession(code: string | null, given: string | null) {
    const { pending } = config();
    if (!pending || given !== pending.state || Date.parse(pending.at) < now() - HOUR)
      fail('Diese Rückkehr von der Bank passt nicht zur letzten Anfrage. Bitte in Klarbuch erneut auf „Mit Bank verbinden“ klicken.', 400);
    if (!/^[A-Za-z0-9._~-]{8,512}$/.test(code || '')) fail('Die Bank hat keinen gültigen Code zurückgegeben.');
    save({ pending: null });
    const out = await call('POST', '/sessions', { code });
    const accounts = ((out.accounts || []) as Row[]).map(a => ({
      uid: a.uid,
      iban: a.account_id?.iban || '',
      name: a.name || '',
      currency: a.currency || 'EUR',
      hash: a.identification_hash || '',
    }));
    if (!accounts.length) fail('Die Bank hat kein Konto freigegeben. Ist das Konto bei Enable Banking verknüpft?', 400);
    const session = {
      id: out.session_id,
      validUntil: out.access?.valid_until || pending.validUntil,
      aspsp: out.aspsp || pending.aspsp,
      accounts,
      at: stamp(),
    };
    save({ session, since: pending.since });
    settings.audit('bank', 'session', 'connect', { aspsp: pending.aspsp, accounts: accounts.length });
    await backup('Bankkonto verbunden');
    await fetchTransactions('manuell').catch(() => {});
    return accounts.length;
  }
  async function connect(body: Row) {
    if (!PORTS.includes(port)) fail('Diese Klarbuch-Adresse kann keine Rückkehr von der Bank empfangen.');
    const aspsp = {
      name: String(body.aspsp?.name || owner.bankName).slice(0, 120),
      country: String(body.aspsp?.country || 'DE')
        .toUpperCase()
        .slice(0, 2),
    };
    const psuType = body.psuType === 'business' ? 'business' : 'personal';
    const since = isDay(body.since) && body.since <= today() ? body.since : addDays(today(), -30);
    const validUntil = new Date(now() + Math.min(CONSENT_DAYS, Number(body.days) || CONSENT_DAYS) * DAY).toISOString();
    const state = 'kb' + port + '.' + randomBytes(18).toString('base64url');
    const { url } = await call('POST', '/auth', {
      access: { valid_until: validUntil },
      aspsp,
      state,
      redirect_url: REDIRECT_URL,
      psu_type: psuType,
      language: 'de',
    });
    save({ pending: { state, at: stamp(), aspsp, psuType, since, validUntil } });
    return { url };
  }
  /** Mark landet nach der Freigabe hier im Browser. */
  async function returnFromBank(params: URLSearchParams) {
    const error = params.get('error');
    if (error) {
      save({ pending: null });
      return returnPage(
        'Nicht verbunden',
        error === 'access_denied'
          ? 'Die Freigabe wurde bei der Bank abgebrochen. Du kannst es in Klarbuch jederzeit erneut versuchen.'
          : 'Die Bank meldet: ' + (params.get('error_description') || error),
      );
    }
    try {
      const n = await finishSession(params.get('code'), params.get('state'));
      return returnPage(
        'Bankkonto verbunden',
        (n === 1 ? 'Ein Konto ist' : n + ' Konten sind') + ' freigegeben. Die Umsätze werden abgerufen.',
        true,
      );
    } catch (e) {
      return returnPage('Nicht verbunden', String(errorInfo(e).message));
    }
  }

  // ---- Schnittstelle ----
  /** Verbindung, wie die Oberfläche sie zeigt. In der Testumgebung ist es die übernommene aus der Buchhaltung. */
  async function overview() {
    const raw = config(),
      m = raw.mirror,
      c: Config = mirrorUrl ? { ...raw, session: null, pending: null, lastFetch: null, lastFetchKind: null, ...m } : raw;
    const connected = mirrorUrl ? !!c.session : !!c.session?.id;
    return {
      c,
      connected,
      shared: {
        connected,
        autoBook: c.autoBook !== false,
        lastFetch: c.lastFetch || null,
        schedule: SCHEDULE,
        categories: CATEGORIES,
        aiReady: !!(await aiKey()),
      },
    };
  }
  async function bankPage() {
    const { c, connected, shared } = await overview(),
      { session } = c;
    const accounts = (session?.accounts || []).map(({ iban, name }) => ({ iban: mirrorUrl ? iban : maskIban(iban), name }));
    const recent = new Date(now() - 3 * DAY).toISOString();
    return {
      ...shared,
      environment: environment.testing ? 'test' : 'main',
      appId: c.appId,
      redirectUrl: REDIRECT_URL,
      bankName: owner.bankName,
      keyStored: !!mirrorUrl || (ownBank && !!(await vault.get('private-key'))),
      mirrored: mirrorUrl ? { at: c.mirror?.at || null } : null,
      bankOff: !ownBank && !mirrorUrl,
      pending: !!c.pending,
      session: session ? { validUntil: session.validUntil, aspsp: session.aspsp, accounts } : null,
      nextFetch: !mirrorUrl && connected ? nextSlot(now()) : null,
      lastFetchKind: c.lastFetchKind || null,
      fetching: status.fetching,
      lastError: status.lastError,
      invoices: ledger.openInvoices().map(({ id, number, customer, remaining }) => ({ id, number, customer, remaining })),
      transactions: ledger
        .rows("status IN ('open','booking') OR updated>=? ORDER BY date DESC, created DESC LIMIT 300", recent)
        .map(ledger.view),
    };
  }
  async function notesPage() {
    const { connected, shared } = await overview();
    const list = ledger
      .all(
        `SELECT n.id,n.created,n.kind,n.title,n.text,n.tx_id txId,n.status,t.status txStatus,t.amount txAmount,t.party txParty,
      t.suggestion txSuggestion FROM ai_notes n LEFT JOIN bank_transactions t ON t.id=n.tx_id ORDER BY n.created DESC LIMIT 200`,
      )
      .map(note => {
        const s: Suggestion | null = parseJson(note.txSuggestion);
        return {
          ...note,
          txSuggestion: s && { kind: s.kind, category: s.category || '', description: s.description || '', share: s.share ?? null },
        };
      });
    return {
      ...shared,
      notes: list,
      open: ledger.count('ai_notes', "status='open'"),
      mirrored: !!mirrorUrl,
      nextFetch: connected ? nextSlot(now()) : null,
      waiting: ledger.count('bank_transactions', "status='open'"),
    };
  }
  async function bankList() {
    const { aspsps = [] } = await call('GET', '/aspsps?country=DE');
    return (aspsps as Row[])
      .map(({ name, country, psu_types: psuTypes = [], maximum_consent_validity: seconds = 0 }) => ({
        name: name as string,
        country,
        psuTypes,
        maxDays: Math.floor(seconds / 86400) || null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }
  function oneTransaction(id: string) {
    const transaction = ledger.view(ledger.row(id) ?? fail('Diesen Umsatz gibt es nicht mehr.', 404));
    const entryId = transaction.result?.entryId || transaction.decision?.entryId || null;
    return { transaction, entryId, entry: ledger.all('SELECT * FROM entries WHERE id=? AND archived=0', entryId)[0] ?? null };
  }
  async function saveSettings({ appId, privateKey, autoBook }: Row) {
    const keyChanged = privateKey !== undefined;
    if (!ownBank && (keyChanged || appId !== undefined))
      fail('Die Bankverbindung wird in der Buchhaltung eingerichtet, nicht in der Testumgebung.', 409);
    if (appId !== undefined) {
      const id = String(appId).trim().toLowerCase();
      if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
        fail('Die Application ID sieht aus wie 1a2b3c4d-5e6f-…, bitte genau übernehmen.');
      save({ appId: id });
    }
    if (keyChanged) await vault.set('private-key', packKey(checkPrivateKey(privateKey)));
    if (autoBook !== undefined) save({ autoBook: autoBook === true });
    settings.audit('settings', 'bank', 'update', { appId: config().appId, keyChanged, autoBook: config().autoBook !== false });
    return { ok: true };
  }
  /** Falls die Weiterleitungsseite nicht erreichbar war: Adresse aus der Adresszeile einfügen. */
  async function pastedReturn({ url }: Row) {
    const params = URL.parse(String(url || '').trim())?.searchParams ?? fail('Bitte die ganze Adresse aus der Adresszeile einfügen.');
    if (params.get('error')) {
      save({ pending: null });
      fail('Die Bank meldet: ' + (params.get('error_description') || params.get('error')));
    }
    return { ok: true, accounts: await finishSession(params.get('code'), params.get('state')) };
  }
  async function suggestAgain() {
    const ids = ledger.rows("status='open'").map(tx => tx.id);
    db.prepare("UPDATE bank_transactions SET suggestion=NULL WHERE status='open'").run();
    await suggest(ids);
    return { ok: true, count: ids.length };
  }
  async function disconnect() {
    if (!ownBank) fail('Die Bankverbindung wird in der Buchhaltung verwaltet, nicht in der Testumgebung.', 409);
    const id = config().session?.id;
    if (id) await call('DELETE', '/sessions/' + encodeURIComponent(id)).catch(() => {});
    save({ session: null, pending: null });
    settings.audit('bank', 'session', 'disconnect', {});
    return { ok: true };
  }
  async function bookSelection({ items }: Row) {
    if (!Array.isArray(items) || !items.length || items.length > 200) fail('Bitte Umsätze auswählen.');
    const done = [],
      errors = [];
    for (const item of items) {
      try {
        done.push(await book(String(item.id), item.decision));
      } catch (e) {
        errors.push(errorInfo(e).message);
      }
    }
    const booked = done.filter(isBooked).length;
    if (booked) await settle();
    if (done.length) changed();
    return { booked, ignored: done.length - booked, errors };
  }
  /** Offene Umsätze nach den festen Regeln nachsortieren (klar privat, bekannte Geschäftsabos). */
  async function sortObvious() {
    const errors = [];
    let privat = 0,
      booked = 0;
    for (const tx of ledger.rows("status='open' ORDER BY date")) {
      const s = mixedHint(tx) || obviousSuggestion(tx),
        decision = clearDecision(s);
      const twin = (e: Entry) => e.type === 'expense' && e.amount === Math.abs(tx.amount) && near(e.date, tx.date, 5, 5);
      if (!s || !decision || (s.kind === 'expense' && recentEntries(tx.date).some(twin))) continue;
      try {
        ledger.setSuggestion(tx.id, s);
        if ((await book(tx.id, decision)).kind === 'private') privat++;
        else booked++;
      } catch (e) {
        errors.push(errorInfo(e).message);
      }
    }
    if (booked) await settle();
    if (privat || booked)
      notes.add(
        'gebucht',
        'Klar private Umsätze aussortiert',
        `${privat} ${privat === 1 ? 'Umsatz' : 'Umsätze'} als privat aussortiert${booked ? `, ${booked} als Geschäftsabo gebucht` : ''}. Unter Bankkonto → erledigt kannst du jeden wieder öffnen.`,
      );
    return { privat, booked, errors };
  }
  /** Entscheidung direkt aus der KI-Liste: privat, geschäftlich (mit Anteil) oder als Einnahme. Die Frage gilt danach als erledigt. */
  async function decideNote(noteId: string, { decision }: Row) {
    const txId = db.prepare('SELECT tx_id FROM ai_notes WHERE id=?').get(noteId)?.tx_id ?? fail('Zu dieser Notiz gehört kein Umsatz.', 404);
    const { kind } = await book(String(txId), decision);
    if (kind === 'income' || kind === 'expense') await settle();
    changed();
    return { ok: true, kind };
  }
  function markNote(id: string, to: string) {
    if (db.prepare('UPDATE ai_notes SET status=?,updated=? WHERE id=?').run(to, stamp(), id).changes !== 1)
      fail('Notiz nicht gefunden.', 404);
    return { ok: true };
  }
  function reopen(id: string) {
    if (!ledger.move(id, 'ignored', 'open', { decision: null })) fail('Nur ignorierte Umsätze lassen sich wieder öffnen.', 409);
    return { ok: true };
  }

  type Handler = (match: string[], params: URLSearchParams, body: Row) => unknown;
  const reads: [RegExp, Handler][] = [
    [/^$/, bankPage],
    [/^\/mirror$/, () => (ownBank ? mirrorExport() : fail('Diese Umgebung gibt keine Bankdaten weiter.', 404))],
    [/^\/notes$/, notesPage],
    [/^\/aspsps$/, bankList],
    [/^\/erledigt$/, (_, params) => ledger.doneList(params)],
    [/^\/umsatz\/([0-9a-f]{32})$/, ([, id]) => oneTransaction(id!)],
  ];
  const writes: [RegExp, Handler][] = [
    [/^\/settings$/, (_m, _p, body) => saveSettings(body)],
    [/^\/connect$/, (_m, _p, body) => connect(body)],
    [/^\/return$/, (_m, _p, body) => pastedReturn(body)],
    [/^\/fetch$/, () => (mirrorUrl ? mirrorPull() : fetchTransactions('manuell'))],
    [/^\/suggest$/, suggestAgain],
    [/^\/disconnect$/, disconnect],
    [/^\/book$/, (_m, _p, body) => bookSelection(body)],
    [/^\/sort-obvious$/, sortObvious],
    [/^\/notes\/([0-9a-f]{24})\/decide$/, ([, id], _p, body) => decideNote(id!, body)],
    [/^\/notes\/([0-9a-f]{24})\/(done|open)$/, ([, id, to]) => markNote(id!, to!)],
    [/^\/([0-9a-f]{32})\/reopen$/, ([, id]) => reopen(id!)],
  ];
  async function route(request: Request): Promise<Response | null> {
    const { pathname, searchParams, origin: ownOrigin } = new URL(request.url),
      { method } = request,
      base = '/api/local/bank';
    if (method === 'GET' && pathname === '/bank/rueckkehr') return returnFromBank(searchParams);
    if (!pathname.startsWith(base)) return null;
    const path = pathname.slice(base.length),
      handler = (method === 'GET' ? reads : writes).find(([pattern]) => pattern.test(path));
    if (method !== 'POST' && !(method === 'GET' && handler)) fail('Methode nicht erlaubt.', 405);
    if (method === 'POST' && request.headers.get('Origin') !== ownOrigin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const [pattern, handle] = handler ?? fail('Unbekannte Funktion.', 404);
    const body = method === 'POST' ? ((await request.json().catch(() => ({}))) as Row) : {};
    return json(await handle(path.match(pattern)!, searchParams, body));
  }

  // ---- Hintergrund ----
  // Höchstens DAILY_LIMIT Abrufe am Tag ohne Knopfdruck (Termine und „beim Öffnen“ zusammen). Ein Termin entfällt,
  // wenn kurz davor schon abgerufen wurde; beim Öffnen wird frühestens OPEN_GAP nach dem letzten Abruf neu gefragt.
  // Ein verpasster Termin wird nachgeholt.
  const since = (at?: string | null) => (at ? now() - Date.parse(at) : Infinity);
  async function tick() {
    const c = config();
    if (mirrorUrl && since(c.mirror?.at) >= MIRROR_EVERY) await mirrorPull().catch(() => {});
    if (!ownBank || !c.session?.id || status.fetching) return;
    const slot = currentSlot(now());
    if (c.lastSlot === slot) return;
    save({ lastSlot: slot });
    if (since(c.lastFetch) >= SLOT_GAP && fetchesToday() < DAILY_LIMIT) await fetchTransactions().catch(() => {});
  }
  /** Beim Öffnen der App: einmal frisch nachsehen. Antwort sagt, was passiert ist; der Abruf selbst läuft im Hintergrund. */
  function refresh() {
    const c = config();
    if (!ownBank && !mirrorUrl) return 'aus';
    if (ownBank && !c.session?.id) return 'nicht verbunden';
    if (status.fetching) return 'läuft';
    if (mirrorUrl) {
      mirrorPull().catch(() => {});
      return 'gespiegelt';
    }
    if (since(c.lastFetch) < OPEN_GAP) return 'frisch';
    if (fetchesToday() >= DAILY_LIMIT) return 'tageslimit';
    fetchTransactions('beim Öffnen').catch(() => {});
    return 'gestartet';
  }
  let timer: NodeJS.Timeout | null = null;
  return {
    route,
    fetchTransactions,
    suggest,
    stripePayouts,
    tick,
    refresh,
    openInvoices: ledger.openInvoices,
    start() {
      if (timer || !(ownBank || mirrorUrl)) return;
      timer = setInterval(tick, HOUR / 12).unref();
      setTimeout(tick, 60e3).unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
