// Verträge und Anfragen von der Website: übernehmen, Anzahlung verschicken, Widerrufe umsetzen, Zahlstatus zurückmelden.
import fs from 'node:fs';
import path from 'node:path';
import { errorInfo, fail, json, now, today } from '../app/common.ts';
import type { Environment } from '../app/environments.ts';
import { addDays } from '../bank/shared.ts';
import { isLiveCopy } from '../store/live-copy.ts';
import { secretVault, settingsStore } from '../store/secrets.ts';
import { atomicJson, readJson, sha, type Row, type Store } from '../store/storage.ts';
import { answer, bookedPayments, eur, postRequest, transaction, type Worker } from './shared.ts';
import type { Fetch } from './stripe.ts';

const WEBSITE = 'https://matchmaker-frankfurt.de/';
const recordPrefix = 'contract-sync/contract/', statusKey = 'contract-sync/status', cursorKey = 'contract-sync/cursor';
interface Config {
  url: string;
  sourceId: string;
  leadsEnabled?: boolean;
  activitiesEnabled?: boolean;
  /** Vertragsnummern eigener Probeläufe ohne Testkennzeichen: Aus ihrem Ablauf entsteht nichts. */
  testReferences?: string[];
  autoWithdraw?: boolean;
  autoSendAdvance?: boolean;
  autoSendSince?: string;
  autoSendMode?: string;
  paymentStatusPush?: boolean;
}
interface Cursor { time: number; id: string }
interface Check { at: string; imported: number; total?: number }
interface Prepared { token: string; linkUrl?: string | null; send(): Promise<{ state: string; number?: string; sentAt?: string; error?: string }> }
interface Options {
  store: Store;
  worker: Worker;
  environment: Environment;
  origin: string;
  backup: (reason: string) => Promise<unknown>;
  fetchImpl?: Fetch;
  configOverride?: Config;
  tokenOverride?: string;
  paymentTokenOverride?: string;
  allowTestFixture?: boolean;
  importLead?: (lead: Row) => void;
  importActivity?: (activity: Row) => void;
  reconcileCrm?: () => unknown;
  autoDeliver?: (invoiceId: string, options: { profileId: string; to: string; mode: string }) => Promise<Prepared>;
  localRoute?: (request: Request) => Promise<Response | null>;
  notifyOwner?: (profileId: string | null, mail: { subject: string; text: string }) => Promise<unknown>;
}

const later = (a: Cursor, b: Cursor) => a.time > b.time || (a.time === b.time && a.id > b.id);
const messageOf = (e: unknown) => errorInfo(e).message ?? '';
/** Führt einen Schritt aus und gibt statt eines Fehlers seine Meldung zurück. */
async function attempt(step: () => Promise<unknown>) {
  try {
    await step();
    return null;
  } catch (e) { return messageOf(e); }
}
const failAll = (title: string, problems: string[]) => { if (problems.length) fail(title + ': ' + problems.join(' | ')); };

function validate(v: Row) {
  const { customer, package: pkg } = v;
  if (!/^[a-f0-9]{32}$/.test(v.id) || !/^MM-\d{8}-[A-F0-9]{8}-V\d+$/.test(v.reference) || !Number.isSafeInteger(v.acceptedAt)
    || v.acceptedAt < 1 || !/^[a-f0-9]{64}$/.test(v.pdfHash) || !customer || !pkg) fail('Ungültige Vertragsdaten.');
  if (v.sandbox === true || v.withdrawn === true) return;
  for (const name of ['name', 'street', 'postal_code', 'city', 'country', 'email']) {
    const value = customer[name];
    if (typeof value !== 'string' || !value.trim() || value.length > 300) fail('Unvollständige Kundendaten.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) || typeof pkg.name !== 'string' || !pkg.name || typeof pkg.services !== 'string'
    || pkg.services.length > 4000 || !Number.isSafeInteger(pkg.price_cents) || pkg.price_cents <= 0 || pkg.price_cents > 99999999
    || typeof pkg.deposit_required !== 'boolean' || !/^\d{4}-\d{2}-\d{2}$/.test(pkg.appointment_date)) fail('Ungültige Vertragsleistung.');
}
/** Bei einer Anzahlung 7 Tage, aber spätestens am Tag vor dem Termin; sonst 14 Tage. Nie in der Vergangenheit. */
function dueDateFor(pkg: Row, day: string) {
  if (!pkg.deposit_required) return addDays(day, 14);
  const due = addDays(day, 7), before = addDays(pkg.appointment_date, -1);
  return due <= before ? due : before < day ? day : before;
}
function invoiceData(v: Row, profile: Row, sender: Row, amount: number) {
  const { customer, package: pkg } = v, deposit: boolean = pkg.deposit_required, date = today();
  const item = (description: string, unit: string, price: number) =>
    ({ description: description.slice(0, 300), quantity: 1, unit, price, amount: price });
  const full = [item(pkg.name + ' · ' + pkg.services.replace(/\s+/g, ' '), 'Paket', pkg.price_cents)];
  const brand = ['id', 'name', 'from', 'replyTo', 'color', 'logoBackground', 'logo', 'text', 'invoiceDesign', 'invoiceIntro', 'invoiceClosing'];
  return {
    ...Object.fromEntries(['sender', 'address', 'taxId', 'iban'].map(name => [name, sender[name] || ''])),
    email: profile.from,
    profileId: profile.id,
    customer: customer.name,
    customerAddress: customer.street + '\n' + customer.postal_code + ' ' + customer.city + '\n' + customer.country,
    customerEmail: customer.email,
    date,
    serviceDate: pkg.appointment_date,
    dueDate: dueDateFor(pkg, date),
    sourceContractNumber: v.reference,
    sourceContractId: v.id,
    sourceAppointmentProvisional: true,
    intro: deposit
      ? 'Vielen Dank für deine Buchung. Wie vereinbart berechne ich dir folgende Anzahlung.'
      : 'Vielen Dank für dein Vertrauen. Hier findest du die Schlussrechnung für die vereinbarten Leistungen.',
    note: 'Zum Vertrag ' + v.reference + '. '
      + (deposit
        ? '30 % Anzahlung auf den Gesamtpreis; die Anzahlung wird in der Schlussrechnung angerechnet.'
        : 'Keine Anzahlung vereinbart. Abgerechnet wird der vollständige Paketpreis.')
      + '\n\n' + (profile.invoiceClosing || 'Viele Grüße\nMark'),
    items: deposit ? [item('30 % Anzahlung für ' + pkg.name, 'Pauschale', amount)] : full,
    advanceIds: [],
    advances: [],
    brandSnapshot: Object.fromEntries(brand.filter(name => profile[name] !== undefined).map(name => [name, profile[name]])),
    ...(deposit && { advanceBasis: { mode: 'percent', value: 30, items: full, total: pkg.price_cents, amount } }),
  };
}

export function createContractSync({
  store, worker, environment, origin, backup, fetchImpl = fetch, configOverride, tokenOverride, paymentTokenOverride, allowTestFixture = false,
  importLead = () => {}, importActivity = () => {}, reconcileCrm = () => {}, autoDeliver, localRoute, notifyOwner,
}: Options) {
  const settings = settingsStore(store), vault = secretVault(store.dataRoot, 'contract-sync');
  const file = path.join(store.dataRoot, 'contract-sync.json');
  let running = false, error: string | null = null, leadError: string | null = null, activityError: string | null = null, autoError: string | null = null;
  let lastCheck: Check | null = settings.get(statusKey);
  const config = (): Config | null => configOverride || (fs.existsSync(file) ? readJson(file) : null);
  const fixture = allowTestFixture && !!configOverride && !!tokenOverride && fetchImpl !== fetch;
  const enabled = () => (!environment.testing || fixture) && !!config();
  const records = (): Row[] => settings.list(recordPrefix);
  const update = (id: string, patch: Row) => settings.set(recordPrefix + id, { ...settings.get(recordPrefix + id), ...patch });
  const invoiceRow = (id: string) => store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id) as Row | undefined;
  const callWorker = async (route: string, body: unknown, message: string) =>
    answer(await worker.fetch(postRequest(origin, route, body), { DB: store.DB, BUCKET: store.BUCKET }), message);
  const website = (url: string, init: RequestInit) => fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(12000), ...init });

  async function remote(query: Record<string, string>) {
    const c = config();
    if (!c || c.url !== WEBSITE + 'klarbuch-contract-sync.php' || typeof c.sourceId !== 'string') fail('Ungültige Live-Vertragsverbindung.');
    const token = tokenOverride || (await vault.get('production'));
    if (!token) fail('Zugang für die Vertragsübernahme fehlt.', 503);
    const response = await website(c.url + '?' + new URLSearchParams(query), { headers: { Authorization: 'Bearer ' + token } })
      .catch(() => fail('Website derzeit nicht erreichbar. Verträge werden beim nächsten Abgleich nachgeholt.', 503));
    if (!response.ok) fail('Vertragsabgleich fehlgeschlagen (HTTP ' + response.status + ').', 503);
    const raw = await response.text();
    if (Buffer.byteLength(raw) > 18000000) fail('Vertragsantwort ist zu groß.');
    return JSON.parse(raw);
  }
  /** Eine Seite mit höchstens 50 Einträgen aus dem richtigen Bestand der Website. */
  async function page(name: 'leads' | 'activities' | 'contracts', query: Record<string, string>, wrong: string, empty: string) {
    const batch = await remote(query), rows: Row[] = batch[name];
    if (batch.version !== 1 || batch.environment !== 'production' || batch.sourceId !== config()?.sourceId
      || !Array.isArray(rows) || rows.length > 50) fail(wrong);
    if (batch.hasMore && !rows.length) fail(empty);
    return { rows, more: !!batch.hasMore };
  }

  /** Rechnungen, die schon zu diesem Vertrag gehören, sonst von Hand angelegte mit denselben Angaben. */
  function matchingInvoices(v: Row, amount: number, kind: string) {
    const all = store.sqlite.prepare('SELECT * FROM invoices').all().map(row => ({ row: row as Row, data: JSON.parse(String(row.data)) }));
    const exact = all.filter(({ data }) =>
      data.sourceContractNumber === v.reference || data.sourceContractId === v.id || (data.note || '').includes(v.reference));
    const similar = () => all.filter(({ row, data }) =>
      data.customerEmail?.toLowerCase() === v.customer.email.toLowerCase() && data.customer === v.customer.name && row.total === amount
      && row.kind === kind && data.serviceDate === v.package.appointment_date && !data.sourceContractId);
    return (exact.length ? exact : similar()).map(({ row }) => row);
  }
  async function storeOriginal(v: Row) {
    const document = await remote({ document: v.id }), bytes = Buffer.from(document.base64 || '', 'base64');
    if (bytes.length > 12000000 || bytes.subarray(0, 5).toString() !== '%PDF-' || sha(bytes) !== v.pdfHash || document.sha256 !== v.pdfHash)
      fail('Originalvertrag konnte nicht geprüft werden.');
    const fileKey = 'receipts/contract-' + v.id, target = store.filePath(fileKey);
    if (!fs.existsSync(target)) fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    else if (sha(fs.readFileSync(target)) !== v.pdfHash) fail('Gespeichertes Vertragsoriginal stimmt nicht überein.');
    if (!fs.existsSync(target + '.json')) atomicJson(target + '.json', { contentType: 'application/pdf' });
    return fileKey;
  }
  /** Legt zu einem neuen Vertrag Original und Rechnungsentwurf ab. Meldet true, wenn er neu dazugekommen ist. */
  async function importContract(v: Row) {
    const key = recordPrefix + v.id, existing: Row | null = settings.get(key), { customer, package: pkg } = v;
    const details: Row = {
      email: customer.email,
      address: [customer.street, [customer.postal_code, customer.city].filter(Boolean).join(' '), customer.country].filter(Boolean).join('\n'),
      package: pkg.name,
      appointmentDate: pkg.appointment_date,
      acceptedAt: new Date(v.acceptedAt * 1000).toISOString(),
      pdfHash: v.pdfHash,
      withdrawn: !!v.withdrawn,
    };
    const reactivated = existing?.skipped === 'withdrawn' && !v.withdrawn && !v.sandbox;
    if (existing && !reactivated) {
      // Nur ein jetzt bemerkter Widerruf wird automatisch umgesetzt (handleWithdrawals), keiner von vor dem Einschalten.
      const seenNow = details.withdrawn && !existing.withdrawn && config()?.autoWithdraw === true;
      if (!existing.skipped && Object.entries(details).some(([name, value]) => existing[name] !== value))
        update(v.id, { ...details, ...(seenNow && { withdrawnSeenAt: now() }) });
      return false;
    }
    if (v.sandbox || v.withdrawn) {
      settings.set(key, { id: v.id, reference: v.reference, skipped: v.sandbox ? 'sandbox' : 'withdrawn' });
      return false;
    }
    // Der eingerichtete Matchmaker-Absender, keine Kopie von Logo oder Zugang.
    const profiles: Row[] = settings.list('delivery/profile/');
    const profile = profiles.find(p => p.invoiceDesign === 'matchmaker-v1' && p.from?.endsWith('@matchmaker-frankfurt.de'));
    if (!profile) fail('Matchmaker-Markenprofil für Vertragsübernahme fehlt.');
    const amount: number = pkg.deposit_required ? Math.round(pkg.price_cents * 0.3) : pkg.price_cents;
    const kind = pkg.deposit_required ? 'advance' : 'final', candidates = matchingInvoices(v, amount, kind);
    if (candidates.length > 1) fail('Mehrere Rechnungen passen zu ' + v.reference + '. Bitte Zuordnung prüfen.');
    const fileKey = await storeOriginal(v), data = invoiceData(v, profile, settings.get('sender') || {}, amount);
    // Der Rechnungsweg hat seine eigene Transaktion. Ein Abbruch danach schadet nicht: Beim nächsten Versuch passt der
    // Entwurf über die unveränderliche sourceContractId.
    const row = candidates[0] ?? (await callWorker('/api/invoices', { data, kind }, 'Vertragsentwurf konnte nicht gespeichert werden.'));
    transaction(store.sqlite, () => {
      const documentId = 'website-contract-' + v.id;
      store.sqlite
        .prepare('INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
        .run(documentId, 'Vertrag-' + v.reference + '.pdf', 'contract', fileKey, 'application/pdf', details.acceptedAt);
      const { id, reference } = v, adopted = candidates.length === 1;
      const record = { ...details, id, reference, invoiceId: row.id, documentId, customer: customer.name, importedAt: now(), adopted };
      settings.set(key, record);
      settings.audit('contract_sync', id, 'import_contract', record);
    });
    return true;
  }
  /** Holt alles Neue seit dem letzten Mal. Der Merker rückt mit jedem übernommenen Eintrag weiter. */
  async function syncFeed(name: 'leads' | 'activities', key: string, label: string, take: (row: Row) => void) {
    let cursor: number = settings.get(key) || 0;
    for (let count = 0; count < 20; count++) {
      const { rows, more } = await page(name, { [name]: '1', afterSeq: String(cursor) }, `Ungültiger Bestand: ${label}.`, `Ungültige Seite: ${label}.`);
      for (const row of rows) {
        if (!Number.isSafeInteger(row.seq) || row.seq <= cursor) fail(`Ungültige Reihenfolge: ${label}.`);
        take(row);
        cursor = row.seq;
        settings.set(key, cursor);
      }
      if (!more) return;
    }
  }
  async function syncLeads() {
    const c = config();
    if (c?.leadsEnabled) await syncFeed('leads', 'crm/website-cursor/' + c.sourceId, 'Website-Anfragen', importLead);
  }
  /** Was wann mit Angeboten und Galerien passiert ist. */
  async function syncActivities() {
    const c = config();
    if (c?.activitiesEnabled) await syncFeed('activities', 'crm/activity-cursor/' + c.sourceId, 'Angebote und Galerien',
      row => importActivity(c.testReferences?.includes(row.reference) ? { ...row, test: true } : row));
  }

  /** Storniert die Rechnung eines widerrufenen Vertrags oder verschiebt den Entwurf in den Papierkorb. */
  async function cancelInvoice(rec: Row, row: Row | undefined, lines: string[]) {
    if (!row) return 'missing';
    if (rec.adopted) {
      lines.push('Die Rechnung war schon vorher von Hand angelegt und wurde nicht automatisch geändert.');
      return 'manual';
    }
    if (!row.number) {
      if (!localRoute) fail('Entwurf kann nicht automatisch entfernt werden.');
      const remove = postRequest(origin, '/api/local/invoices/' + encodeURIComponent(row.id) + '/delete-draft', { version: row.version });
      await answer((await localRoute(remove))!, 'Entwurf konnte nicht entfernt werden.');
      lines.push('Der Rechnungsentwurf wurde in den Papierkorb verschoben.');
      return 'draft_trashed';
    }
    if (row.status === 'cancelled') return 'already_cancelled';
    const { date } = JSON.parse(row.data), day = today();
    const body = { reason: 'Widerruf des Vertrags ' + rec.reference, date: day < date ? date : day };
    const result = await callWorker(`/api/invoices/${encodeURIComponent(row.id)}/cancel`, body, 'Rechnung konnte nicht geändert werden.');
    const number = result.cancellation?.number;
    lines.push('Rechnung ' + row.number + ' wurde storniert' + (number ? ' (Storno ' + number + ').' : '.'));
    return 'cancelled';
  }
  // Widerruf über die Website: Die Rechnung wird storniert und Mark bekommt eine E-Mail. Geld geht nie von selbst zurück;
  // die E-Mail nennt Betrag und Frist.
  async function handleWithdrawals() {
    if (config()?.autoWithdraw !== true) return;
    const problems: string[] = [];
    for (const rec of records()) {
      if (!rec.withdrawn || !rec.withdrawnSeenAt || rec.withdrawal || !rec.invoiceId) continue;
      const lines: string[] = [];
      let action: string, failure: string | null = null;
      try {
        const row = invoiceRow(rec.invoiceId);
        action = await cancelInvoice(rec, row, lines);
        const paid = row ? bookedPayments(store, row.id) : 0, until = addDays(today(), 14).split('-').reverse().join('.');
        if (paid > 0)
          lines.push(`Bereits bezahlt: ${eur(paid)}. Bitte bis spätestens ${until} zurücküberweisen und die Rückzahlung in Klarbuch erfassen.`);
      } catch (e) {
        failure = messageOf(e);
        action = 'failed';
        lines.push('Automatische Stornierung fehlgeschlagen: ' + failure + ' Bitte in Klarbuch von Hand stornieren.');
      }
      const state = { action, at: now(), error: failure, notified: false };
      update(rec.id, { withdrawal: state });
      settings.audit('contract_sync', rec.id, 'withdrawal', state);
      const unsent = await attempt(async () => {
        if (!notifyOwner) fail('Benachrichtigung nicht verfügbar.');
        await notifyOwner(JSON.parse(invoiceRow(rec.invoiceId)?.data || '{}').profileId, {
          subject: 'Vertrag widerrufen: ' + rec.reference + ' (' + rec.customer + ')',
          text: `Hallo Mark,\n\n${rec.customer} (${rec.email}) hat den Vertrag ${rec.reference} über die Website widerrufen.\n\n`
            + (lines.join('\n') || 'In Klarbuch war nichts zu ändern.') + '\n\nKlarbuch',
        });
        update(rec.id, { withdrawal: { ...state, notified: true } });
      });
      if (unsent !== null) problems.push(rec.reference + ': Benachrichtigung fehlgeschlagen (' + unsent + ')');
      if (failure) problems.push(rec.reference + ': ' + failure);
    }
    failAll('Widerruf', problems);
  }

  async function autoSendDeposits() {
    const c = config();
    if (c?.autoSendAdvance !== true || isLiveCopy(store, environment)) return;
    if (!autoDeliver) fail('Automatischer Rechnungsversand ist nicht verfügbar.');
    const since = Date.parse(c.autoSendSince ?? '');
    if (!Number.isFinite(since)) fail('Automatischer Versand: Startzeitpunkt (autoSendSince) fehlt.');
    const problems: string[] = [];
    for (const rec of records()) {
      if (rec.skipped || rec.adopted || rec.withdrawn || rec.autoDelivery || !rec.invoiceId || !(Date.parse(rec.importedAt) >= since)) continue;
      const row = invoiceRow(rec.invoiceId);
      if (!row || row.kind !== 'advance' || row.status === 'cancelled') continue;
      const at = now(), prepare = (mode: string) => autoDeliver(rec.invoiceId, { profileId: JSON.parse(row.data).profileId, to: rec.email, mode });
      let prepared: Prepared, mode = c.autoSendMode === 'stripe-email' ? 'stripe-email' : 'pdf-email', stripeError: string | null = null;
      try {
        prepared = await prepare(mode).catch(e => {
          // Stripe nicht erreichbar: Die Rechnung geht trotzdem raus, als PDF mit Bankverbindung.
          if (mode !== 'stripe-email' || errorInfo(e).status === 409) throw e;
          stripeError = messageOf(e);
          return prepare(mode = 'pdf-email');
        });
      } catch (e) {
        // Nichts wurde verschickt. Nicht bei jedem Abgleich neu versuchen, Mark verschickt sie von Hand.
        const blocked = { state: 'blocked', at, error: messageOf(e) };
        update(rec.id, { autoDelivery: blocked });
        settings.audit('contract_sync', rec.id, 'auto_send_blocked', blocked);
        problems.push(rec.reference + ': ' + blocked.error);
        continue;
      }
      const attemptInfo = { token: prepared.token, mode, linkUrl: prepared.linkUrl || null, stripeError, at };
      update(rec.id, { autoDelivery: { state: 'sending', ...attemptInfo } });
      const result = await prepared.send().catch(e => ({ state: 'unknown', error: messageOf(e), number: null, sentAt: null }));
      const { state, number, sentAt, error: sendError } = result;
      const delivered = { state, ...attemptInfo, number: number || null, sentAt: sentAt || null, error: sendError || null };
      update(rec.id, { autoDelivery: delivered });
      settings.audit('contract_sync', rec.id, 'auto_send_deposit', delivered);
      if (state !== 'sent') problems.push(rec.reference + ': ' + (sendError || 'Versand nicht bestätigt.'));
      else if (stripeError) problems.push(rec.reference + ': ohne Stripe-Link als PDF gesendet (' + stripeError + ')');
    }
    failAll('Automatischer Anzahlungsversand', problems);
  }

  // Zahlstatus von selbst verschickter Anzahlungen für die Bestätigungsseite der Website: offen (mit Stripe-Link), teilweise,
  // bezahlt oder storniert. Eigener Schreibzugang, nur diese Felder, nur bei Änderungen.
  async function pushPaymentStatus() {
    if (config()?.paymentStatusPush !== true || isLiveCopy(store, environment)) return;
    // Schlüssel erst holen, wenn wirklich etwas zu senden ist (läuft auch nach jeder Änderung).
    let token = paymentTokenOverride || null;
    const problems: string[] = [], linkPayments: Row[] = settings.list('delivery/payment/');
    for (const rec of records()) {
      if (rec.autoDelivery?.state !== 'sent' || !rec.invoiceId) continue;
      const row = invoiceRow(rec.invoiceId);
      if (!row?.number) continue;
      const booked = bookedPayments(store, rec.invoiceId);
      const viaStripe = linkPayments.some(p => p.invoiceId === rec.invoiceId && ['ready', 'pending_balance', 'imported'].includes(p.state));
      const state = row.status === 'cancelled' ? 'cancelled' : booked >= row.total || viaStripe ? 'paid' : booked > 0 ? 'partial' : 'open';
      const url = state === 'open' ? rec.autoDelivery.linkUrl || null : null;
      const body = JSON.stringify({ contractId: rec.id, state, invoiceNumber: row.number, amount: row.total, url }), hash = sha(body);
      if (rec.websitePayment?.hash === hash) continue;
      const problem = await attempt(async () => {
        token ||= await vault.get('payment-status');
        if (!token) fail('Website-Zahlstatus: Schreibzugang fehlt.');
        const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
        const response = await website(WEBSITE + 'klarbuch-payment-status.php', { method: 'POST', headers, body })
          .catch(() => fail('Website nicht erreichbar.'));
        if (!response.ok) fail('HTTP ' + response.status);
        update(rec.id, { websitePayment: { hash, state, at: now() } });
      });
      if (problem !== null) problems.push(rec.reference + ': ' + problem);
    }
    failAll('Website-Zahlstatus', problems);
  }

  // Schneller Check (alle 20 s): nur Verträge ab dem gespeicherten Cursor minus 15 Minuten
  // Sicherheitsabstand (spät eingetragene Unterschriften). Ohne neue oder geänderte Verträge wird
  // nichts in die Datenbank geschrieben. Ältere Verträge, deren Widerrufe und der CRM-Abgleich laufen
  // im vollen Abgleich (Start, stündlich, Knopf, Anstoß beim Öffnen).
  // Der volle Abgleich liest immer von vorn: Der Zeitpunkt der Annahme liegt vor dem Speichern auf der Website, ein nur
  // vorwärts laufender Cursor könnte eine langsamere Unterschrift übersehen. Doppeltes erkennt importContract.
  const QUICK_MARGIN = 900;
  let quickRuns = 0;
  async function run(quick: boolean) {
    if (!enabled() || running) return { skipped: true };
    const saved: Cursor | null = settings.get(cursorKey), from = quick && saved?.time ? saved : null;
    const seen = { imported: 0, changed: false, newest: from ?? { time: 0, id: '' } };
    running = true;
    try {
      // Website-Anfragen im schnellen Check alle 2 Minuten; geschrieben wird nur bei neuen Anfragen.
      if (!from || quickRuns++ % 6 === 0) {
        leadError = await attempt(syncLeads);
        activityError = await attempt(syncActivities);
      }
      await readContracts(seen, from ? Math.max(0, from.time - QUICK_MARGIN) : 0, from ? 20 : 100);
      error = null;
      const { imported, changed, newest } = seen;
      if (imported || !from) {
        lastCheck = { at: now(), imported, total: records().filter(r => !r.skipped).length };
        if (imported || !settings.get(statusKey)) settings.set(statusKey, lastCheck);
      } else if (!changed) lastCheck = { ...lastCheck, at: now(), imported: 0 };
      if (imported || changed || !from) {
        // Der Cursor merkt sich den neuesten gesehenen Vertrag; geschrieben wird nur, wenn er weiterrückt.
        if (newest.time && (!saved || later(newest, saved))) settings.set(cursorKey, newest);
        const problems: (string | null)[] = [];
        for (const step of [handleWithdrawals, autoSendDeposits, pushPaymentStatus]) problems.push(await attempt(step));
        autoError = problems.filter(Boolean).join(' | ') || null;
      }
      return from
        ? { ok: !autoError, quick: true, imported, changed, error: autoError }
        : { ok: !leadError && !activityError && !autoError, imported, error: leadError || activityError || autoError };
    } catch (e) {
      error = messageOf(e);
      return { ok: false, ...(from && { quick: true }), error };
    } finally {
      try {
        if (!from || seen.imported || seen.changed) await reconcileCrm();
        if (seen.imported) await backup('nach automatischer Vertragsübernahme');
      } finally {
        running = false;
      }
    }
  }
  async function readContracts(seen: { imported: number; changed: boolean; newest: Cursor }, time: number, maxPages: number) {
    let cursor: Cursor = { time, id: '' };
    for (let count = 0; count < maxPages; count++) {
      const query = { afterTime: String(cursor.time), afterId: cursor.id };
      const { rows, more } = await page('contracts', query, 'Falscher Live-Vertragsbestand.', 'Ungültige Vertragsseite.');
      for (const v of rows) {
        validate(v);
        const next = { time: v.acceptedAt, id: v.id }, state = () => JSON.stringify(settings.get(recordPrefix + v.id)), before = state();
        if (!later(next, cursor)) fail('Ungültige Reihenfolge der Vertragsdaten.');
        if (await importContract(v)) seen.imported++;
        else if (state() !== before) seen.changed = true;
        cursor = next;
        if (later(cursor, seen.newest)) seen.newest = cursor;
      }
      if (!more) return;
    }
  }
  const sync = () => run(false);

  async function route(req: Request) {
    const { pathname } = new URL(req.url);
    if (environment.testing) return null;
    if (pathname === '/api/local/contracts/status' && req.method === 'GET') {
      const contracts = records().filter(r => !r.skipped);
      return json({ enabled: enabled(), running, error: error || autoError, lastSync: lastCheck, contracts });
    }
    if (pathname !== '/api/local/contracts/sync' || req.method !== 'POST') return null;
    if (req.headers.get('Origin') !== origin) fail('Ungültiger Aufruf.', 403);
    return json(await sync());
  }
  return {
    sync,
    quick: () => run(true),
    pushPaymentStatus: async () => { autoError = (await attempt(pushPaymentStatus)) ?? autoError; },
    route,
    status: () => ({
      enabled: enabled(),
      leadsEnabled: enabled() && !!config()?.leadsEnabled,
      running,
      error: error || leadError || activityError || autoError,
      lastSync: lastCheck?.at || null,
    }),
  };
}
