// Versand von Rechnungen, Zahlungsübersichten und Vertragskopien: Vorschau, Bestätigung, Übergabe an den Mailserver, Verlauf.
// Jeder Versand hat einen Eintrag im Ausgang („delivery/outbox/“). Er wird höchstens einmal übergeben und nie von selbst wiederholt.
import fs from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transport } from 'nodemailer';
import { checkOrigin, errorInfo, fail, json, now, today, uuid } from '../app/common.ts';
import { contractCopy } from '../crm/crm.ts';
import { writeNew } from '../store/files.ts';
import { secretVault, settingsStore, type Vault } from '../store/secrets.ts';
import { safeName, sha, type Db, type FileStore, type Row, type Store } from '../store/storage.ts';
import { facturXFor } from './einvoice.ts';
import { credited, dataOf, esc, eur, invoiceTitle } from './format.ts';
import { invoiceHtml, validateInvoice } from './html.ts';
import type { createInvoicePdf } from './invoice-pdf.ts';
import { ARCHIVE_BCC, buildMessage, emailContent, handOver, markFailed, type Attachment, type MailInput } from './mail.ts';
import { createProfiles, email, header, type Environment, type Profile } from './profiles.ts';
import { deliveryMode, emailTemplates, finalIntro, paidText, type InvoiceKind } from './workflow.ts';

/** Eintrag im Ausgang; state: prepared, queued, sending, sent, failed, unknown oder pending. */
type Delivery = Row & { state: string };
interface Options {
  store: Store; environment: Environment; origin: string; archiveRoot: string;
  worker: { fetch(request: Request, env: { DB: Db; BUCKET: FileStore }): Promise<Response> };
  reconcile(): Promise<unknown>; backup(reason: string): Promise<unknown>;
  pdfPath(row: Row): string; paymentStatement: ReturnType<typeof createInvoicePdf>['statement'];
  paymentLinks: { create(invoiceId: string): Promise<{ linkId?: string; url?: string }>; payments(): Row[] };
  vault?: Vault; transportFactory?(options: object): Transport;
}
type Document = Attachment & { kind: string; fingerprint?: string; extra?: Attachment };
const PREVIEW_VALID = 30 * 60000, RESEND_WINDOW = 30 * 60000;

export function createDelivery({
  store, worker, environment, origin, archiveRoot, reconcile, pdfPath, paymentStatement, backup, paymentLinks,
  vault = secretVault(store.dataRoot, 'smtp'), transportFactory = options => nodemailer.createTransport(options),
}: Options) {
  const settings = settingsStore(store), outbox = 'delivery/outbox/', { testing } = environment;
  const senders = createProfiles({ store, environment, vault, transportFactory });
  const save = (record: Row) => settings.set(outbox + record.id, record);
  const finish = (record: Row) => {
    save(record);
    settings.audit('delivery', record.id, record.state, record);
  };

  async function call(endpoint: string, body?: object) {
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const request = new Request(origin + endpoint, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
    const response = await worker.fetch(request, { DB: store.DB, BUCKET: store.BUCKET }), value = await response.json();
    if (!response.ok) fail(value.error || 'Rechnung nicht erreichbar.', response.status);
    return value;
  }
  /** Eine Rechnung, die an den Kunden gehen darf. */
  async function invoice(id: string): Promise<Row> {
    const row = (await call('/api/invoices')).find((row: Row) => row.id === id);
    if (!row?.number) fail('Bitte die Rechnung zuerst ausstellen.');
    if (dataOf(row).historical) fail('Die Rekonstruktions-PDF dient der Nachtragung und wird hier nicht erneut als Rechnung versendet.');
    if (row.status === 'cancelled' || row.kind === 'cancellation') fail('Stornierte Rechnungen werden nicht als Zahlungsaufforderung versendet.');
    return row;
  }
  /** Setzt vor dem Speichern und Ausstellen die aktuelle Marke in die Rechnung ein. */
  async function prepareRequest(request: Request) {
    const { pathname } = new URL(request.url), issue = pathname.match(/^\/api\/invoices\/([^/]+)\/issue$/);
    if (request.method !== 'POST') return request;
    if (pathname === '/api/invoices' || pathname === '/api/invoices/plan') {
      const body: Row = await request.json(), { url, method, headers } = request;
      return new Request(url, { method, headers, body: JSON.stringify({ ...body, data: senders.applyBrand(body.data || {}) }) });
    }
    if (issue) {
      const row: Row | undefined = store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(decodeURIComponent(issue[1]));
      if (row && !row.number) {
        const updated = await call('/api/invoices', { id: row.id, data: senders.applyBrand(dataOf(row)), kind: row.kind, version: row.version });
        if (!updated.id) fail('Der Entwurf konnte nicht vorbereitet werden.');
      }
    }
    return request;
  }

  // ---------- Dokumente ----------
  /** Rechnungs-PDF mit E-Rechnung darin (abschaltbar über e-invoice/config). */
  function invoiceBytes(row: Row) {
    const pdf = fs.readFileSync(pdfPath(row));
    if (settings.get('e-invoice/config')?.attach === false) return pdf;
    try { return facturXFor(row, pdf); }
    catch (e) {
      console.error('E-Rechnung nicht eingebettet', row.number, errorInfo(e).message);
      return pdf;
    }
  }
  async function eInvoice(id: string) {
    const row: Row | undefined = store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
    if (!row?.number || row.kind === 'cancellation' || row.status === 'cancelled' || dataOf(row).historical)
      fail('Eine E-Rechnung gibt es nur für ausgestellte, nicht stornierte Rechnungen.');
    await reconcile();
    let bytes!: Buffer;
    try { bytes = facturXFor(row, fs.readFileSync(pdfPath(row))); }
    catch (e) {
      console.error('E-Rechnung nicht eingebettet', row.number, errorInfo(e).message);
      fail('Die E-Rechnung konnte nicht erstellt werden. Die normale PDF ist davon nicht betroffen.');
    }
    const name = encodeURIComponent(row.number + '-E-Rechnung.pdf');
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${name}`, 'Cache-Control': 'no-store' },
    });
  }
  const discrepancy = (row: Row) => !!dataOf(row).externalImport?.paymentDiscrepancy;
  async function documentFor(row: Row, choice?: string): Promise<Document> {
    if (![undefined, 'invoice', 'balance', 'receipt', 'invoice-receipt'].includes(choice)) fail('Bitte ein verfügbares Dokument wählen.');
    const invoiceFile = () => ({ bytes: invoiceBytes(row), filename: row.number + '.pdf' });
    if (choice === 'receipt') return { ...await paymentStatement(row, true), kind: choice };
    if (choice === 'invoice-receipt') {
      if (discrepancy(row)) fail('Bitte die Zahlungsbestätigung einzeln versenden.');
      const extra = await paymentStatement(row, true);
      return { ...invoiceFile(), kind: choice, fingerprint: extra.fingerprint, extra };
    }
    if (choice === 'balance' || discrepancy(row)) return { ...await paymentStatement(row), kind: 'balance' };
    return { ...invoiceFile(), kind: 'invoice' };
  }
  const contractRow = (copy: Row): Row =>
    ({ number: copy.record.reference, data: JSON.stringify({ date: copy.created.slice(0, 10) }), remaining: 0 });
  function contract(id: string) {
    const copy = contractCopy(store, id);
    if (copy.record.withdrawn) fail('Dieser Vertrag wurde widerrufen.', 409);
    return copy;
  }

  // ---------- Vorschau ----------
  /** Verträge und Zahlungsbestätigungen gehen als schlichter Text raus, alles andere im Aussehen der Marke. */
  function messageFor(input: MailInput, kind: string) {
    if (kind !== 'contract' && kind !== 'receipt') return emailContent({ ...input, statement: kind === 'balance', testing });
    return {
      subject: (testing ? '[TEST] ' : '') + input.subject.replace(/^\[TEST\] /, ''), text: (testing ? 'TESTUMGEBUNG\n\n' : '') + input.text,
      html: '<p>' + esc(input.text).replaceAll('\n', '<br>') + '</p>',
    };
  }
  async function checkMessage(text: unknown, profile: Profile): Promise<string> {
    if (typeof text !== 'string' || !text.trim() || text.length > 5000) fail('Bitte einen Nachrichtentext bis 5.000 Zeichen angeben.');
    if (!await senders.secret(profile)) fail('Bitte zuerst das SMTP-Postfach im Markenprofil verbinden.');
    return text;
  }
  function prepare(profile: Profile, fields: Row) {
    const id = uuid(), record: Row = {
      id, ...fields, profileId: profile.id, profileHash: sha(JSON.stringify(profile)), bcc: ARCHIVE_BCC, state: 'prepared', at: now(),
      messageId: `<${id}@klarbuch.local>`,
    };
    save(record);
    return record;
  }
  async function previewContract(id: string, input: Row) {
    const copy = contract(id), profile = senders.get(input.profileId);
    if (profile?.invoiceDesign !== 'matchmaker-v1') return fail('Bitte das Matchmaker-Markenprofil wählen.');
    const to = email(input.to), subject = header(input.subject || 'Vertragskopie ' + copy.record.reference), text = await checkMessage(input.text, profile);
    const row = contractRow(copy), content = messageFor({ row, profile, subject, text }, 'contract');
    const record = prepare(profile, {
      contractId: id, number: row.number, to, subject: content.subject, text, mode: 'contract-copy', pdfHash: sha(copy.bytes),
      documentKind: 'contract', attachmentName: copy.filename,
    });
    return { token: record.id, to, bcc: ARCHIVE_BCC, from: profile.from, subject: content.subject, text: content.text, attachment: copy.filename };
  }
  function suggestedText(row: Row, profile: Profile, mode: string, balance: boolean) {
    if (!balance) return emailTemplates(profile)[row.kind as InvoiceKind]?.[mode === 'stripe-email' ? 'stripe' : 'pdf'] ?? profile.text;
    return `Hallo,\n\nim Anhang findest du die aktuelle Zahlungsübersicht zu Rechnung ${row.number}. Erhalten / verrechnet: ${eur(row.paid_amount)}. `
      + `Offen: ${eur(row.remaining)}.\n\nViele Grüße\n${profile.name}`;
  }
  async function preview(id: string, input: Row) {
    const row = await invoice(id), profile = senders.get(input.profileId) ?? fail('Bitte ein Markenprofil wählen.');
    const balance = input.documentKind === 'balance' || discrepancy(row), to = email(input.to), to2 = email(input.to2, true);
    const subject = header(input.subject || (balance ? 'Zahlungsübersicht zu Rechnung ' : invoiceTitle(row.kind) + ' ') + row.number);
    if (!subject) fail('Bitte einen Betreff angeben.');
    let mode = '';
    try { mode = deliveryMode(input); }
    catch (e) { fail(errorInfo(e).message!); }
    const text = await checkMessage(input.text ?? suggestedText(row, profile, mode, balance), profile), includeLink = mode === 'stripe-email';
    await reconcile();
    if (includeLink && ['receipt', 'invoice-receipt'].includes(input.documentKind)) fail('Für eine Zahlungsbestätigung PDF-Versand wählen.');
    const link = includeLink ? await paymentLinks.create(id) : null, attachment = await documentFor(row, input.documentKind), { kind } = attachment;
    const content = messageFor({ row, profile, subject, text, link }, kind);
    const shared = {
      to, to2, subject: content.subject, mode, automaticConfirmation: includeLink && row.kind !== 'final', remaining: row.remaining,
      linkUrl: link?.url || null, documentKind: kind, pdfHash: sha(attachment.bytes),
    };
    const record = prepare(profile, {
      ...shared, invoiceId: id, number: row.number, text, includeLink, linkId: link?.linkId || null,
      documentFingerprint: attachment.fingerprint || null, attachmentName: attachment.filename,
    });
    return {
      ...shared, token: record.id, bcc: ARCHIVE_BCC, from: profile.from, replyTo: profile.replyTo || profile.from, text: content.text,
      html: content.html.replace('cid:klarbuch-brand', dataOf(row).brandSnapshot?.logo ?? profile.logo ?? ''),
      attachment: [attachment.filename, attachment.extra?.filename].filter(Boolean).join(', '),
      expiresAt: new Date(Date.now() + PREVIEW_VALID).toISOString(), recentDelivery: duplicateInfo(recentDelivery(id, kind, record.id)),
    };
  }

  // ---------- Versand ----------
  // Schutz vor Doppelversand: Ein Versand derselben Rechnung (gleiches Dokument) läuft noch, ist unklar
  // oder ging vor weniger als 30 Minuten raus. Dann nur mit ausdrücklichem „Trotzdem erneut senden“.
  const inflight = new Set<string>();
  function recentDelivery(invoiceId: string, kind: string, except: string): Row | undefined {
    const time = (record: Row): string => record.sentAt || record.at;
    const blocks = (r: Row) => ['queued', 'sending', 'unknown'].includes(r.state) || (r.state === 'sent' && Date.now() - Date.parse(time(r)) < RESEND_WINDOW);
    return settings.list(outbox).filter(r => r.invoiceId === invoiceId && r.id !== except && r.mode !== 'payment-confirmation'
      && (r.documentKind || 'invoice') === kind && blocks(r)).sort((a, b) => time(b).localeCompare(time(a)))[0];
  }
  const duplicateInfo = (r?: Row) => r ? { state: r.state, at: r.sentAt || r.at, to: [r.to, r.to2].filter(Boolean).join(', '), subject: r.subject } : null;
  /** Archivdatei eines Versands neben den Rechnungen oder Verträgen des Jahres. */
  const archiveFile = (row: Row, record: Row, extension: string) =>
    path.join(archiveRoot, dataOf(row).date.slice(0, 4), record.contractId ? 'Vertraege' : 'Rechnungen', 'Versand',
      safeName(row.number) + '_' + record.id + extension);
  const inArchive = (file: string) => path.relative(archiveRoot, file);

  async function send(input: Row, expected?: string) {
    const record = settings.get(outbox + input?.token), key = record?.invoiceId || record?.contractId;
    if (!key) return sendPrepared(input, expected);
    if (inflight.has(key)) fail('Diese Rechnung wird gerade versendet. Bitte kurz warten und den Versandverlauf prüfen.', 409);
    inflight.add(key);
    try { return await sendPrepared(input, expected); }
    finally { inflight.delete(key); }
  }
  /** expected: Rechnung, zu der die Vorschau gehören muss, oder „contract“ für eine Vertragskopie. */
  async function sendPrepared(input: Row, expected?: string): Promise<Delivery> {
    if (input.confirm !== true) fail('Bitte den Versand in der Vorschau ausdrücklich bestätigen.');
    const record: Delivery | null = settings.get(outbox + input.token);
    if (!record || (expected === 'contract' ? !record.contractId : expected && record.invoiceId !== expected))
      fail('Bitte eine neue Versandvorschau öffnen.');
    if (record.state === 'sent') return record;
    if (record.state !== 'prepared')
      fail('Dieser Versand wurde bereits versucht. Bitte den Verlauf prüfen und bewusst eine neue Vorschau öffnen.', 409);
    if (Date.now() - Date.parse(record.at) > PREVIEW_VALID) fail('Versandvorschau abgelaufen. Bitte erneut prüfen.', 409);

    // Alles muss noch so sein wie in der Vorschau.
    const copy = record.contractId ? contract(record.contractId) : null, row = copy ? contractRow(copy) : await invoice(record.invoiceId);
    const profile = senders.get(record.profileId);
    if (!profile || sha(JSON.stringify(profile)) !== record.profileHash) fail('Das Markenprofil wurde geändert. Bitte Vorschau erneuern.', 409);
    if (!copy) await reconcile();
    const attachment: Document = copy ? { ...copy, kind: 'contract' } : await documentFor(row, record.documentKind);
    if (record.documentFingerprint && (attachment.fingerprint !== record.documentFingerprint || row.remaining !== record.remaining))
      fail('Der Zahlungsstand wurde geändert. Bitte eine neue E-Mail-Vorschau öffnen.', 409);
    if (sha(attachment.bytes) !== record.pdfHash) fail('Das Dokument wurde verändert.', 409);
    if (record.includeLink && record.remaining !== row.remaining) fail('Der offene Betrag wurde geändert. Bitte Vorschau erneuern.', 409);
    const link = record.includeLink ? await paymentLinks.create(row.id) : null;
    if ((link?.linkId || null) !== (record.linkId || null)) fail('Der Zahlungslink wurde geändert. Bitte Vorschau erneuern.', 409);

    Object.assign(record, { bcc: ARCHIVE_BCC, bccStatus: 'pending' });
    const content = messageFor({ row, profile, subject: record.subject, text: record.text, link }, attachment.kind);
    const logo = copy ? undefined : dataOf(row).brandSnapshot?.logo ?? profile.logo, pdfs = attachment.extra ? [attachment, attachment.extra] : [attachment];
    const mime = await buildMessage(profile, record, content, pdfs, logo, new Date(record.at)), file = archiveFile(row, record, '.eml');
    writeNew(file, mime);
    Object.assign(record, { emlPath: inArchive(file), emlHash: sha(mime) });
    if (record.automaticConfirmation) {
      const pdf = archiveFile(row, record, '.pdf');
      writeNew(pdf, attachment.bytes);
      record.confirmationPdf = inArchive(pdf);
    }
    record.state = 'queued';
    save(record);
    let connection: Transport | undefined;
    try {
      connection = await senders.transport(profile);
      await connection.verify();
    } catch {
      markFailed(record, 'failed', 'SMTP-Verbindung oder Anmeldung fehlgeschlagen. Bitte Profil prüfen.');
      finish(record);
      connection?.close?.();
      return record;
    }
    record.state = 'sending';
    save(record);
    const messageId = await handOver(connection, profile.from, record, mime, {
      unknown: 'Versandergebnis unklar. Bitte im Postfach prüfen; es wird nicht automatisch erneut gesendet.',
      failed: 'Der Mailserver hat die Nachricht abgelehnt. Bitte Profil oder Empfänger prüfen.',
    });
    connection.close?.();
    if (messageId) record.messageId = messageId;
    if (record.state === 'sent' && record.automaticConfirmation) settings.set('delivery/confirmation-target/' + row.id, {
      invoiceId: row.id, profileId: profile.id, from: profile.from, to: record.to, to2: record.to2 || '', enabledAt: now(),
      excludedCharges: paymentLinks.payments().filter(p => p.invoiceId === row.id).map(p => p.chargeId),
      pdfHash: record.pdfHash, pdfFile: record.confirmationPdf,
    });
    // Keine Vollsicherung im Klick: Der Versandstatus steht sofort in der Datenbank (übersteht Absturz und Neustart),
    // die Sicherung folgt automatisch wenige Sekunden später im Hintergrund (scheduleBackup / needsBackup).
    finish(record);
    return record;
  }
  /**
   * Automatischer Versand der Anzahlungsrechnung nach einem Vertrag von der Website, auf demselben Weg wie im Dialog.
   * Der Aufrufer merkt sich das Token, bevor er send() aufruft: So führt ein Absturz nie zu einer zweiten E-Mail.
   */
  async function autoSend(id: string, { profileId, to, mode = 'pdf-email' }: { profileId: string; to: string; mode?: string }) {
    const row = store.sqlite.prepare('SELECT number FROM invoices WHERE id=?').get(id);
    if (!row) fail('Rechnungsentwurf nicht gefunden.');
    if (!row.number) {
      const issue = '/api/invoices/' + encodeURIComponent(id) + '/issue';
      await prepareRequest(new Request(origin + issue, { method: 'POST' }));
      await call(issue, {});
    }
    const { token, linkUrl } = await preview(id, { profileId, to, mode });
    // Automatisch verschickte Stripe-Anzahlungen werden auch automatisch gebucht, sobald Stripe sie abrechnet.
    if (mode === 'stripe-email') settings.set('delivery/auto-book/' + id, { invoiceId: id, at: now() });
    return { token, linkUrl, send: () => send({ token, confirm: true }, id) };
  }
  /** Kurze Nachricht an das eigene Postfach, z. B. bei einem Widerruf. */
  async function notifyOwner(profileId: string | null, { subject, text }: { subject: string; text: string }) {
    const { from, ...profile } = senders.get(profileId) ?? fail('Markenprofil für die Benachrichtigung fehlt.');
    const connection = await senders.transport({ from, ...profile });
    try {
      const message = { from: { name: 'Klarbuch', address: from }, to: from, subject: header(subject), text, envelope: { from, to: [from] } };
      return { accepted: !!(await connection.sendMail(message)).accepted?.length };
    } finally { connection.close?.(); }
  }

  // ---------- Automatische Zahlungsbestätigung ----------
  /** Bestätigt Stripe-Zahlungen, die nach dem Versand des Links eingegangen sind. Jede Zahlung bekommt höchstens eine E-Mail. */
  async function confirmPayments(payments: Row[] = []) {
    for (const payment of payments) {
      const { chargeId, account, invoiceId } = payment, ownEnvironment = testing ? payment.testing !== false : payment.testing === false;
      if (!ownEnvironment || !['ready', 'pending_balance', 'imported'].includes(payment.state) || !chargeId || !account) continue;
      const target: Row | null = settings.get('delivery/confirmation-target/' + invoiceId);
      if (!target || (target.excludedCharges || []).includes(chargeId)) continue;
      if (payment.paidAt && Date.parse(payment.paidAt) < Date.parse(target.enabledAt)) continue;
      if (store.sqlite.prepare('SELECT kind FROM invoices WHERE id=?').get(invoiceId)?.kind === 'final') continue;
      const id = 'confirmation-' + sha(account + ':' + chargeId), old = settings.get(outbox + id);
      if (old && (old.state !== 'pending' || (old.retryAt && Date.parse(old.retryAt) > Date.now()))) continue;
      const record: Row = old ?? {
        id, invoiceId, profileId: target.profileId, to: target.to, to2: target.to2 || '', mode: 'payment-confirmation',
        subject: (testing ? '[TEST] ' : '') + 'Zahlung bestätigt', messageId: `<${id}@klarbuch.local>`, state: 'pending', at: now(), chargeId, account,
      };
      Object.assign(record, { bcc: ARCHIVE_BCC, bccStatus: 'pending' });
      save(record);
      await confirmPayment(payment, target, record);
    }
  }
  async function confirmPayment(payment: Row, target: Row, record: Row) {
    let connection: Transport | undefined;
    try {
      const row = await invoice(payment.invoiceId), profile = senders.get(target.profileId);
      if (!profile || profile.from !== target.from) throw Error('Absenderprofil fehlt oder wurde geändert.');
      const source = path.resolve(archiveRoot, target.pdfFile), inside = inArchive(source);
      if (inside.startsWith('..') || path.isAbsolute(inside)) throw Error('PDF-Archivpfad ungültig.');
      const bytes = fs.readFileSync(source);
      if (sha(bytes) !== target.pdfHash) throw Error('Archivierter PDF-Anhang fehlt oder wurde verändert.');
      const brand = dataOf(row).brandSnapshot, paid = `${testing ? 'Testzahlung' : 'Zahlung'} über ${eur(payment.amount)}`;
      const text = paidText(brand?.invoiceDesign, profile.name, `${paid} für ${invoiceTitle(row.kind)} ${row.number}`);
      const content = emailContent({ row, profile, subject: 'Zahlung bestätigt · ' + row.number, text, confirmation: payment, testing });
      Object.assign(record, { subject: content.subject, number: row.number });
      const mime = await buildMessage(profile, record, content, [{ filename: row.number + '.pdf', bytes }], brand?.logo ?? profile.logo);
      connection = await senders.transport(profile);
      await connection.verify();
      const file = archiveFile(row, record, '.eml');
      if (!fs.existsSync(file)) writeNew(file, mime);
      const raw = fs.readFileSync(file);
      Object.assign(record, { emlPath: inArchive(file), emlHash: sha(raw), state: 'queued' });
      save(record);
      await backup('vor automatischer Zahlungsbestätigung');
      record.state = 'sending';
      save(record);
      await handOver(connection, profile.from, record, raw, {
        unknown: 'Versandergebnis unklar. Im Postfach prüfen; kein automatischer Neuversand.',
        failed: 'Mailserver hat die Zahlungsbestätigung abgelehnt. Bitte Postfach und Empfänger prüfen.',
      });
      finish(record);
      await backup('nach automatischer Zahlungsbestätigung');
    } catch {
      // Vor der Übergabe an den Mailserver darf es später noch einmal versucht werden, danach nie.
      if (!['pending', 'queued'].includes(record.state)) return;
      Object.assign(record, {
        state: 'pending', retryAt: new Date(Date.now() + 5 * 60000).toISOString(),
        error: 'Zahlungsbestätigung ausstehend: SMTP-Profil oder archivierten PDF-Anhang prüfen. Neuer Versuch in fünf Minuten.',
      });
      save(record);
    } finally { connection?.close?.(); }
  }
  function recover() {
    for (const record of settings.list(outbox)) {
      if (!['queued', 'sending'].includes(record.state)) continue;
      markFailed(record, 'unknown', 'App wurde während des Versands beendet. Bitte im Postfach prüfen. Kein automatischer erneuter Versand.');
      settings.set(record.key, record);
    }
  }

  // ---------- Schnittstelle ----------
  const paidAdvance = (row: Row | undefined) =>
    row?.number && row.kind === 'advance' && row.status !== 'cancelled' && row.direct_paid === row.total ? row : null;
  /** Schlussrechnung aus einer bezahlten Anzahlung; gibt es schon eine, kommt diese zurück. */
  async function finalDraft(id: string) {
    const rows: Row[] = await call('/api/invoices'), advance = paidAdvance(rows.find(row => row.id === id));
    if (!advance) fail('Bitte eine vollständig bezahlte und bestätigte Anzahlung wählen.');
    const draft = rows.find(row => {
      const { draftDeletedAt, sourceAdvanceId, advanceIds } = dataOf(row);
      return row.kind === 'final' && !draftDeletedAt && row.status !== 'cancelled' && (sourceAdvanceId === id || (row.number && advanceIds?.includes(id)));
    });
    if (draft) return { draft };
    const { advanceBasis, advances, historical, ...stored } = dataOf(advance);
    // Eine nachgetragene Anzahlung nennt die damaligen Absenderdaten, die Schlussrechnung braucht die heutigen.
    const old = historical ? { ...stored, ...settings.get('sender') as Partial<typeof stored> | undefined } : stored;
    // Vor dem Termin vorbereitet: Die Schlussrechnung ist für den Termin geplant und meldet sich erst dann.
    const date = old.serviceDate > today() ? old.serviceDate : today(), due = new Date(date + 'T12:00:00Z');
    due.setUTCDate(due.getUTCDate() + 14);
    const data = {
      ...old, date, dueDate: due.toISOString().slice(0, 10), advanceIds: [id], sourceAdvanceId: id,
      intro: finalIntro(old.brandSnapshot?.invoiceDesign), note: (old.profileId && senders.get(old.profileId)?.invoiceClosing) || old.note || '',
    };
    if (!advanceBasis?.items)
      return { draft: null, data: { ...data, items: [{ description: '', quantity: 1, unit: 'Paket', price: 0 }] }, needsBasis: true };
    return { draft: await call('/api/invoices', { kind: 'final', data: senders.applyBrand({ ...data, items: advanceBasis.items }) }) };
  }
  async function invoicePreview({ data: input, kind }: Row) {
    const data = senders.applyBrand(input || {}) as Row & ReturnType<typeof dataOf>;
    kind ||= 'standard';
    if (!['standard', 'advance', 'final'].includes(kind)) fail('Bitte eine gültige Rechnungsart wählen.');
    let total = 0;
    try { total = validateInvoice(data); }
    catch (e) { fail(errorInfo(e).message!); }
    data.advances = [];
    if (kind === 'final' && Array.isArray(data.advanceIds) && data.advanceIds.length) {
      const rows: Row[] = await call('/api/invoices');
      data.advances = [...new Set(data.advanceIds)].map(id => {
        const row = paidAdvance(rows.find(row => row.id === id)), advance = row && dataOf(row);
        if (!advance || advance.customer !== data.customer || advance.customerAddress !== data.customerAddress)
          return fail('Bitte die ausgewählten Anzahlungen und Empfängerdaten prüfen.');
        return { id, number: row.number, total: row.total, date: advance.date };
      });
      if (credited(data) > total) fail('Anzahlungen übersteigen den Rechnungsbetrag.');
    }
    const html = invoiceHtml({ number: null, kind, total, data: JSON.stringify(data) });
    return { html: html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '') };
  }
  async function sendFromDialog(id: string, input: Row) {
    const record = settings.get(outbox + input.token);
    if (record?.invoiceId !== id) fail('Die Vorschau gehört zu einer anderen Rechnung.', 409);
    const recent = record.state === 'prepared' && input.resend !== true ? recentDelivery(id, record.documentKind, record.id) : undefined;
    if (!recent) return json(await send(input));
    const duplicate = duplicateInfo(recent)!, at = new Date(duplicate.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
    const error = recent.state === 'sent'
      ? `Diese Rechnung wurde am ${at} schon an ${duplicate.to} gesendet. Es wurde nichts erneut verschickt.`
      : 'Für diese Rechnung läuft schon ein Versand oder sein Ergebnis ist unklar. Es wurde nichts erneut verschickt. Bitte den Versandverlauf prüfen.';
    return json({ error, duplicate }, 409);
  }
  const history = (id: string) =>
    settings.list(outbox).filter(r => r.invoiceId === id && r.state !== 'prepared').sort((a, b) => b.at.localeCompare(a.at));

  async function route(request: Request) {
    const handled = await senders.route(request);
    if (handled) return handled;
    const { pathname } = new URL(request.url), get = request.method === 'GET', post = request.method === 'POST';
    const match = pathname.match(/^\/api\/local\/invoices\/([^/]+)\/(e-invoice|final-draft|delivery\/(?:preview|send|history))$/);
    const id = match ? decodeURIComponent(match[1]) : '', action = pathname === '/api/local/invoice-preview' ? 'invoice-preview' : match?.[2];
    if (!action) return null;
    if (action === 'e-invoice') return get ? eInvoice(id) : null;
    if (!checkOrigin(request)) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (action === 'delivery/history' && get) return json({ history: history(id) });
    if (!post) fail('Unbekannte Versandfunktion.', 404);
    if (action === 'final-draft') return json(await finalDraft(id));
    if (action === 'invoice-preview') return json(await invoicePreview(await request.json()));
    if (action === 'delivery/preview') return json(await preview(id, await request.json()));
    if (action === 'delivery/send') return sendFromDialog(id, await request.json());
    return fail('Unbekannte Versandfunktion.', 404);
  }
  return { route, prepareRequest, recover, profiles: senders.profiles, confirmPayments, previewContract, send, autoSend, notifyOwner };
}
