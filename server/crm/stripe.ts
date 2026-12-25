// Stripe wird hier nur gelesen. Dieses Modul kann keine Zahlungen auslösen.
import fs from 'node:fs';
import path from 'node:path';
import { audit, fail, json, now, today, uuid, validDate } from '../app/common.ts';
import type { Environment } from '../app/environments.ts';
import { esc } from '../store/html.ts';
import { renderPdf } from '../store/pdf.ts';
import { secretVault, settingsStore } from '../store/secrets.ts';
import { atomicJson, readJson, sha, type Row, type Store } from '../store/storage.ts';
import { answer, eur, issuedInvoices, postRequest, transaction, type Worker } from './shared.ts';

const API_VERSION = '2026-09-30.endive';
const LOCAL = 'http://127.0.0.1';
export type Fetch = typeof fetch;
const clean = (value: unknown) => String(value || '').replace(/[\u0000-\u001f]/g, ' ').trim();

export function validateTestKey(key: unknown) {
  if (typeof key === 'string' && key.startsWith('rkcs_test_'))
    fail('Bitte die vorläufige Stripe-Sandbox zuerst deinem Konto zuordnen und danach einen eingeschränkten Sandbox-Schlüssel verwenden.');
  if (typeof key !== 'string' || !/^(rk|sk)_test_[A-Za-z0-9]{16,}$/.test(key))
    fail('Nur ein Stripe-Sandbox-Schlüssel ist erlaubt. Live-Schlüssel werden nicht verwendet.');
  return key;
}
export function validateStripeKey(key: unknown, testing = true) {
  if (testing) return validateTestKey(key);
  if (typeof key !== 'string' || !/^rk_live_[A-Za-z0-9]{16,}$/.test(key))
    fail('Für die Buchhaltung ist ausschließlich ein eingeschränkter Stripe-Live-Schlüssel (rk_live_) erlaubt.');
  return key;
}

export interface StripeAccess { key: string; account: string; name?: string; expires?: string; connected?: string }
export interface StripeCredentials { get(): Promise<StripeAccess | null>; set(value: StripeAccess): Promise<void> }
export function keychainCredentials(dataRoot: string, testing = true): StripeCredentials {
  const mode = testing ? 'sandbox' : 'live';
  const file = path.join(dataRoot, 'stripe-' + mode + '.json');
  const vault = secretVault(dataRoot, 'stripe-' + mode);
  return {
    async get() {
      if (!fs.existsSync(file)) return null;
      const meta = readJson(file);
      try { return { ...meta, key: validateStripeKey((await vault.get(mode))?.trim(), testing) }; }
      catch { fail('Der gespeicherte Stripe-Schlüssel ist nicht erreichbar. Bitte erneut verbinden.', 503); }
    },
    async set({ key, ...meta }) {
      await vault.set(mode, validateStripeKey(key, testing));
      atomicJson(file, meta);
    },
  };
}

interface StripeCall {
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  idempotencyKey?: string;
  unreachable: string;
  wrongMode: string;
  /** Meldung je HTTP-Status, unter 0 die für alle übrigen. */
  errors: Record<number, string>;
}
/** Ein Aufruf bei Stripe ohne Wiederholung. Daten aus dem falschen Modus (Sandbox oder live) werden abgelehnt. */
export async function stripeRequest(client: { key: string; fetchImpl: Fetch; testing: boolean }, endpoint: string, call: StripeCall): Promise<any> {
  const url = new URL(endpoint, 'https://api.stripe.com'), form = new URLSearchParams(), post = call.method === 'POST';
  for (const [name, value] of Object.entries(call.params ?? {})) form.set(name, String(value));
  if (!post) url.search = form.toString();
  let response: Response;
  try {
    response = await client.fetchImpl(url, {
      method: call.method ?? 'GET',
      headers: {
        Authorization: 'Bearer ' + client.key,
        'Stripe-Version': API_VERSION,
        ...(post && { 'Content-Type': 'application/x-www-form-urlencoded' }),
        ...(call.idempotencyKey && { 'Idempotency-Key': call.idempotencyKey }),
      },
      body: post ? form.toString() : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
  } catch { fail(call.unreachable, 502); }
  const { status } = response;
  if (!response.ok) fail(call.errors[status] ?? call.errors[0], status === 429 && call.errors[429] ? 429 : 502);
  const value: any = await response.json();
  if (value.livemode !== undefined && value.livemode !== !client.testing) fail(call.wrongMode, 403);
  return value;
}
/** Liest höchstens 20 Seiten zu 100 Einträgen. */
export async function allPages(
  load: (page: Record<string, unknown>) => Promise<any>, errors: { format: string; incomplete: string; tooMany: string },
): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const values = await load({ limit: 100, ...(cursor && { starting_after: cursor }) });
    if (!Array.isArray(values.data) || typeof values.has_more !== 'boolean') fail(errors.format);
    rows.push(...values.data);
    if (!values.has_more) return rows;
    const next = values.data.at(-1)?.id;
    if (!next || next === cursor) fail(errors.incomplete);
    cursor = next;
  }
  fail(errors.tooMany);
}

export class StripeClient {
  key: string;
  fetchImpl: Fetch;
  testing: boolean;
  constructor(key: unknown, fetchImpl: Fetch = fetch, testing = true) {
    this.key = validateStripeKey(key, testing);
    this.fetchImpl = fetchImpl;
    this.testing = testing;
  }
  async get(endpoint: string, params: Record<string, unknown> = {}) {
    if (!['/v1/account', '/v1/balance', '/v1/balance_transactions'].includes(endpoint)) fail('Dieser Stripe-Aufruf ist nicht freigegeben.');
    return stripeRequest(this, endpoint, {
      params,
      unreachable: 'Stripe ist nicht erreichbar. Bitte die Verbindung prüfen.',
      wrongMode: this.testing ? 'Live-Daten wurden abgelehnt.' : 'Sandbox-Daten wurden abgelehnt.',
      errors: {
        401: 'Der Stripe-Schlüssel ist ungültig oder abgelaufen.',
        403: 'Dem Stripe-Schlüssel fehlen Leserechte für Konto, Guthaben oder Guthabentransaktionen.',
        429: 'Stripe begrenzt gerade die Anfragen. Bitte später erneut versuchen.',
        0: 'Stripe konnte die Transaktionsdaten nicht liefern.',
      },
    });
  }
  async verify(): Promise<string> {
    const balance = await this.get('/v1/balance');
    if (balance.livemode !== !this.testing)
      fail(this.testing ? 'Live-Daten: Stripe hat den Sandbox-Modus nicht bestätigt.' : 'Stripe hat den Live-Modus nicht bestätigt.', 403);
    const account = await this.get('/v1/account');
    if (!/^acct_[A-Za-z0-9]+$/.test(account.id || '')) fail('Das Stripe-Konto konnte nicht geprüft werden.');
    return account.id;
  }
  /** Auszahlungen aufs Bankkonto rund um den Tag, an dem das Geld ankam. */
  async payouts(day: string): Promise<{ id: string; amount: number }[]> {
    const arrived = Math.floor(Date.parse(day + 'T00:00:00Z') / 1000);
    const { data } = await this.get('/v1/balance_transactions', {
      type: 'payout', limit: 100, 'created[gte]': arrived - 14 * 86400, 'created[lt]': arrived + 2 * 86400,
    });
    if (!Array.isArray(data)) fail('Stripe hat ein unerwartetes Datenformat geliefert.');
    return (data as Row[])
      .map(({ source, amount, currency }) => ({ id: String(source?.id || source || ''), amount: -amount, currency }))
      .filter(payout => /^po_[A-Za-z0-9]+$/.test(payout.id) && payout.currency === 'eur');
  }
  /** Alles, was in einer Auszahlung steckt. Das schlüsselt Stripe nur bei automatischen Auszahlungen auf. */
  async payoutContents(payout: string) {
    const load = (page: Record<string, unknown>) =>
      this.get('/v1/balance_transactions', { payout, 'expand[]': 'data.source', ...page });
    const rows = await allPages(load, {
      format: 'Stripe hat ein unerwartetes Datenformat geliefert.',
      incomplete: 'Die Auszahlung konnte nicht vollständig gelesen werden.',
      tooMany: 'Mehr als 2.000 Vorgänge in einer Auszahlung.',
    });
    return rows.filter(row => row.type !== 'payout');
  }
  /** Mit einem Tag Abstand auf beiden Seiten, weil Stripe in UTC filtert. */
  list(from: string, to: string) {
    const seconds = (day: string) => Math.floor(Date.parse(day + 'T00:00:00Z') / 1000);
    const format = 'Stripe hat ein unerwartetes Datenformat geliefert.';
    const load = async (page: Record<string, unknown>) => {
      const range = { 'created[gte]': seconds(from) - 86400, 'created[lt]': seconds(to) + 172800 };
      const values = await this.get('/v1/balance_transactions', { 'expand[]': 'data.source', ...range, ...page });
      return values.object === 'list' ? values : fail(format);
    };
    return allPages(load, {
      format,
      incomplete: 'Die Stripe-Seiten konnten nicht vollständig gelesen werden.',
      tooMany: 'Mehr als 2.000 Stripe-Transaktionen. Bitte einen kleineren Zeitraum wählen.',
    });
  }
}

type Kind = 'receipt' | 'refund' | 'fee' | 'payout' | 'unsupported';
export type Transaction = ReturnType<typeof normalizeTransaction>;
const kindLabels: Partial<Record<Kind, string>> = { receipt: 'Zahlung', refund: 'Rückzahlung', fee: 'Gebühr', payout: 'Auszahlung' };
const kindErrors: Partial<Record<Kind, string>> = {
  payout: 'Auszahlung / Umbuchung: wird nicht nochmals als Einnahme oder Ausgabe gebucht.',
  unsupported: 'Dieser Vorgang wird noch nicht automatisch gebucht.',
};
const fingerprintOf = ({ id, sourceId, date, kind, currency, amount, fee, net }: Row) =>
  sha(JSON.stringify({ id, sourceId, date, kind, currency, amount, fee, net }));

function kindOf(tx: Row, source: Row | null, testing: boolean): Kind {
  const confirmed = (object: string) => source?.object === object && source.livemode === !testing && source.status === 'succeeded';
  if (['charge', 'payment'].includes(tx.type) && tx.amount > 0 && confirmed('charge') && source!.paid === true) return 'receipt';
  if (['refund', 'payment_refund'].includes(tx.type) && tx.amount < 0 && confirmed('refund')) return 'refund';
  if (tx.type === 'stripe_fee' && tx.amount !== 0) return 'fee';
  return ['payout', 'payout_cancel', 'payout_failure'].includes(tx.type) ? 'payout' : 'unsupported';
}
export function normalizeTransaction(tx: Row, testing = true) {
  if (tx?.object !== 'balance_transaction' || !/^txn_[A-Za-z0-9]+$/.test(tx.id || '')) fail('Ungültige Stripe-Transaktion.');
  if (!Number.isSafeInteger(tx.created) || tx.created < 0) fail('Ungültiges Stripe-Datum.');
  if (typeof tx.currency !== 'string' || !/^[a-z]{3}$/.test(tx.currency)) fail('Ungültige Stripe-Währung.');
  const source: Row | null = tx.source && typeof tx.source === 'object' ? tx.source : null;
  if ([tx.livemode, source?.livemode].some(live => live !== undefined && live !== !testing))
    fail(testing ? 'Live-Transaktionen wurden abgelehnt.' : 'Sandbox-Transaktionen wurden abgelehnt.', 403);
  const id: string = tx.id, currency: string = tx.currency, date = today(new Date(tx.created * 1000));
  const { amount, fee, net } = tx as { amount: number; fee: number; net: number };
  if (![amount, fee, net].every(Number.isSafeInteger) || amount - fee !== net || Math.max(Math.abs(amount), Math.abs(fee)) > 999999900)
    fail('Ungültige Stripe-Beträge.');
  const kind = kindOf(tx, source, testing), label = kindLabels[kind];
  let error = kindErrors[kind] ?? null;
  if (currency !== 'eur') error = 'Nur EUR wird unterstützt. Keine automatische Währungsumrechnung.';
  if (!validDate(date) || date > today()) error = 'Zahlungsdatum liegt außerhalb des unterstützten Zeitraums.';
  const fallback = label ? 'Stripe-' + (testing ? 'Test' + label.toLowerCase() : label) : tx.type;
  const { klarbuch_invoice_id, invoice_id, invoice_number } = source?.metadata || {};
  const refundOf = source?.object !== 'refund' ? null : typeof source.charge === 'string' ? source.charge : source.charge?.id;
  return {
    id,
    sourceId: (source?.id || (typeof tx.source === 'string' && tx.source) || null) as string | null,
    refundOf: refundOf as string | null | undefined,
    date,
    kind,
    currency,
    amount,
    fee,
    net,
    description: clean(tx.description || source?.description || fallback).slice(0, 150),
    invoiceHint: clean(klarbuch_invoice_id || invoice_id || invoice_number).slice(0, 100),
    error,
    importable: !error,
    fingerprint: fingerprintOf({ id, sourceId: source?.id || tx.source, date, kind, currency, amount, fee, net }),
  };
}

/** Ergebnis zu einem Eingang von Stripe auf dem Bankkonto: geklärt, Rückfrage nötig oder gerade nicht prüfbar (null). */
export type PayoutResult = { payoutId: string; reason: string; booked: number } | { question: string } | null;
type PreviewRow = Transaction & { alreadyImported: boolean; invoiceId: string | null };
interface Options {
  environment: Environment;
  store: Store;
  worker: Worker;
  credentials?: StripeCredentials;
  fetchImpl?: Fetch;
  beforeImport?: () => Promise<unknown>;
  afterImport?: () => Promise<unknown>;
}
export function createStripeSandbox({
  environment: { testing }, store, worker, credentials = keychainCredentials(store.dataRoot, testing), fetchImpl = fetch,
  beforeImport = async () => {}, afterImport = async () => {},
}: Options) {
  const settings = settingsStore(store), modePrefix = testing ? 'stripe-sandbox/' : 'stripe-live/';
  const importPrefix = (account: string) => modePrefix + 'import/' + account + '/';
  const normalize = (tx: Row) => normalizeTransaction(tx, testing);
  const accountName = testing ? 'Stripe-Sandbox' : 'Stripe-Live';
  let preview: { token: string; account: string; rows: PreviewRow[]; revision: string; created: number } | null = null;

  /** Stand der Daten ohne die Zeitstempel und Meldungen, die sich beim Abgleich von selbst ändern. */
  const passing = /^(delivery\/payment\/|delivery\/stripe\/event\/|delivery\/stripe\/sync$|online\/status$)/;
  const revision = () => {
    const data = store.read();
    return sha(JSON.stringify({ ...data, settings: data.settings.filter(row => !passing.test(row.key)) }));
  };
  const checkRevision = (expected: string) => {
    if (revision() !== expected) fail('Seit der Vorschau wurden Daten geändert. Bitte erneut laden.', 409);
  };
  async function connection() {
    const access = await credentials.get();
    if (!access) fail('Bitte zuerst das Stripe-Konto verbinden.');
    const client = new StripeClient(access.key, fetchImpl, testing), account = await client.verify();
    if (account !== access.account) fail('Der Schlüssel gehört zu einem anderen Stripe-Konto. Bitte neu verbinden.', 409);
    return { client, account, name: access.name || accountName };
  }

  async function prepare({ from, to }: { from?: unknown; to?: unknown }) {
    const year = 366 * 86400000;
    if (!validDate(from) || !validDate(to) || from > to || to > today() || Date.parse(to) - Date.parse(from) > year)
      fail('Bitte einen Zeitraum bis heute mit höchstens 366 Tagen wählen.');
    const { account, client, name } = await connection();
    const found = (await client.list(from, to)).map(normalize).filter(row => row.date >= from && row.date <= to);
    found.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    if (new Set(found.map(row => row.id)).size !== found.length) fail('Stripe hat doppelte Transaktionskennungen geliefert.');
    const prefix = importPrefix(account);
    const journals = settings.list(prefix).filter(row => row.key.startsWith(prefix));
    const online = settings.list('online/object/payment/').filter(payment => payment.account === account);
    const invoices = (await issuedInvoices(worker, store, LOCAL, 'Rechnungen konnten nicht gelesen werden.')).map(row => ({
      id: row.id as string,
      number: row.number as string,
      customer: JSON.parse(row.data).customer,
      remaining: row.remaining,
      directPaid: row.direct_paid,
      status: row.status,
    }));
    const rows = found.map((row): PreviewRow => {
      const old = journals.find(journal => journal.key === prefix + row.id);
      const known = online.some(payment =>
        (payment.transactionId && payment.transactionId === row.id)
        || (payment.refundId ? payment.refundId === row.sourceId : payment.chargeId === row.sourceId));
      const imported = old
        ? old.fingerprint === row.fingerprint
          ? 'Bereits übernommen.'
          : 'Bereits übernommen, aber Stripe-Daten wurden verändert. Bitte manuell prüfen.'
        : known && 'Bereits über die zentrale Online-Abrechnung übernommen.';
      const original = row.refundOf && journals.find(journal => journal.sourceId === row.refundOf && journal.kind === 'receipt');
      const matches = invoices.filter(i => [i.id, i.number].includes(row.invoiceHint) || (original && i.id === original.invoiceId));
      return {
        ...row,
        ...(imported && { importable: false, error: imported }),
        alreadyImported: !!imported,
        invoiceId: matches.length === 1 ? matches[0].id : null,
      };
    });
    const token = uuid();
    preview = { token, account, rows, revision: revision(), created: Date.now() };
    return { token, account, name, from, to, rows, invoices };
  }

  async function confirm({ token, items }: { token?: unknown; items?: any }) {
    if (!preview || token !== preview.token || Date.now() - preview.created > 30 * 60000)
      fail('Bitte die Stripe-Daten erneut in der Vorschau laden.', 409);
    const current = preview;
    checkRevision(current.revision);
    if (!Array.isArray(items) || !items.length || items.length > 50 || new Set(items.map(item => item.id)).size !== items.length)
      fail('Bitte 1 bis 50 unterschiedliche Transaktionen auswählen.');
    const { account } = await connection();
    if (account !== current.account) fail('Die Stripe-Verbindung wurde verändert.', 409);
    // Erst Zahlungen, dann Rückzahlungen, dann Gebühren.
    const order: Kind[] = ['receipt', 'refund', 'fee'];
    const selection = items.map(({ id, invoiceId }) => {
      const row = current.rows.find(candidate => candidate.id === id);
      if (!row?.importable || row.alreadyImported) fail('Diese Transaktion kann nicht übernommen werden.', 409);
      if (invoiceId != null && typeof invoiceId !== 'string') fail('Ungültige Rechnungszuordnung.');
      if (invoiceId && row.kind === 'fee') fail('Für Gebühren keine Rechnung auswählen.');
      return { ...row, invoiceId: (invoiceId || null) as string | null };
    });
    selection.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.date.localeCompare(b.date));
    await beforeImport();
    checkRevision(current.revision);

    const { sqlite } = store;
    // Die Rechnungs- und Buchungswege öffnen eine eigene Transaktion. Innerhalb der großen wird daraus ein Zwischenstand.
    const DB: typeof store.DB = {
      ...store.DB,
      async batch(statements) {
        sqlite.exec('SAVEPOINT stripe_worker');
        try {
          const results = statements.map(statement => statement.execute());
          sqlite.exec('RELEASE stripe_worker');
          return results;
        } catch (e) {
          sqlite.exec('ROLLBACK TO stripe_worker; RELEASE stripe_worker');
          throw e;
        }
      },
    };
    const book = async (route: string, body: unknown) =>
      answer(await worker.fetch(postRequest(LOCAL, route, body), { DB, BUCKET: store.BUCKET }), 'Die Stripe-Buchung ist fehlgeschlagen.');
    async function entry(row: Transaction, amount: number, category: string, turnover: 0 | 1, description = row.description): Promise<string> {
      const form = new FormData();
      const values = {
        date: row.date,
        amount: (Math.abs(amount) / 100).toFixed(2),
        type: amount > 0 ? 'income' : 'expense',
        category,
        turnover,
        classification: 'operating',
        description: description.slice(0, 150),
        note: (testing ? 'Stripe-Sandbox ' : 'Stripe ') + account + ' · ' + row.id + ' · ' + (row.sourceId || ''),
      };
      for (const [name, value] of Object.entries(values)) form.set(name, String(value));
      return (await book('/api/entries', form)).id;
    }
    let entries = 0, payments = 0;
    sqlite.exec('BEGIN');
    try {
      for (const row of selection) {
        const key = importPrefix(account) + row.id, entryIds: string[] = [];
        if (settings.get(key)) fail('Diese Stripe-Transaktion wurde inzwischen übernommen.', 409);
        let paymentId: string | null = null;
        if (row.kind === 'fee') entryIds.push(await entry(row, row.amount, 'Zahlungsgebühren', 0));
        else if (row.invoiceId) {
          paymentId = 'stripe-' + sha(account + ':' + row.id).slice(0, 50);
          await book('/api/invoices/' + encodeURIComponent(row.invoiceId) + (row.kind === 'refund' ? '/refund' : '/pay'), {
            date: row.date,
            amount: Math.abs(row.amount),
            idempotencyKey: paymentId,
          });
          entryIds.push('payment:' + paymentId);
          payments++;
        } else entryIds.push(await entry(row, row.amount, row.kind === 'receipt' ? 'Dienstleistungen' : 'Rückzahlungen', 1));
        if (row.fee !== 0) {
          const title = row.fee > 0 ? 'Stripe-Gebühr · ' : 'Stripe-Gebührengutschrift · ';
          entryIds.push(await entry(row, -row.fee, 'Zahlungsgebühren', 0, title + row.description));
        }
        entries += entryIds.length;
        const { fingerprint, sourceId, kind, invoiceId } = row;
        settings.set(key, { transaction: row, account, fingerprint, sourceId, kind, invoiceId, paymentId, entryIds, at: now() });
      }
      sqlite.exec('COMMIT');
      preview = null;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
    let backupWarning: string | null = null;
    try {
      await retryEvidence();
      await afterImport();
    } catch {
      backupWarning =
        'Buchungen wurden gespeichert. Die anschließende Sicherung ist fehlgeschlagen; bitte unter Ablage & Sicherung erneut sichern.';
    }
    return { ok: true, transactions: selection.length, entries, payments, backupWarning };
  }

  /** Bestätigte Transaktion zu einem Import; ältere Importe haben sie nicht gespeichert und fragen Stripe noch einmal. */
  async function confirmedTransaction(journal: Row, date: string, connect: () => ReturnType<typeof connection>) {
    const [, , account, id] = journal.key.split('/');
    let tx: Transaction | undefined = journal.transaction;
    if (!tx) {
      const remote = await connect();
      if (remote.account !== account) throw Error();
      tx = (await remote.client.list(date, date)).map(normalize).find(row => row.id === id);
    }
    if (!tx?.importable || tx.id !== id || tx.currency !== 'eur' || ![tx.amount, tx.fee, tx.net].every(Number.isSafeInteger)
      || tx.amount - tx.fee !== tx.net || tx.fingerprint !== journal.fingerprint || fingerprintOf(tx) !== journal.fingerprint) throw Error();
    return { tx, account: account as string };
  }
  async function evidencePdf(key: string, html: string) {
    const existing = await store.BUCKET.get(key);
    if (existing) return Buffer.from(await new Response(existing.body as BodyInit).arrayBuffer());
    const work = path.join(store.dataRoot, 'fee-pdf');
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    const bytes = await renderPdf(html, work);
    await store.BUCKET.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });
    return bytes;
  }
  /** Hängt Gebührenbuchungen ohne Beleg einen Nachweis aus den bestätigten Stripe-Daten an. */
  async function retryEvidence() {
    let remote: Awaited<ReturnType<typeof connection>> | undefined;
    const readEntry = (id: string) => store.sqlite.prepare('SELECT * FROM entries WHERE id=?').get(id) as Row | undefined;
    for (const journal of settings.list(modePrefix + 'import/')) {
      const entries = ((journal.entryIds || []) as string[]).filter(id => !id.startsWith('payment:')).map(readEntry);
      const fees = entries.filter(entry => entry?.category === 'Zahlungsgebühren' && !entry.file_key) as Row[];
      if (!fees.length) continue;
      const evidenceKey = modePrefix + 'evidence/' + sha(journal.key), old = settings.get(evidenceKey);
      if (old?.retryAt && Date.parse(old.retryAt) > Date.now()) continue;
      try {
        const { tx, account } = await confirmedTransaction(journal, fees[0].date, async () => (remote ??= await connection()));
        const booked = tx.kind === 'fee' ? tx.amount : -tx.fee;
        for (const entry of fees) {
          const type = booked < 0 ? 'expense' : 'income';
          if (entry.amount !== Math.abs(booked) || entry.date !== tx.date || entry.type !== type) throw Error();
          const key = 'receipts/' + sha(journal.key + ':' + entry.id);
          const name = (testing ? 'Stripe-Testgebuehr_' : 'Stripe-Gebuehrennachweis_') + tx.id + '.pdf';
          const bytes = await evidencePdf(key, evidenceHtml(tx, entry, account, testing));
          transaction(store.sqlite, () => {
            const result = store.sqlite
              .prepare('UPDATE entries SET file_key=?,file_name=?,version=version+1 WHERE id=? AND version=? AND file_key IS NULL')
              .run(key, name, entry.id, entry.version);
            if (result.changes !== 1) throw Error();
            const reason = testing
              ? 'Gebührennachweis aus bestätigter Sandbox-Transaktion'
              : 'Ergänzender Gebührennachweis aus bestätigter Live-Transaktion';
            audit(store.DB, 'entry', entry.id, 'attach_stripe_evidence', entry, readEntry(entry.id), reason).execute();
          });
          settings.set(evidenceKey, { state: 'attached', entryId: entry.id, fileKey: key, sha256: sha(bytes), transaction: tx, at: now() });
        }
      } catch {
        settings.set(evidenceKey, {
          state: 'pending',
          error: 'Stripe-Gebührennachweis ausstehend. Sandbox-Verbindung, Transaktionsdaten und PDF-Erstellung prüfen.',
          retryAt: new Date(Date.now() + 300000).toISOString(),
        });
      }
    }
  }

  /** Vorläufige Sandbox, die noch keinem Stripe-Konto zugeordnet ist. */
  function pendingSandbox() {
    const file = path.join(store.dataRoot, 'stripe-sandbox-pending.json');
    if (!testing || !fs.existsSync(file)) return null;
    const { account, expires, claimUrl } = readJson(file);
    const valid = typeof claimUrl === 'string' && /^https:\/\/dashboard\.stripe\.com\/onboard_sandbox\/[A-Za-z0-9_/-]+$/.test(claimUrl);
    return valid ? { account, expires, claimUrl } : null;
  }
  async function route(request: Request) {
    const url = new URL(request.url), prefix = '/api/local/stripe/';
    if (!url.pathname.startsWith(prefix)) return null;
    const action = url.pathname.slice(prefix.length), post = request.method === 'POST';
    if (post && request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (action === 'status' && request.method === 'GET') {
      const access = await credentials.get();
      return json({
        configured: !!access,
        account: access?.account || null,
        name: access?.name || null,
        expires: access?.expires || null,
        pending: access ? null : pendingSandbox(),
        testing,
      });
    }
    if (post && action === 'connect') {
      const { key } = await request.json() as Row;
      const account = await new StripeClient(key, fetchImpl, testing).verify();
      await credentials.set({ key, account, name: accountName, connected: now() });
      preview = null;
      return json({ ok: true, account });
    }
    if (post && action === 'preview') return json(await prepare(await request.json() as Row));
    if (post && action === 'confirm') return json(await confirm(await request.json() as Row));
    fail('Unbekannte Stripe-Funktion.', 404);
  }

  /**
   * Bucht bestätigte Zahlungen von selbst verschickter Anzahlungsrechnungen. Derselbe Weg wie beim Import von Hand;
   * übernommen werden nur Zahlungen, die zur erwarteten Rechnung passen. Alles andere bleibt Handarbeit.
   */
  async function autoImport(expected: { transactionId: string; invoiceId: string; date: string }[]) {
    if (!expected.length) return { transactions: 0, payments: 0 };
    const to = today(), from = expected.map(item => (validDate(item.date) && item.date <= to ? item.date : to)).sort()[0];
    const { token, rows } = await prepare({ from, to }), items = new Map<string, { id: string; invoiceId: string }>();
    for (const { transactionId: id, invoiceId } of expected) {
      const row = rows.find(candidate => candidate.id === id);
      if (row?.importable && row.kind === 'receipt' && row.invoiceId === invoiceId) items.set(id, { id, invoiceId });
    }
    return items.size ? confirm({ token, items: [...items.values()] }) : { transactions: 0, payments: 0 };
  }

  /**
   * Auszahlung von Stripe auf dem Bankkonto: Über Stripe zahlen nur Kunden, das Geld ist also immer Einnahme. Gebucht wird
   * je Kundenzahlung (mit Gebühr), nicht die Auszahlung, sonst zählte alles doppelt. Fehlt eine Zahlung noch, wird sie hier
   * nachgebucht. taken: Auszahlungen, die schon zu einem anderen Eingang gehören.
   */
  async function settlePayout({ date, amount }: { date: string; amount: number }, taken: Set<string>): Promise<PayoutResult> {
    if (!await credentials.get()) return null;
    let found: Awaited<ReturnType<StripeClient['payouts']>>, link: Awaited<ReturnType<typeof connection>>;
    try {
      link = await connection();
      found = await link.client.payouts(date);
    } catch { return null; }
    const payout = found.find(item => item.amount === amount && !taken.has(item.id));
    if (!payout) return { question: 'Bei Stripe finde ich keine Auszahlung über diesen Betrag.' };
    let contents: Transaction[];
    try {
      contents = (await link.client.payoutContents(payout.id)).map(normalize);
    } catch { return { question: 'Stripe konnte nicht aufschlüsseln, welche Zahlungen in dieser Auszahlung stecken.' }; }
    if (!contents.length || contents.reduce((sum, row) => sum + row.net, 0) !== amount)
      return { question: 'Die Zahlungen in dieser Auszahlung ergeben bei Stripe nicht den überwiesenen Betrag.' };

    const days = contents.map(row => row.date).sort();
    const { token, rows, invoices } = await prepare({ from: days[0], to: days.at(-1) });
    const parts = contents.map(({ id }) => rows.find(row => row.id === id));
    const missing = parts.filter(row => !row?.alreadyImported);
    const open = (invoice: (typeof invoices)[number]) => invoice.status !== 'cancelled' && invoice.remaining > 0;
    for (const row of missing) {
      if (!row?.importable || row.kind !== 'receipt')
        return { question: `Darin steckt ein Vorgang, den ich nicht von allein buche: „${row?.description ?? 'unbekannt'}“ (${eur(row?.amount ?? 0)}).` };
      const invoice = invoices.find(({ id }) => id === row.invoiceId);
      // Gehört die Zahlung zu einer Rechnung, muss sie dort hineinpassen. Sonst bliebe die Rechnung offen, und es käme zu viel Einnahme zusammen.
      const fits = invoice ? open(invoice) && row.amount <= invoice.remaining
        : !row.invoiceHint && !invoices.some(candidate => open(candidate) && candidate.remaining === row.amount);
      if (!fits) return { question: `Zur Zahlung „${row.description}“ (${eur(row.amount)}) ist nicht klar, zu welcher Rechnung sie gehört.` };
    }
    if (missing.length > 50) return { question: 'Darin stecken mehr als 50 noch nicht gebuchte Zahlungen.' };
    if (missing.length) await confirm({ token, items: missing.map(row => ({ id: row!.id, invoiceId: row!.invoiceId })) });
    const names = parts.map(row => {
      const journal = settings.get(importPrefix(link.account) + row!.id), invoice = invoices.find(({ id }) => id === journal?.invoiceId);
      return invoice ? invoice.number + (invoice.status === 'cancelled' ? ' (storniert)' : '') : row!.description;
    });
    return {
      payoutId: payout.id,
      reason: 'Stripe-Auszahlung, als Einnahme gebucht. Darin: ' + [...new Set(names)].join(', ') + '.',
      booked: missing.length,
    };
  }
  return { route, retryEvidence, autoImport, settlePayout };
}

function evidenceHtml(tx: Transaction, entry: Row, account: string, testing: boolean) {
  const rows = [
    ['Datum', tx.date],
    [testing ? 'Sandbox-Konto' : 'Stripe-Konto', account],
    ['Stripe-Transaktion', tx.id],
    ['Zahlung / Quelle', tx.sourceId],
    ['Bruttobetrag', eur(tx.amount)],
    ['Gebühr', eur(tx.fee)],
    ['Nettobetrag', eur(tx.net)],
    ['Zugeordnete Buchung', entry.description],
    ['Buchungsbetrag', eur(entry.amount)],
    ['Buchungs-ID', entry.id],
    ['Daten-Prüfsumme', tx.fingerprint],
  ];
  const notice = testing
    ? 'Automatisch aus bestätigten Stripe-Sandbox-Daten erstellt. Kein Originalbeleg und keine Steuerrechnung von Stripe. '
      + 'Ausschließlich für die Testbuchhaltung.'
    : 'Automatisch aus bestätigten Stripe-Live-Transaktionsdaten erstellt. Ergänzender Transaktionsnachweis; kein Originalbeleg und '
      + 'keine Steuerrechnung von Stripe. Die Gebührenrechnung von Stripe bitte zusätzlich aufbewahren.';
  const style = '@page{size:A4;margin:22mm}body{font:12px Arial;color:#18181b;line-height:1.6}h1{font-size:25px}'
    + 'td{padding:8px;border-bottom:1px solid #ddd}table{width:100%;border-collapse:collapse}'
    + '.test{border-left:4px solid #dc2626;padding:12px;background:#fef2f2}';
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>${style}</style></head><body>`
    + `<p>KLARBUCH${testing ? ' · TESTUMGEBUNG' : ''}</p><h1>Stripe-Gebührennachweis</h1><p class="test">${notice}</p>`
    + `<table>${rows.map(([name, value]) => `<tr><td>${esc(name)}</td><td>${esc(value)}</td></tr>`).join('')}</table>`
    + `<p>Erstellt am ${esc(now())}. Die vorhandene Gebührenbuchung wurde um diesen Nachweis ergänzt; `
    + 'es wurde keine neue Ausgabe gebucht.</p></body></html>';
}
