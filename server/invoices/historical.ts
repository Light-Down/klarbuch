// Nachtrag einer früheren Rechnung, deren Original fehlt: ausdrücklich eine Rekonstruktion, nie eine neue Ausstellung oder ein Versand.
import fs from 'node:fs';
import path from 'node:path';
import { checkOrigin, errorInfo, fail, json, now, today, uuid, validDate } from '../app/common.ts';
import { invoiceIdentity } from '../store/archive.ts';
import { PDF_RENDERER_VERSION, renderPdf } from '../store/pdf.ts';
import { settingsStore } from '../store/secrets.ts';
import { currentDb, sha, type Row, type Store } from '../store/storage.ts';
import { invoiceHtml, validateInvoice } from './html.ts';
import { decorateInvoice } from './invoices.ts';
import { insertSql, inTransaction, writePdf } from './persist.ts';

interface Options {
  store: Store; environment?: unknown; tempRoot: string;
  reconcile(): Promise<unknown>; render?(html: string, workDir: string): Promise<Uint8Array>;
}
export function createHistorical({ store, tempRoot, reconcile, render = renderPdf }: Options) {
  const settings = settingsStore(store);
  const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
  const past = (value: unknown) => validDate(value) && value <= today();

  /** Prüft die Angaben und stellt Rechnung, Zahlung und Einnahme zusammen, ohne etwas zu speichern. */
  function build(input: Row) {
    const db = currentDb(store);
    if ((input.preview !== true && input.confirmed !== true) || input.kleinunternehmer !== true)
      fail('Bitte bekannte Angaben und die damalige Kleinunternehmerregelung bestätigen.');
    if (!text(input.number, 100) || /[\x00-\x1f]/.test(input.number))
      fail('Bitte die ursprüngliche Rechnungsnummer angeben. Bei unbekannter Nummer zuerst die Unterlagen prüfen.');
    const number = input.number.trim(), { paymentDate } = input;
    if (db.prepare('SELECT id FROM invoices WHERE lower(number)=lower(?)').get(number))
      fail('Diese Rechnungsnummer ist bereits vorhanden. Bitte die bestehende Rechnung verwenden.', 409);
    if (!text(input.reference, 500) || !text(input.evidence, 1500)) fail('Bitte ursprünglichen Verwendungszweck und Herkunft der Angaben eintragen.');
    if (!input.data || typeof input.data !== 'object' || Array.isArray(input.data)) fail('Rechnungsdaten fehlen.');
    const { historical, brandSnapshot, advanceBasis, advances, advanceIds, sourceAdvanceId, plan, ...given } = input.data, data = structuredClone(given);
    // Eine Anzahlung kennt den ganzen Auftrag, damit die Schlussrechnung sie später abziehen kann. Ihr Termin darf noch kommen.
    const kind = input.kind === 'advance' ? 'advance' : 'standard';
    if (kind === 'advance') {
      if (!Array.isArray(advanceBasis?.items)) fail('Bitte den Preis des ganzen Auftrags angeben.');
      data.advanceBasis = structuredClone(advanceBasis);
    }
    let total = 0;
    try { total = validateInvoice(data, true); }
    catch (e) { fail(errorInfo(e).message!); }
    if (kind === 'advance' ? !validDate(data.serviceDate) : !past(data.serviceDate)) fail('Bitte das Leistungsdatum prüfen. Nur bei einer Anzahlung darf es noch kommen.');
    if (![data.date, paymentDate].every(past)) fail('Bitte tatsächliche Rechnungs- und Zahlungsdaten bis heute angeben.');
    const profile = data.profileId && settings.get('delivery/profile/' + data.profileId);
    if (data.profileId && !profile) fail('Das Markenprofil ist nicht vorhanden.');
    if (profile) data.brandSnapshot = {
      name: profile.name, color: profile.color, logo: profile.logo || '', invoiceDesign: profile.invoiceDesign || 'classic',
    };
    let existing: Row | undefined;
    if (input.entryId) {
      existing = db.prepare('SELECT * FROM entries WHERE id=?').get(input.entryId);
      if (!existing || existing.archived || existing.type !== 'income' || existing.classification !== 'operating' || existing.turnover !== 1
        || existing.amount !== total || existing.date !== paymentDate || existing.file_key?.startsWith('invoice:')
        || db.prepare('SELECT id FROM payments WHERE entry_id=?').get(existing.id))
        fail('Die vorhandene Einnahme muss unzugeordnet sein und mit Datum und Betrag übereinstimmen.', 409);
    } else if (input.newIncomeConfirmed !== true) fail('Bitte bestätigen, dass diese Einnahme noch nicht gebucht wurde.');
    else if (db.prepare("SELECT id FROM entries WHERE archived=0 AND type='income' AND amount=? AND date=?").get(total, paymentDate))
      fail('Eine Einnahme mit gleichem Datum und Betrag existiert bereits. Bitte sie prüfen und zuordnen.', 409);

    const id = uuid(), pid = uuid(), created = now(), entryId: string = existing?.id || 'payment:' + pid;
    const reference = input.reference.trim(), evidence = input.evidence.trim();
    data.historical = { reconstructedAt: created, originalMissing: true, reference, evidence, paymentDate, entryId };
    const row = {
      id, number, data: JSON.stringify(data), total, status: 'paid', paid_date: paymentDate, created, kind, parent_id: null, version: 1,
    };
    const payment = { id: pid, invoice_id: id, date: paymentDate, amount: total, kind: 'receipt', entry_id: entryId, created };
    const entry = existing ? null : {
      id: entryId, date: paymentDate, description: 'Nachgetragene Zahlung ' + number + ' · ' + data.customer, type: 'income', amount: total,
      category: 'Dienstleistungen', note: 'Verwendungszweck: ' + reference + '\nNachweis: ' + evidence, file_key: 'invoice:' + id,
      file_name: number + '.pdf', created, classification: 'operating', turnover: 1, version: 1, archived: 0,
    };
    return { row, payment, entry };
  }

  async function route(request: Request) {
    if (new URL(request.url).pathname !== '/api/local/historical-invoices') return null;
    if (request.method !== 'POST' || !checkOrigin(request)) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const db = currentDb(store), input: Row = await request.json(), key = input.idempotencyKey;
    if (typeof key !== 'string' || !/^[-a-zA-Z0-9]{10,80}$/.test(key)) fail('Bitte das Formular neu öffnen.');
    const requestKey = 'historical/request/' + key, old = settings.get(requestKey);
    const fingerprint = sha(JSON.stringify({ ...input, idempotencyKey: undefined, preview: undefined }));
    if (old) {
      if (old.fingerprint !== fingerprint) fail('Diese Übernahme wurde bereits mit anderen Angaben gespeichert.', 409);
      await reconcile();
      return json(await decorateInvoice(store.DB, db.prepare('SELECT * FROM invoices WHERE id=?').get(old.invoiceId)!));
    }
    const { row, payment, entry } = build(input), html = invoiceHtml(row);
    if (input.preview === true) return json({ html, total: row.total });
    // Scheitert die PDF, darf weder Rechnung noch Zahlung noch Einnahme übrig bleiben.
    const bytes = await render(html, tempRoot), file = path.join(store.state, 'issued', row.id + '.pdf');
    const insert = (table: string, values: Row) => db.prepare(insertSql(table, values)).run(...Object.values(values));
    try {
      inTransaction(db, () => {
        writePdf(file, bytes, { identity: invoiceIdentity(row), sha256: sha(bytes), rendererVersion: PDF_RENDERER_VERSION, created: row.created });
        insert('invoices', row);
        if (entry) insert('entries', entry);
        insert('payments', payment);
        settings.audit('invoice', row.id, 'historical_reconstruction', row);
        settings.audit('payment', payment.id, 'historical_receipt', payment);
        if (entry) settings.audit('entry', entry.id, 'historical_income', entry);
        settings.set(requestKey, { invoiceId: row.id, fingerprint, at: row.created });
      });
    } catch (e) {
      for (const path of [file, file + '.json']) fs.rmSync(path, { force: true });
      throw e;
    }
    await reconcile();
    return json(await decorateInvoice(store.DB, row));
  }
  return { route };
}
