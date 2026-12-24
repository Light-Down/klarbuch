// PDFs zu ausgestellten Rechnungen: Zahlungsübersicht und die Darstellungskorrektur für Logos.
// Neue Fassungen ersetzen nie die ausgestellte PDF und ändern weder Rechnung noch Buchhaltung.
import fs from 'node:fs';
import path from 'node:path';
import { checkOrigin, fail, json, now, uuid } from '../app/common.ts';
import { invoiceIdentity as identity } from '../store/archive.ts';
import { copyExact, fileSha } from '../store/files.ts';
import { PDF_RENDERER_VERSION, renderPdf } from '../store/pdf.ts';
import { settingsStore } from '../store/secrets.ts';
import { readJson, safeName, sha, type Row, type Store } from '../store/storage.ts';
import { dataOf } from './format.ts';
import { invoiceHtml } from './html.ts';
import { decorateInvoice } from './invoices.ts';
import { paymentStatementHtml } from './payment-statement.ts';
import { inTransaction, writePdf } from './persist.ts';

interface Options {
  store: Store; environment?: unknown; archiveRoot: string; tempRoot: string; originalPath(row: Row): string;
  reconcile(): Promise<unknown>; backup(reason: string): Promise<unknown>;
}
export function createInvoicePdf({ store, archiveRoot, tempRoot, originalPath, reconcile, backup }: Options) {
  const settings = settingsStore(store), prefix = 'delivery/pdf-display/';
  const issued = (name: string) => path.join(store.state, 'issued', name);
  const archive = (row: Row, folder: string, name: string) =>
    path.join(archiveRoot, dataOf(row).date.slice(0, 4), 'Rechnungen', folder, safeName(row.number) + '_' + name);
  function rowFor(id: string): Row {
    const row = store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
    return row?.number ? row : fail('Bitte eine ausgestellte Rechnung wählen.');
  }

  /** Zahlungen der verrechneten Anzahlungen. Nur vollständig bezahlte Schlussrechnungen bekommen eine Bestätigung. */
  async function advancePayments(row: Row) {
    if (row.kind !== 'final' || row.remaining !== 0 || row.paid_amount <= 0)
      fail('Eine Zahlungsbestätigung ist erst nach vollständiger Zahlung der Schlussrechnung verfügbar.', 409);
    const payments: Row[] = [];
    for (const advance of dataOf(row).advances || []) {
      const current = await decorateInvoice(store.DB, rowFor(advance.id));
      if (current.status === 'cancelled' || current.direct_paid !== advance.total)
        fail('Der Zahlungsstand einer verrechneten Anzahlung wurde geändert. Bitte Rechnung prüfen.', 409);
      payments.push(...current.payments.map(payment => ({ ...payment, number: advance.number })));
    }
    return payments;
  }
  async function statement(input: string | Row, confirmation = false) {
    const raw = rowFor(typeof input === 'string' ? input : input.id);
    if (raw.status === 'cancelled' || raw.kind === 'cancellation') fail('Für stornierte Rechnungen wird keine Zahlungsaufforderung erstellt.');
    const row = await decorateInvoice(store.DB, raw), { paid_amount: paid, remaining, payments } = row;
    const confirmedAdvances = confirmation ? await advancePayments(row) : null;
    const fingerprint = sha(JSON.stringify({
      statementVersion: confirmation ? 4 : 2, identity: identity(raw), version: raw.version, paid, remaining, payments,
      ...(confirmedAdvances && { confirmedAdvances }),
    }));
    const short = fingerprint.slice(0, 20) + '.pdf', file = issued('payment_statement_' + safeName(row.id) + '_' + short), meta = file + '.json';
    let bytes: Buffer;
    if (fs.existsSync(file)) {
      const saved = fs.existsSync(meta) && readJson(meta);
      bytes = fs.readFileSync(file);
      if (!saved || saved.fingerprint !== fingerprint || sha(bytes) !== saved.sha256) fail('Die gespeicherte Zahlungsübersicht konnte nicht geprüft werden.');
    } else {
      const created = now();
      bytes = await renderPdf(paymentStatementHtml(row, created, confirmedAdvances), tempRoot);
      writePdf(file, bytes, { fingerprint, sha256: sha(bytes), created, invoiceId: row.id, number: row.number, paid, remaining });
      copyExact(file, archive(row, 'Zahlungsuebersichten', short));
      await backup('nach Erstellung einer Zahlungsübersicht');
    }
    const filename = (confirmation ? 'Zahlungsbestaetigung-' : 'Zahlungsuebersicht-') + row.number + '.pdf';
    return { bytes, filename, fingerprint, remaining, sha256: sha(bytes) };
  }

  /** Die PDF, die gilt: das Original oder seine geprüfte Darstellungskorrektur. */
  function current(row: Row) {
    const record = settings.get(prefix + row.id);
    if (!record) return originalPath(row);
    if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(record.file) || record.identity !== identity(row)) fail('Die PDF-Darstellung stimmt nicht mit der Rechnung überein.');
    const file = issued(record.file);
    if (!fs.existsSync(file) || fileSha(file) !== record.sha256 || fileSha(originalPath(row)) !== record.originalHash)
      fail('Die gespeicherte PDF-Darstellung wurde verändert oder fehlt.');
    return file;
  }
  function status(row: Row) {
    const meta = originalPath(row) + '.json', record = settings.get(prefix + row.id);
    const version = record ? record.rendererVersion : (fs.existsSync(meta) && readJson(meta).rendererVersion) || 1;
    return {
      corrected: !!record, repairAvailable: !!dataOf(row).brandSnapshot?.logo && version < PDF_RENDERER_VERSION,
      url: '/invoice/' + encodeURIComponent(row.id),
    };
  }
  async function repair(row: Row) {
    await reconcile();
    if (settings.get(prefix + row.id)?.rendererVersion >= PDF_RENDERER_VERSION) {
      current(row);
      return status(row);
    }
    if (!status(row).repairAvailable) fail('Diese Rechnung benötigt keine Logo-Darstellungskorrektur.');
    await backup('vor PDF-Darstellungskorrektur');
    const bytes = await renderPdf(invoiceHtml(row), tempRoot), file = safeName(row.id) + '_logo_' + uuid() + '.pdf';
    const record = {
      invoiceId: row.id, file, identity: identity(row), sha256: sha(bytes), originalHash: fileSha(originalPath(row)),
      rendererVersion: PDF_RENDERER_VERSION, created: now(),
    };
    writePdf(issued(file), bytes, record);
    inTransaction(store.sqlite, () => {
      settings.set(prefix + row.id, record);
      settings.audit('invoice_pdf_display', row.id, 'logo_render_fix', record);
    });
    await reconcileCopies();
    await backup('nach PDF-Darstellungskorrektur');
    return status(row);
  }
  async function reconcileCopies() {
    for (const record of settings.list(prefix)) {
      const row = rowFor(record.invoiceId), file = current(row), copy = archive(row, 'Darstellungen', record.file);
      if (!fs.existsSync(copy)) copyExact(file, copy);
      else if (fileSha(copy) !== record.sha256) fail('Die archivierte PDF-Darstellung wurde verändert.');
    }
  }

  async function route(request: Request) {
    const match = new URL(request.url).pathname.match(/^\/api\/local\/invoices\/([^/]+)\/(payment-statement|payment-confirmation|pdf-display)$/);
    if (!match) return null;
    const id = decodeURIComponent(match[1]), action = match[2];
    if (action !== 'pdf-display') {
      if (request.method !== 'GET') fail('Bitte die Zahlungsübersicht über die PDF-Aktion öffnen.', 405);
      const { bytes, filename } = await statement(id, action === 'payment-confirmation');
      const headers = { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'no-store' };
      return new Response(new Uint8Array(bytes), { headers });
    }
    const row = rowFor(id);
    if (request.method === 'GET') return json(status(row));
    if (request.method !== 'POST') fail('Unbekannte PDF-Funktion.', 404);
    if (!checkOrigin(request)) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    return json(await repair(row));
  }
  return { current, statement, route, reconcileCopies };
}
