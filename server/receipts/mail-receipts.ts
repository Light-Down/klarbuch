// Belege per E-Mail: Klarbuch holt Rechnungen aus einem Gmail-Label (IMAP, App-Passwort) ab. Auf Wunsch
// sieht es zusätzlich den ganzen Posteingang durch: erst ein billiger Filter ohne KI (Betreff, Absender,
// Anhangnamen), dann wie beim Label der Haiku-Vorfilter für Mails ohne Beleg-Anhang.
// Jede Rechnung geht durch das normale KI-Einlesen. Passt sie eindeutig zu einer Buchung ohne Beleg
// (meist aus dem Bankabgleich), hängt Klarbuch die Datei dort an. Sonst bleibt sie als Entwurf unter
// Belege → Einlesen liegen. E-Mails werden nur gelesen, nie verändert oder gelöscht (BODY.PEEK).
// Das App-Passwort liegt nur im Zugangsspeicher und wird nie an den Browser zurückgegeben.
import { errorInfo, fail, json, now } from '../app/common.ts';
import { runtimeState, splitSettings } from '../app/runtime.ts';
import { secretVault, settingsStore, type Vault } from '../store/secrets.ts';
import type { Row, Store } from '../store/storage.ts';
import { imapClient, type ImapClient, type ImapOptions } from './imap.ts';
import { parseMail, receiptFiles, type ParsedMail, type ReceiptFile } from './mime.ts';
import type { InboxResult, MailState, Origin, SkippedMail } from './types.ts';

export { imapClient, parseMail, receiptFiles };

const MAX_PER_RUN = 25, MAX_INBOX_PER_RUN = 150, INBOX_SINCE = '2026-12-01', MINUTE = 60 * 1000;
/** Von allein alle 6 Stunden, beim Öffnen der App frühestens 5 Minuten nach dem letzten Abruf. */
const EVERY = 360 * MINUTE, OPEN_GAP = 5 * MINUTE;

// ---------- Billiger Vorfilter für den Posteingang (ohne KI) ----------
// Starke Begriffe: fast immer ein Beleg. Schwache Begriffe (Bestellung, Zahlung …) nur, wenn die Mail kein
// Newsletter ist (kein List-Unsubscribe) oder einen Anhang hat.
const STRONG = /rechnung|invoice|receipt|quittung|kassenbon|kaufbeleg|\bbeleg|abrechnung|lastschrift|abbuchung|im internet bereit|zahlungsbest[aä]tigung|zahlungseingang|payment (?:confirmation|received|has been received)|faktura|factura/i;
const WEAK = /bestellung|\border\b|zahlung|payment|purchase|kauf\b/i;
const soundsLikeReceipt = (mail: ParsedMail, attached: boolean) => {
  const words = mail.subject + ' ' + mail.from;
  return STRONG.test(words) || (WEAK.test(words) && (!mail.listUnsubscribe || attached));
};
/** Nach den Kopfzeilen: Lohnt es sich, die ganze Mail zu laden? */
function worthLoading(head: ParsedMail, ignoreFrom: string[]) {
  const from = head.from.toLowerCase();
  if (ignoreFrom.some(part => part && from.includes(part.toLowerCase()))) return false;
  return /^multipart\/(mixed|related|report)/.test(head.contentType) || soundsLikeReceipt(head, false);
}
/** Nach dem Laden: Betreff/Absender mit Rechnungsbegriff oder ein Anhang, dessen Name nach Beleg klingt. */
function looksLikeReceipt(mail: ParsedMail, files: ReceiptFile[]) {
  const attached = files.filter(file => !file.html);
  return soundsLikeReceipt(mail, attached.length > 0) || attached.some(({ name }) => STRONG.test(name) || WEAK.test(name) || /^(re|rg|inv)[-_ ]?\d/i.test(name));
}

interface Verdict { receipt?: boolean; later?: boolean; reason?: string }
interface Config {
  host: string; folder: string; user: string; enabled: boolean; lastUid: number; uidValidity: number;
  inbox: boolean; inboxUid: number; inboxValidity: number; inboxSince?: string; ignoreFrom: string[];
  lastRun?: string; lastError?: string | null; lastResult?: MailState['lastResult']; inboxResult?: InboxResult;
}
interface Options {
  store: Store;
  receiptAi: { ingest(file: { bytes: Uint8Array; name: string; type: string; origin: Origin }): unknown };
  renderPdf: (html: string, workDir: string) => Promise<Uint8Array>;
  workDir: string;
  vault?: Pick<Vault, 'get' | 'set'>;
  imapFactory?: (options: ImapOptions) => ImapClient;
  /** Fragt Haiku, ob eine Mail ohne Anhang ein Beleg ist. later: Tageslimit erreicht. */
  prefilter?: (mail: ParsedMail) => Promise<Verdict>;
  /** Hinweise auf neue oder gekündigte Abos für den Bereich Finanzen. */
  observe?: (mail: ParsedMail) => unknown;
}

export function createMailReceipts({ store, receiptAi, renderPdf, workDir, vault = secretVault(store.dataRoot, 'mail-receipts'), imapFactory = imapClient, prefilter, observe }: Options) {
  const settings = settingsStore(store);
  // Was sich bei jedem Abruf ändert, ist Laufzeit-Zustand (Datei), damit ein Abruf ohne neue Mails keine Sicherung auslöst.
  const { read, save } = splitSettings({
    settings, key: 'mail-receipts/config', runtime: runtimeState(store.dataRoot, 'mail-receipts'),
    volatile: ['lastRun', 'lastError', 'lastResult', 'inboxResult', 'inboxUid', 'inboxValidity'],
  });
  const config = (): Config => ({ host: 'imap.gmail.com', folder: 'Klarbuch', user: '', enabled: false, lastUid: 0, uidValidity: 0, inbox: false, inboxUid: 0, inboxValidity: 0, ignoreFrom: [], ...read() });
  let running: ReturnType<typeof fetchAll> | null = null, timer: NodeJS.Timeout | null = null;

  /** Mails, die schon bei einem Entwurf stehen: Auch wenn der Stand in der Laufzeit-Datei fehlt, wird nichts doppelt eingelesen. */
  function knownIds() {
    try { return new Set(store.sqlite.prepare("SELECT json_extract(origin,'$.messageId') id FROM receipt_drafts WHERE origin IS NOT NULL").all().map(r => r.id)); }
    catch { return new Set(); }
  }
  /** Läuft im Hintergrund und hält den Beleg-Abruf nie auf. */
  const watch = (mail: ParsedMail) => { if (observe) Promise.resolve().then(() => observe(mail)).catch(() => {}); };
  /** Mails ohne Beleg-Anhang (nur Text) erst kurz von Haiku prüfen lassen: Werbung und Versandinfos nicht einlesen. null: keine Prüfung nötig. */
  const judge = async (mail: ParsedMail, files: ReceiptFile[]) =>
    prefilter && files.length && files.every(file => file.html) ? prefilter(mail).catch((): Verdict => ({ receipt: true })) : null;
  const skippedEntry = (mail: ParsedMail, { reason = '' }: Verdict): SkippedMail => ({ from: mail.from.slice(0, 120), subject: mail.subject.slice(0, 160), reason });
  async function ingest(mail: ParsedMail, files: ReceiptFile[], extra: { via?: string } = {}) {
    const origin = { kind: 'mail', ...extra, from: mail.from.slice(0, 160), subject: mail.subject.slice(0, 200), date: mail.date.slice(0, 60), messageId: mail.messageId.slice(0, 200) };
    let imported = 0;
    for (const file of files) {
      const { type, bytes } = file.html === undefined ? file : { type: 'application/pdf', bytes: await renderPdf(file.html, workDir) };
      if (receiptAi.ingest({ bytes, name: file.name, type, origin })) imported++;
    }
    return imported;
  }

  async function scanLabel(client: ImapClient, c: Config) {
    const { uidValidity } = await client.select(c.folder), skipped: SkippedMail[] = [];
    let mails = 0, imported = 0, lastUid = uidValidity === c.uidValidity ? c.lastUid : 0; // Label neu angelegt: alles darin einmal ansehen
    for (const uid of (await client.search(lastUid + 1)).slice(0, MAX_PER_RUN)) {
      const raw = await client.fetch(uid);
      lastUid = uid;
      if (!raw) continue;
      const mail = parseMail(raw), files = receiptFiles(mail);
      mails++;
      watch(mail);
      const verdict = await judge(mail, files);
      if (verdict && !verdict.later && !verdict.receipt) skipped.push(skippedEntry(mail, verdict));
      else imported += await ingest(mail, files);
      save({ lastUid, uidValidity });
    }
    return { mails, imported, skipped, position: { lastUid, uidValidity } };
  }

  /**
   * Posteingang durchsehen: Kopfzeilen → billiger Filter → ganze Mail → (ohne Beleg-Anhang) Haiku → Einlesen.
   * Ist das Haiku-Tageslimit erreicht, bleibt die Mail liegen und kommt beim nächsten Abruf (nächster Tag) dran.
   */
  async function scanInbox(client: ImapClient, c: Config, reason: string) {
    const r = { checked: 0, cheapSkipped: 0, known: 0, fetched: 0, notReceipt: 0, haiku: 0, aiSkipped: 0, imported: 0, postponed: false, reason };
    const { uidValidity } = await client.select('INBOX'), from = c.inboxValidity === uidValidity ? c.inboxUid : 0;
    const uids = from ? await client.search(from + 1) : await client.searchSince(c.inboxSince || INBOX_SINCE);
    const known = knownIds(), skippedList: SkippedMail[] = [];
    async function look(uid: number) {
      const rawHead = await client.fetchHeader(uid), head = rawHead && parseMail(rawHead);
      r.checked++;
      if (!head) return;
      if (head.messageId && known.has(head.messageId)) { r.known++; return; }
      if (!worthLoading(head, c.ignoreFrom)) { r.cheapSkipped++; return; }
      const raw = await client.fetch(uid), mail = raw && parseMail(raw), files = mail ? receiptFiles(mail) : [];
      r.fetched++;
      if (!mail || !files.length || !looksLikeReceipt(mail, files)) { r.notReceipt++; return; }
      watch(mail);
      const verdict = await judge(mail, files);
      if (verdict?.later) { r.postponed = true; return; }
      if (verdict) r.haiku++;
      if (verdict && !verdict.receipt) { r.aiSkipped++; skippedList.push(skippedEntry(mail, verdict)); return; }
      r.imported += await ingest(mail, files, { via: 'posteingang' });
      known.add(mail.messageId);
    }
    for (const uid of uids.slice(0, MAX_INBOX_PER_RUN)) {
      await look(uid);
      if (r.postponed) break;
      save({ inboxUid: uid, inboxValidity: uidValidity });
    }
    if (!uids.length && !from) save({ inboxValidity: uidValidity });
    return { ...r, ...(skippedList.length && { skippedList: skippedList.slice(0, 10) }) };
  }

  function explain(e: unknown, folder: string) {
    const { message = '' } = errorInfo(e), text = (e as { imap?: string }).imap || message;
    if (/AUTHENTICATIONFAILED|Invalid credentials|LOGIN/i.test(text)) return 'Gmail hat die Anmeldung abgelehnt. Bitte App-Passwort und Adresse prüfen.';
    return /NONEXISTENT|Unknown Mailbox|doesn.t exist/i.test(text) ? 'Das Label „' + folder + '“ gibt es in Gmail noch nicht.' : message;
  }
  async function fetchAll(reason: string) {
    const c = config(), password = await vault.get('app-password');
    if (!c.enabled || !c.user || !password) return { skipped: true };
    const client = imapFactory({ host: c.host });
    try {
      await client.open();
      await client.login(c.user, password.replace(/\s+/g, ''));
      const { mails, imported, skipped, position } = await scanLabel(client, c), inbox = c.inbox ? await scanInbox(client, c, reason) : null;
      const count = { mails, imported, ...(skipped.length && { skipped: skipped.length }) };
      save({
        ...position, lastRun: now(), lastError: null, lastResult: { ...count, reason, ...(skipped.length && { skippedList: skipped.slice(0, 10) }) },
        ...(inbox && { inboxResult: inbox }),
      });
      return { ...count, ...(inbox && { inbox }) };
    } catch (e) {
      const error = explain(e, c.folder);
      save({ lastRun: now(), lastError: error });
      return { error };
    } finally { await client.close().catch(() => {}); }
  }
  const run = (reason = 'automatisch') => running ??= fetchAll(reason).finally(() => { running = null; });

  const olderThan = (time: number) => { const { lastRun } = config(); return !lastRun || Date.now() - Date.parse(lastRun) > time; };
  const due = () => config().enabled && olderThan(EVERY);
  const startIfDue = () => { if (due()) run().catch(() => {}); };
  function start() {
    if (timer) return;
    timer = setInterval(startIfDue, OPEN_GAP);
    timer.unref?.();
    startIfDue();
  }
  /** Beim Öffnen der App: sofort nachsehen, aber nicht mehrfach kurz hintereinander. */
  function refresh() {
    if (!config().enabled || running || !olderThan(OPEN_GAP)) return false;
    run('beim Öffnen').catch(() => {});
    return true;
  }

  async function status(): Promise<MailState> {
    const { user, folder, enabled, lastRun = null, lastError = null, lastResult = null, inbox, ignoreFrom, inboxResult = null } = config();
    const passwordStored = !!(await vault.get('app-password'));
    return { user, folder, enabled, passwordStored, lastRun, lastError, lastResult, inbox, ignoreFrom, inboxResult, running: !!running, everyMinutes: EVERY / MINUTE };
  }
  async function saveSettings(b: Row) {
    const patch: Partial<Config> = {}, c = config(), fromStart = { lastUid: 0, uidValidity: 0 };
    if (b.user !== undefined) {
      const user = String(b.user).trim().toLowerCase();
      if (user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) fail('Bitte eine gültige E-Mail-Adresse eintragen.');
      if (user !== c.user) Object.assign(patch, { user, ...fromStart });
    }
    if (b.folder !== undefined) {
      const folder = String(b.folder).trim();
      if (!/^[\x20-\x7e]{1,80}$/.test(folder)) fail('Bitte einen Label-Namen ohne Umlaute eintragen.');
      if (folder !== c.folder) Object.assign(patch, { folder, ...fromStart });
    }
    if (b.enabled !== undefined) patch.enabled = b.enabled === true;
    if (b.inbox !== undefined) patch.inbox = b.inbox === true;
    if (b.ignoreFrom !== undefined) {
      if (!Array.isArray(b.ignoreFrom)) fail('Bitte eine Liste von Absendern angeben.');
      patch.ignoreFrom = b.ignoreFrom.map((from: unknown) => String(from).trim().toLowerCase()).filter((from: string) => /^[\x21-\x7e]{3,80}$/.test(from)).slice(0, 30);
    }
    if (b.password !== undefined) {
      const password = String(b.password).replace(/\s+/g, '');
      if (!/^[a-z]{16}$/i.test(password)) fail('Ein Google-App-Passwort hat 16 Buchstaben.');
      await vault.set('app-password', password);
      patch.lastError = null;
    }
    save(patch);
    const { user, folder, enabled, inbox, ignoreFrom } = config();
    settings.audit('settings', 'mail-receipts', 'update', { user, folder, enabled, inbox, ignoreFrom, passwordChanged: b.password !== undefined });
    return status();
  }
  async function route(request: Request) {
    const url = new URL(request.url), base = '/api/local/mail-receipts', path = url.pathname.slice(base.length);
    if (!url.pathname.startsWith(base)) return null;
    if (path === '' && request.method === 'GET') return json(await status());
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (path === '/settings') return json(await saveSettings(await request.json() as Row));
    if (path !== '/run') fail('Unbekannte Funktion.', 404);
    void run('von Hand');
    return json({ ok: true });
  }
  return { route, run, due, status, start, refresh };
}
