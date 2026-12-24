// Belege mit KI einlesen: Hilfsfunktionen, Schlüssel, Hochladen, Prüfen, Buchen und die Belegsammlung mit Namen.
// Ohne echten Schlüssel und ohne Netz, die Antwort der KI ist nachgebaut.
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { bookingFor, CATEGORIES, detectType, draftFrom, EXTRACTION_SCHEMA, friendlyError, missingFor, normalizeExtraction, validateDraft } from '../server/receipts/receipt-ai.ts';
import { berlinDate } from '../server/store/storage.ts';
import { formData, klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const date = berlinDate(), year = date.slice(0, 4), base = '/api/local/receipt-ai', calls = [];
let answer;
const extractorFactory = ({ apiKey, model }) => async input => {
  calls.push({ apiKey, model, ...input });
  if (answer instanceof Error) throw answer;
  return { result: answer, model, usage: { input: 1200, output: 150 } };
};
const { api, send, services, store, db, settings, origin, close } = klarbuch({ name: 'receipt-ai', receiptAiOptions: { vault: memoryVault(), extractorFactory } });
services.structure(year);

const local = (path, body) => api(base + path, body), drafts = async () => (await local('')).drafts;
const fileForm = (name, content, type) => formData({}, new File([content], name, { type }));
const upload = async (name, result) => { answer = result; return (await local('/upload', fileForm(name, `%PDF-1.4\n% ${name}\n%%EOF`, 'application/pdf'))).id; };
/** Wartet, bis alles gelesen ist, und liefert einen Entwurf. */
const settled = async id => { await services.receiptAi.settled(); return (await drafts()).find(draft => draft.id === id); };
const retry = async (id, result) => { answer = result; await local(`/${id}/retry`, {}); return settled(id); };
const apiError = (status, type, message) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, new Headers());
const withoutOrigin = path => services.route(new Request(origin + path, { method: 'POST', body: '{}' }));
const hostinger = {
  is_receipt: true, direction: 'expense', document_type: 'Rechnung', vendor: 'Hostinger', invoice_number: 'HC-123', invoice_date: date, currency: 'EUR',
  gross_total: 14.27, net_total: 11.99, vat_total: 2.28, vat_rate: 19, description: 'Hostinger Webhosting', category: 'Software & Abos',
  business_share: 100, share_reason: 'Website', confidence: 'hoch', hints: '',
};
const mobilfix = { ...hostinger, vendor: 'mobilfix', invoice_number: 'F-9', gross_total: 15, description: 'mobilfix Mobilfunk', category: 'Büro & Telefon', business_share: 50 };
const holiday = { ...hostinger, is_receipt: false, vendor: 'Urlaubsfoto', gross_total: 0, description: '' };

try {
  // Reine Hilfsfunktionen
  assert.equal(EXTRACTION_SCHEMA.additionalProperties, false);
  assert.deepEqual([...EXTRACTION_SCHEMA.required].sort(), Object.keys(EXTRACTION_SCHEMA.properties).sort());
  const { share, category, invoiceDate, gross } = normalizeExtraction({ ...hostinger, business_share: 180, category: 'Erfunden', invoice_date: '2026-13-45', gross_total: '14.27' });
  assert.deepEqual([share, category, invoiceDate, gross], [100, 'Sonstiges', '', 1427]);
  const phone = draftFrom(normalizeExtraction(mobilfix), 'f.pdf');
  assert.equal(bookingFor(phone).amount, 750);
  assert.match(bookingFor(phone).note, /Brutto 15,00 €, davon 50 % geschäftlich/);
  assert.equal(draftFrom(normalizeExtraction({ ...hostinger, currency: 'USD' }), 'x.pdf').gross, 0, 'Fremdwährung wird nicht als Euro übernommen');
  assert.deepEqual(missingFor({ ...phone, date: '', gross: 0 }), ['Datum', 'Betrag in Euro']);
  assert.deepEqual(missingFor({ ...phone, share: 0 }), ['Privat (0 %), wird nicht gebucht']);
  assert.throws(() => validateDraft({ ...phone, date: '2999-01-01' }, date), /Zukunft/);
  assert.throws(() => validateDraft({ ...phone, share: 101 }), /Anteil/);
  assert.deepEqual([['a.pdf', '%PDF-1.7'], ['a.pdf', '<html>'], ['a.heic', 'xx']].map(([name, bytes]) => detectType(name, Buffer.from(bytes))), ['application/pdf', null, null]);
  assert.ok(CATEGORIES.includes('Software & Abos'));

  // Ohne Schlüssel: Einrichtung nötig, Upload abgelehnt
  const { configured, model } = await local('');
  assert.deepEqual([configured, model], [false, 'claude-sonnet-5-5']);
  await assert.rejects(upload('a.pdf', hostinger), /API-Schlüssel/);
  await assert.rejects(local('/settings', { apiKey: 'falsch' }), /sk-ant-/);
  await assert.rejects(local('/settings', { model: 'gpt-4o' }), /Unbekanntes Modell/);
  await assert.rejects(withoutOrigin(base + '/settings'), /akzeptiert/);
  await local('/settings', { apiKey: 'sk-ant-api03-' + 'x'.repeat(40), model: 'claude-haiku-5-5' });
  const state = await local(''), only = await local('/settings');
  assert.deepEqual(Object.keys(only), ['configured', 'keySource', 'model', 'models']);
  for (const shown of [state, only]) {
    assert.deepEqual([shown.configured, shown.keySource, shown.model], [true, 'gespeichert', 'claude-haiku-5-5']);
    assert.ok(!JSON.stringify(shown).includes('xxxxxxxx'), 'Schlüssel geht nie an den Browser');
  }

  // Hochladen und auslesen
  await assert.rejects(local('/upload', fileForm('a.pdf', 'nur text')), /PDF, JPG, PNG/);
  const first = await upload('hostinger.pdf', hostinger);
  let draft = await settled(first);
  assert.deepEqual([draft.status, draft.draft.gross, draft.booking.amount, draft.missing], ['ready', 1427, 1427, []]);
  assert.deepEqual([calls.at(-1).model, calls.at(-1).contentType, calls.at(-1).apiKey.slice(0, 7)], ['claude-haiku-5-5', 'application/pdf', 'sk-ant-']);
  assert.equal((await send(`${base}/${first}/file`)).headers.get('Content-Type'), 'application/pdf');
  const second = await upload('mobilfix.pdf', mobilfix);
  await settled(second);

  // Fehler beim Auslesen wird angezeigt und lässt sich wiederholen
  const third = await upload('defekt.pdf', Object.assign(new Error('kaputt'), { status: 502 }));
  draft = await settled(third);
  assert.equal(draft.status, 'error');
  assert.match(draft.error, /kaputt/);
  // Technische Meldungen der KI kommen nie auf Englisch an
  for (const [status, type, message, expected] of [
    [400, 'invalid_request_error', 'messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.', /konnte die Datei nicht lesen/],
    [400, 'invalid_request_error', 'The PDF specified is password protected.', /Passwort/],
    [400, 'invalid_request_error', 'image exceeds 5 MB maximum', /zu groß/],
    [400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.', /Guthaben/],
    [413, 'request_too_large', 'Request exceeds the maximum size', /zu groß/],
    [401, 'authentication_error', 'invalid x-api-key', /Schlüssel wurde abgelehnt/],
    [404, 'not_found_error', 'model: claude-x', /Fehler \(404\)/],
    [429, 'rate_limit_error', 'Number of requests', /Zu viele Anfragen/],
    [529, 'overloaded_error', 'Overloaded', /überlastet/],
  ]) {
    const text = friendlyError(apiError(status, type, message));
    assert.match(text, expected);
    assert.ok(!text.includes(type) && !text.includes(message) && !/request_id|\{/.test(text), text);
  }
  assert.equal((await retry(third, apiError(400, 'invalid_request_error', 'Could not process image'))).error,
    'Die KI konnte die Datei nicht lesen. Bitte ein klares Foto oder eine andere PDF-Datei nehmen oder von Hand buchen.');
  draft = await retry(third, holiday);
  assert.equal(draft.status, 'ready');
  assert.match(draft.error, /nicht wie ein Beleg/);
  assert.ok(draft.missing.includes('Betrag in Euro'));

  // Doppelter Upload wird erkannt, Bearbeiten mit Versionsschutz
  const twice = await upload('hostinger.pdf', hostinger);
  assert.match((await settled(twice)).duplicates.join(' '), /schon einmal hochgeladen/);
  draft = await settled(second);
  await assert.rejects(local(`/${second}/update`, { version: draft.version - 1, draft: draft.draft }), /inzwischen geändert/);
  assert.equal((await local(`/${second}/update`, { version: draft.version, draft: { ...draft.draft, share: 40 } })).booking.amount, 600);

  // Unvollständige Entwürfe werden nicht gebucht, vollständige schon, und jeder nur einmal
  const result = await local('/accept', { ids: [first, second, third] });
  assert.deepEqual([result.booked, result.errors.length], [2, 1]);
  assert.match(result.errors[0], /Betrag in Euro/);
  const entries = await api('/api/entries'), [host, mobile] = ['Hostinger Webhosting', 'mobilfix Mobilfunk'].map(text => entries.find(entry => entry.description === text));
  assert.deepEqual([host.amount, host.category, host.file_name, mobile.amount], [1427, 'Software & Abos', 'hostinger.pdf', 600]);
  assert.match(host.note, /KI-Beleg · Hostinger · Nr\. HC-123/);
  assert.match(mobile.note, /davon 40 % geschäftlich/);
  assert.match((await api('/api/file/' + encodeURIComponent(host.id))).toString(), /hostinger\.pdf/);
  assert.match((await local('/accept', { ids: [first] })).errors[0], /schon erledigt/);
  assert.match((await settled(twice)).duplicates.join(' '), /Ähnliche Buchung vorhanden: Hostinger Webhosting/);

  // Verwerfen löscht die Datei
  await local(`/${twice}/discard`, {});
  assert.equal(await settled(twice), undefined);
  await assert.rejects(local(`/${twice}/file`), /nicht gefunden/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM receipt_drafts WHERE file IS NOT NULL AND status IN ('accepted','discarded')").get().n, 0);

  // Belegsammlung: Namen aus eigenen Daten, Vertrag über contract-sync, KI für Unklares, Umbenennen
  const library = () => api('/api/local/receipts/library?year=' + year), hostNamed = async () => (await library()).receipts.find(item => item.id === host.id);
  const document = db.prepare("INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES (?,?,?,?,'application/pdf',?)");
  document.run('website-contract-abc', 'Vertrag-MM-20261106-7A513E71-V1.pdf', 'contract', 'receipts/c-abc', date + 'T10:00:00Z');
  document.run('doc-scan', '2026-12-09_1591429365-export.pdf', 'Beleg', 'receipts/scan-1', date + 'T11:00:00Z');
  settings.set('contract-sync/contract/abc', { documentId: 'website-contract-abc', customer: 'Anton Muster' });
  await store.BUCKET.put('receipts/scan-1', Buffer.from('%PDF-1.4\n%%EOF'), { httpMetadata: { contentType: 'application/pdf' } });
  answer = { ...hostinger, vendor: 'Seobility', description: 'SEO-Tool Premium Abo' };
  let shown = await library();
  const contract = shown.documents.find(item => item.id === 'website-contract-abc');
  assert.deepEqual([contract.title, contract.kind, contract.date, contract.clear], ['Anton Muster', 'Vertrag', '2026-11-06', true]);
  const named = await hostNamed();
  assert.deepEqual([named.title, named.party], ['Hostinger', 'Hostinger Webhosting']);
  assert.ok(shown.missing.every(item => item.title !== 'Hostinger Webhosting'));
  for (let i = 0; i < 50 && (shown = await library()).naming; i++) await new Promise(next => setTimeout(next, 10));
  const scan = shown.documents.find(item => item.id === 'doc-scan');
  assert.deepEqual([scan.title, scan.origin, scan.party], ['Seobility', 'ki', 'SEO-Tool Premium Abo']);
  assert.equal(calls.filter(call => call.fileName === '2026-12-09_1591429365-export.pdf').length, 1, 'jede Datei wird nur einmal benannt');
  await assert.rejects(withoutOrigin('/api/local/receipts/document/doc-scan/name'), /akzeptiert/);
  const rename = (id, name) => api(`/api/local/receipts/entry/${encodeURIComponent(id)}/name`, name);
  await rename(host.id, { title: 'Hostinger Website', party: 'Website-Hosting', kind: 'Rechnung' });
  const { title, origin: from } = await hostNamed();
  assert.deepEqual([title, from], ['Hostinger Website', 'hand']);
  await rename(host.id, { title: '' });
  assert.equal((await hostNamed()).title, 'Hostinger');
  await assert.rejects(rename('gibtsnicht', { title: 'a' }), /nicht gefunden/);
  console.log('PASS: Belege einlesen, prüfen, buchen, verwerfen und benennen');
} finally {
  await services.receiptAi.settled();
  close();
}
