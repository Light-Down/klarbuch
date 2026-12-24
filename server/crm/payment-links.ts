// Zahlungslinks für ausgestellte Rechnungen: anlegen, abgleichen, abschalten und Meldungen der Stripe CLI entgegennehmen.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { errorInfo, fail, json, now } from '../app/common.ts';
import type { Environment } from '../app/environments.ts';
import { secretVault, settingsStore, type Vault } from '../store/secrets.ts';
import type { Row, Store } from '../store/storage.ts';
import { issuedInvoices, type Worker } from './shared.ts';
import { allPages, keychainCredentials, normalizeTransaction, stripeRequest, validateStripeKey, type Fetch, type StripeCredentials } from './stripe.ts';

const exec = promisify(execFile);
const cliDefault =
  process.env.KLARBUCH_STRIPE_CLI || path.join(process.env.HOME || '', '/.cache/klarbuch-tools/stripe-cli/v1.53.0/stripe');
const events = ['completed', 'async_payment_succeeded', 'async_payment_failed'].map(name => 'checkout.session.' + name);
const allowed = {
  GET: /^\/v1\/(account|balance|checkout\/sessions(?:\/cs_(?:test|live)_[A-Za-z0-9]+)?|payment_links\/plink_[A-Za-z0-9]+)$/,
  POST: /^\/v1\/(products|prices|payment_links(?:\/plink_[A-Za-z0-9]+)?|checkout\/sessions\/cs_(?:test|live)_[A-Za-z0-9]+\/expire)$/,
};

export class PaymentLinkClient {
  key: string;
  fetchImpl: Fetch;
  testing: boolean;
  constructor(key: unknown, fetchImpl: Fetch = fetch, testing = true) {
    this.key = validateStripeKey(key, testing);
    if (!this.key.startsWith('rk_')) fail('Bitte einen eingeschränkten Stripe-Schlüssel verwenden.');
    this.fetchImpl = fetchImpl;
    this.testing = testing;
  }
  async request(method: 'GET' | 'POST', endpoint: string, params: Record<string, unknown> = {}, idempotencyKey?: string) {
    const otherMode = endpoint.includes(this.testing ? 'cs_live_' : 'cs_test_');
    if (otherMode || !allowed[method]?.test(endpoint)) fail('Dieser Stripe-Aufruf ist nicht freigegeben.');
    return stripeRequest(this, endpoint, {
      method,
      params,
      idempotencyKey,
      unreachable: 'Stripe ist nicht erreichbar. Der Schritt kann erneut versucht werden.',
      wrongMode: 'Stripe-Daten aus der falschen Umgebung wurden abgelehnt.',
      errors: {
        401: 'Der Stripe-Link-Schlüssel ist ungültig.',
        403: 'Dem Link-Schlüssel fehlen Rechte. Benötigt: Accounts, Balance, Charges and Refunds, Payment Intents und Events lesen; '
          + 'Products, Prices, Payment Links, Checkout Sessions und Stripe CLI schreiben.',
        0: 'Stripe konnte den Link-Schritt nicht ausführen. Bitte erneut versuchen.',
      },
    });
  }
  async verify(account: string) {
    const own = await this.request('GET', '/v1/account'), balance = await this.request('GET', '/v1/balance');
    if (own.id !== account || balance.livemode !== !this.testing)
      fail('Der Link-Schlüssel gehört nicht zum verbundenen Stripe-Konto oder Zahlungsmodus.', 403);
  }
  sessions(link: string) {
    const params = { payment_link: link, 'expand[]': 'data.payment_intent.latest_charge.balance_transaction' };
    return allPages(page => this.request('GET', '/v1/checkout/sessions', { ...params, ...page }), {
      format: 'Ungültige Stripe-Sitzungen.',
      incomplete: 'Stripe-Seiten unvollständig.',
      tooMany: 'Zu viele Zahlungsversuche. Bitte manuell prüfen.',
    });
  }
}

export function verifyWebhook(bytes: Buffer, signature: string | null, secret: string | null, time = Date.now(), testing = true): Row {
  if (!secret || !signature) fail('Stripe-Signatur fehlt.');
  const fields = signature.split(',').map(field => field.split('=')), sent = fields.find(([name]) => name === 't')?.[1] || '';
  if (!/^\d+$/.test(sent) || Math.abs(time / 1000 - Number(sent)) > 300) fail('Stripe-Signatur abgelaufen.');
  const expected = createHmac('sha256', secret).update(sent + '.').update(bytes).digest();
  const matches = ([name, value]: string[]) =>
    name === 'v1' && /^[a-f0-9]{64}$/.test(value || '') && timingSafeEqual(expected, Buffer.from(value, 'hex'));
  if (!fields.some(matches)) fail('Stripe-Signatur ungültig.');
  let event: Row;
  try { event = JSON.parse(String(bytes)); } catch { fail('Ungültiges Stripe-Ereignis.'); }
  if (event.livemode !== !testing || !/^evt_[A-Za-z0-9]+$/.test(event.id || ''))
    fail('Stripe-Ereignis aus dem falschen Zahlungsmodus.', 403);
  return event;
}

interface LinkRecord {
  invoiceId: string;
  number: string;
  account: string;
  amount: number;
  generation: number;
  state: 'creating' | 'active' | 'inactive';
  created: string;
  productId?: string;
  priceId?: string;
  linkId?: string;
  url?: string;
}
type StoredLink = LinkRecord & { key: string };
interface Options {
  store: Store;
  worker: Worker;
  environment: Environment;
  origin: string;
  fetchImpl?: Fetch;
  credentials?: Vault;
  readCredentials?: StripeCredentials;
  cliPath?: string;
  cliEnabled?: boolean;
  beforeCreate?: () => Promise<unknown>;
  onPayments?: (payments: Row[]) => Promise<unknown>;
}
export function createPaymentLinks({
  store, worker, environment: { testing }, origin, fetchImpl = fetch, credentials = secretVault(store.dataRoot, 'stripe-links'),
  readCredentials = keychainCredentials(store.dataRoot, testing), cliPath = cliDefault, cliEnabled = true,
  beforeCreate = async () => {}, onPayments = async () => {},
}: Options) {
  const mode = testing ? 'sandbox' : 'live', importPrefix = 'stripe-' + mode + '/import/';
  const settings = settingsStore(store), prefix = 'delivery/link/', observed = 'delivery/payment/', configKey = 'delivery/stripe/config';
  let signingSecret: string | null = null, listener: ChildProcess | null = null, listenerState = 'nicht verbunden';
  let lastSyncError: string | null = null, lastSync: { at: string } | null = null;

  const records = (): StoredLink[] => settings.list(prefix);
  /** Alle Links einer Rechnung, der neueste zuerst. */
  const linksOf = (id: string) => records().filter(r => r.invoiceId === id).sort((a, b) => b.generation - a.generation);
  const payments = (): Row[] => settings.list(observed);
  function observe(sessionId: string, value: Row) {
    const old = settings.get(observed + sessionId), next = { ...value, sessionId };
    const withoutTime = (v: Row) => JSON.stringify(Object.entries({ ...v, at: undefined }).sort());
    if (!old || withoutTime(old) !== withoutTime(next)) settings.set(observed + sessionId, { ...next, at: now() });
  }
  async function invoice(id: string) {
    const rows = await issuedInvoices(worker, store, origin, 'Rechnungen konnten nicht geladen werden.');
    return rows.find(row => row.id === id) ?? fail('Bitte eine ausgestellte Rechnung wählen.');
  }
  async function importAccount(message: string) {
    return (await readCredentials.get())?.account ?? fail(message);
  }
  async function client() {
    const key = await credentials.get(mode);
    if (!key) fail(`Für Zahlungslinks bitte den separaten ${testing ? 'Sandbox' : 'Live'}-Link-Schlüssel verbinden.`);
    const account = await importAccount(
      `Bitte zuerst ${testing ? 'die Stripe-Sandbox' : 'das Stripe-Live-Konto'} für den Import verbinden.`,
    );
    const cli = new PaymentLinkClient(key, fetchImpl, testing);
    await cli.verify(account);
    const configured = settings.get(configKey);
    if (configured && (configured.account !== account || (configured.testing ?? testing) !== testing))
      fail('Stripe-Konto oder Zahlungsmodus wurde geändert. Bitte die Verbindungen prüfen.', 409);
    return { cli, account };
  }

  /** Alle Zahlungsversuche eines Links ansehen und ihren Stand festhalten. */
  async function inspect(cli: PaymentLinkClient, record: LinkRecord) {
    const sessions = await cli.sessions(record.linkId!), sessionId = new RegExp('^cs_' + (testing ? 'test' : 'live') + '_[A-Za-z0-9]+$');
    const object = (value: unknown): Row | null => (value && typeof value === 'object' ? value : null);
    let pending = false, paid = false, failed = false;
    for (const session of sessions) {
      if (session.livemode !== !testing || !sessionId.test(session.id || '') || session.payment_link !== record.linkId)
        fail('Zahlung aus dem falschen Stripe-Modus oder mit abweichender Link-Zuordnung.', 403);
      if (session.currency !== 'eur' || session.amount_total !== record.amount
        || session.metadata?.klarbuch_invoice_id !== record.invoiceId) {
        observe(session.id, {
          invoiceId: record.invoiceId,
          state: 'review',
          message: 'Betrag, Währung oder Rechnungszuordnung abweichend.',
        });
        continue;
      }
      const intent = object(session.payment_intent), charge = object(intent?.latest_charge), balance = object(charge?.balance_transaction);
      const complete = session.status === 'complete', unpaid = complete && session.payment_status === 'unpaid';
      const success = complete && session.payment_status === 'paid' && intent?.status === 'succeeded' && intent.livemode === !testing
        && charge?.livemode === !testing && charge.paid === true && charge.status === 'succeeded' && charge.currency === 'eur'
        && charge.amount === record.amount && charge.metadata?.klarbuch_invoice_id === record.invoiceId;
      paid ||= success;
      pending ||= unpaid && intent?.status !== 'canceled' && !intent?.last_payment_error;
      if (session.status === 'open' || session.status === 'expired') continue;
      failed ||= unpaid && !pending;

      const inv = await invoice(record.invoiceId), imports = importPrefix + record.account + '/';
      const settled = success && (inv.status === 'cancelled' || record.amount > inv.remaining)
        && !settings.list(imports).some(journal => journal.sourceId === charge!.id);
      const wrongBalance = success && !!balance && !matchesBalance(balance, charge!, record.amount);
      const booked = balance && settings.get(imports + balance.id);
      observe(session.id, {
        invoiceId: record.invoiceId,
        testing,
        account: record.account,
        paidAt: Number.isSafeInteger(charge?.created) ? new Date(charge!.created * 1000).toISOString() : null,
        transactionId: balance?.id || null,
        chargeId: charge?.id || null,
        amount: record.amount,
        fee: balance?.fee ?? null,
        net: balance?.net ?? null,
        state: settled || wrongBalance ? 'review'
          : success ? (booked ? 'imported' : balance ? 'ready' : 'pending_balance')
          : pending ? 'pending' : 'failed',
        message: settled ? 'Rechnung bereits ausgeglichen oder storniert. Zahlung manuell prüfen.'
          : wrongBalance ? 'Stripe-Abrechnung oder Währung abweichend. Bitte manuell prüfen.' : null,
      });
    }
    return { sessions, pending, paid, failed };
  }
  function matchesBalance(balance: Row, charge: Row, amount: number) {
    try { return normalizeTransaction({ ...balance, source: charge }, testing).importable && balance.amount === amount; }
    catch { return false; }
  }

  async function deactivate(cli: PaymentLinkClient, record: StoredLink, sessions: Row[]) {
    await cli.request('POST', '/v1/payment_links/' + record.linkId, { active: false }, 'kb-off-' + record.linkId);
    for (const { id, status } of sessions)
      if (status === 'open') await cli.request('POST', '/v1/checkout/sessions/' + id + '/expire', {}, 'kb-expire-' + id);
    settings.set(record.key, { ...record, state: 'inactive', disabledAt: now() });
  }
  async function create(id: string) {
    await beforeCreate();
    const inv = await invoice(id);
    if (inv.status === 'cancelled' || inv.remaining <= 0) fail('Die Rechnung hat keinen offenen Zahlbetrag.');
    const { cli, account } = await client(), latest = linksOf(id).at(0);
    if (latest && latest.account !== account)
      fail('Der vorhandene Zahlungslink gehört zu einem anderen Stripe-Konto. Bitte die Verbindung prüfen.', 409);
    if (latest?.linkId) {
      const check = await inspect(cli, latest);
      if (check.pending) fail('Eine verzögerte Zahlung läuft bereits. Bitte ihre Bestätigung abwarten.', 409);
      if (check.paid) fail('Eine Stripe-Zahlung liegt vor. Bitte erst im Stripe-Import prüfen.', 409);
      const remote = await cli.request('GET', '/v1/payment_links/' + latest.linkId);
      if (remote.active && !check.failed && latest.amount === inv.remaining && latest.state === 'active') return latest;
      if (latest.state === 'active') await deactivate(cli, latest, check.sessions);
    }
    // Ein unterbrochener Versuch wird mit denselben Kennungen fortgesetzt, damit Stripe nichts doppelt anlegt.
    const resumed = latest?.state === 'creating' && !latest.linkId ? latest : null;
    const generation = resumed?.generation ?? 1 + (latest?.generation ?? 0);
    const key = prefix + id + '/' + generation, attempt = 'kb-' + id + '-' + generation;
    const title = (testing ? 'Testrechnung ' : 'Rechnung ') + inv.number;
    const record: LinkRecord = resumed
      ?? { invoiceId: id, number: inv.number, account, amount: inv.remaining, generation, state: 'creating', created: now() };
    if (record.amount !== inv.remaining)
      fail('Ein vorheriger Link-Schritt wurde unterbrochen und der Restbetrag danach geändert. Bitte die Zahlung manuell prüfen.', 409);
    settings.set(key, record);
    if (!record.productId) {
      const params = { name: title, 'metadata[klarbuch_invoice_id]': id };
      record.productId = (await cli.request('POST', '/v1/products', params, attempt + '-product')).id;
      settings.set(key, record);
    }
    if (!record.priceId) {
      const params = { product: record.productId, currency: 'eur', unit_amount: record.amount };
      record.priceId = (await cli.request('POST', '/v1/prices', params, attempt + '-price')).id;
      settings.set(key, record);
    }
    const link = await cli.request('POST', '/v1/payment_links', {
      'line_items[0][price]': record.priceId,
      'line_items[0][quantity]': 1,
      'metadata[klarbuch_invoice_id]': id,
      'metadata[klarbuch_invoice_number]': inv.number,
      'payment_intent_data[metadata][klarbuch_invoice_id]': id,
      'payment_intent_data[metadata][klarbuch_invoice_number]': inv.number,
      'payment_intent_data[description]': title,
      'invoice_creation[enabled]': false,
      allow_promotion_codes: false,
      'restrictions[completed_sessions][limit]': 1,
      'after_completion[type]': 'hosted_confirmation',
      'after_completion[hosted_confirmation][custom_message]': testing
        ? 'Danke. Dies ist eine Klarbuch-Testzahlung.'
        : 'Vielen Dank! Deine Zahlung wurde abgeschlossen.',
    }, attempt + '-link');
    const address = testing ? /^https:\/\/buy\.stripe\.com\/test_[A-Za-z0-9]+$/ : /^https:\/\/buy\.stripe\.com\/(?!test_)[A-Za-z0-9]+$/;
    if (link.livemode !== !testing || !/^plink_[A-Za-z0-9]+$/.test(link.id || '') || !address.test(link.url || ''))
      fail('Ungültiger Stripe-Zahlungslink oder falscher Zahlungsmodus.', 502);
    const result: LinkRecord = { ...record, linkId: link.id, url: link.url, state: 'active' };
    settings.set(key, result);
    settings.audit('payment_link', id, 'create', result);
    return result;
  }

  async function sync({ activeOnly = false } = {}) {
    if (!settings.get(configKey)) return;
    const candidates = records().filter(r => r.linkId && (!activeOnly || r.state === 'active'));
    if (!activeOnly || candidates.length) {
      const { cli, account } = await client();
      for (const record of candidates) {
        if (record.account !== account) fail('Zahlungslink gehört zu einem anderen Stripe-Konto. Bitte manuell prüfen.', 409);
        const check = await inspect(cli, record), inv = await invoice(record.invoiceId);
        if (record.state === 'active' && (inv.remaining !== record.amount || inv.status === 'cancelled' || check.paid))
          await deactivate(cli, record, check.sessions);
      }
      lastSyncError = null;
      saveLastSync();
    }
    await onPayments(payments());
  }
  // Zeitpunkt des letzten Abgleichs: im Speicher aktuell, in der Datenbank höchstens einmal am Tag (sonst zählt jeder
  // Viertelstunden-Abgleich als Datenänderung und stößt Ablageprüfung und Sicherung an).
  function saveLastSync() {
    lastSync = { at: now() };
    const stored = settings.get('delivery/stripe/sync');
    if (!stored || Date.parse(lastSync.at) - Date.parse(stored.at) > 864e5) settings.set('delivery/stripe/sync', lastSync);
  }
  async function syncSafe(options?: { activeOnly?: boolean }) {
    try { await sync(options); } catch (e) { lastSyncError = errorInfo(e).message ?? null; }
  }

  /** Startet die Stripe CLI, die Zahlungsmeldungen an diesen Rechner weiterreicht. */
  async function start() {
    if (!cliEnabled || listener || !settings.get(configKey)) return;
    try {
      const { cli } = await client();
      if (!fs.existsSync(cliPath)) {
        listenerState = 'Stripe CLI fehlt';
        return;
      }
      const env = { ...process.env, STRIPE_API_KEY: cli.key };
      const args = (...first: string[]) =>
        ['listen', ...(testing ? [] : ['--live']), ...first, '--events', events.join(','), '--events-from', '@self'];
      const { stdout } = await exec(cliPath, args('--print-secret'), { env, timeout: 20000, maxBuffer: 8192 });
      signingSecret = stdout.match(/whsec_[A-Za-z0-9]+/)?.[0] ?? null;
      if (!signingSecret) throw Error();
      const forward = ['--forward-to', origin + '/api/local/stripe/webhook'];
      const child = spawn(cliPath, [...args(), ...forward], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      listener = child;
      listenerState = 'verbindet';
      const ready = (text: Buffer) => { if (/ready/i.test(String(text))) listenerState = 'verbunden'; };
      child.stdout.on('data', ready);
      child.stderr.on('data', ready);
      const ended = (state: string) => () => {
        if (listener !== child) return;
        listenerState = state;
        listener = signingSecret = null;
      };
      child.on('error', ended('Verbindung fehlgeschlagen'));
      child.on('exit', ended('getrennt'));
    } catch {
      listenerState = 'Webhook-Verbindung fehlgeschlagen; Stripe-Zugang prüfen';
      signingSecret = null;
    }
  }
  function stop() {
    listener?.kill('SIGTERM');
    listener = signingSecret = null;
  }

  async function connect(request: Request) {
    const { key } = await request.json() as Row;
    const account = await importAccount(
      `Bitte zuerst ${testing ? 'die Stripe-Import-Sandbox' : 'das Stripe-Live-Konto für den Import'} verbinden.`,
    );
    await new PaymentLinkClient(key, fetchImpl, testing).verify(account);
    await credentials.set(mode, key);
    settings.set(configKey, { account, testing, connected: now() });
    stop();
    await start();
    return { ok: true, account, listener: listenerState };
  }
  async function webhook(request: Request) {
    const bytes = Buffer.from(await request.arrayBuffer());
    const event = verifyWebhook(bytes, request.headers.get('Stripe-Signature'), signingSecret, Date.now(), testing);
    if (event.account) fail('Fremdes Stripe-Konto abgelehnt.', 403);
    if (!events.includes(event.type)) return { ok: true };
    const key = 'delivery/stripe/event/' + event.id, session = event.data?.object;
    if (settings.get(key)) return { ok: true, duplicate: true };
    if (session?.livemode !== !testing || !records().some(r => r.linkId === session.payment_link)) return { ok: true, ignored: true };
    await sync();
    settings.set(key, { type: event.type, at: now() });
    return { ok: true };
  }
  async function route(request: Request) {
    const url = new URL(request.url), action = url.pathname.match(/^\/api\/local\/stripe\/(links\/status|links\/connect|sync|webhook)$/)?.[1];
    const linkFor = url.pathname.match(/^\/api\/local\/invoices\/([^/]+)\/payment-link$/)?.[1], post = request.method === 'POST';
    if (!action && !linkFor) return null;
    if (post && action !== 'webhook' && request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const configured = !!settings.get(configKey), get = request.method === 'GET';
    if (linkFor && post) return json(await create(decodeURIComponent(linkFor)));
    if (linkFor && get) {
      // Nur lesen: der zuletzt angelegte, noch gültige Link. Fragt Stripe nicht und legt nichts an.
      const active = linksOf(decodeURIComponent(linkFor)).find(r => r.state === 'active' && r.url);
      return json({ configured, link: active ? { url: active.url, amount: active.amount, created: active.created } : null });
    }
    if (action === 'links/status' && get)
      return json({
        configured,
        listener: listenerState,
        syncError: lastSyncError,
        lastSync: lastSync || settings.get('delivery/stripe/sync'),
        payments: payments(),
        testing,
      });
    if (action === 'links/connect' && post) return json(await connect(request));
    if (action === 'webhook' && post) return json(await webhook(request));
    if (action === 'sync' && post) {
      await sync();
      return json({ payments: payments(), testing });
    }
    fail('Unbekannte Link-Funktion.', 404);
  }
  return { route, create, syncSafe, start, stop, payments };
}
