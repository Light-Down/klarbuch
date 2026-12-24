// Buchungen, Rechnungen, Anlagen, Steuergrenzen und Monatsbericht über die echten Aufrufe der App.
import assert from 'node:assert/strict';
import { depreciation } from '../server/books/assets.ts';
import worker from '../server/app/worker.ts';
import { entryForm, formData, invoiceData, klarbuch, request } from './fixtures/klarbuch.mjs';

const { api, send, close, db, store, origin } = klarbuch({ name: 'finance-flows' });
const uuid = () => crypto.randomUUID(),
  pdf = (text, name) => new File(['%PDF-1.7 ' + text], name, { type: 'application/pdf' });
const xmlFile = (text, name) => new File([text], name, { type: 'application/xml' });
/** Der Aufruf muss mit genau diesem Status scheitern. */
const refused = async (status, path, body, options) => assert.equal((await send(path, body, options)).status, status, path);
const base = { date: '2026-09-10', description: 'Ausgabe', amount: '15.50', category: 'Software', turnover: 0 };
/** Rechnung als HTML. Die Dienste davor liefern unter derselben Adresse das PDF. */
const invoicePage = async id => (await worker.fetch(request(origin + '/invoice/' + id), store)).text();
const save = (values, file) => api('/api/entries', entryForm({ ...base, ...values }, file));
const remove = (path, reason) => api(path, { reason }, { method: 'DELETE' });
const invoice = (id, action, body = {}) => api('/api/invoices/' + id + '/' + action, body);
const draft = (kind, values) => api('/api/invoices', { kind, data: invoiceData(values) });
const item = (description, price) => [{ description, quantity: 1, unit: 'Pauschale', price }];
const count = table => db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;

// Buchung: Korrektur nur mit Grund und aktuellem Stand, Belege und stornierte Buchung bleiben erhalten.
let entry = await save({}, pdf('original', 'a.pdf'));
assert.equal(entry.amount, 1550);
const originalFile = entry.file_key;
await refused(400, '/api/entries', entryForm({ ...base, id: entry.id, version: entry.version, amount: 20 }));
entry = await save({ id: entry.id, version: entry.version, amount: 20, reason: 'Beleg korrigiert' }, pdf('corrected', 'b.pdf'));
assert.equal(entry.version, 2);
assert.ok(await store.BUCKET.head(originalFile));
await refused(409, '/api/entries', entryForm({ ...base, id: entry.id, version: 1, reason: 'stale' }));
await remove('/api/entries/' + entry.id, 'Doppelt erfasst');
assert.equal((await api('/api/entries')).length, 0);
assert.equal(db.prepare('SELECT archived FROM entries WHERE id=?').get(entry.id).archived, 1);
assert.ok(await store.BUCKET.head(entry.file_key));
assert.equal((await send('/api/file/' + entry.id)).status, 200);
await refused(403, '/api/entries', entryForm(base), { headers: { Origin: 'https://evil.local' } });
await save({ type: 'income', amount: 100, classification: 'private', turnover: 1 });

// Anzahlung: Teilzahlung, gleicher Schlüssel bucht nur einmal, keine Überzahlung.
const september = { date: '2026-09-01', serviceDate: '2026-09-01', dueDate: '2026-09-30', items: item('Shooting', 15000) };
let advance = await draft('advance', september);
advance = await invoice(advance.id, 'issue');
assert.ok(advance.number);
await refused(409, '/api/invoices', { id: advance.id, data: invoiceData(september) });
const pay = { date: '2026-09-10', amount: 5000, idempotencyKey: uuid() };
advance = await invoice(advance.id, 'pay', pay);
assert.deepEqual([advance.remaining, advance.status], [10000, 'partial']);
await invoice(advance.id, 'pay', pay);
assert.equal(count('payments'), 1);
await refused(400, '/api/invoices/' + advance.id + '/pay', { ...pay, amount: 10001, idempotencyKey: uuid() });
advance = await invoice(advance.id, 'pay', { ...pay, amount: 10000, idempotencyKey: uuid() });
assert.equal(advance.status, 'paid');

// Schlussrechnung zieht die Anzahlung genau einmal ab.
const finalData = { ...september, items: item('Gesamtes Shooting', 50000), advanceIds: [advance.id] };
let final = await draft('final', finalData);
final = await invoice(final.id, 'issue');
assert.deepEqual([final.paid_amount, final.remaining], [15000, 35000]);
const html = await invoicePage(final.id);
for (const text of ['Schlussrechnung', 'Restbetrag', advance.number]) assert.ok(html.includes(text), text);
await refused(400, '/api/invoices', { data: invoiceData(finalData), kind: 'final' });
await refused(400, '/api/invoices/' + advance.id + '/refund', { ...pay, amount: 1000, idempotencyKey: uuid() });

// Zahlung zurücknehmen, stornieren, erstatten, ersetzen.
const finalPay = { ...pay, amount: 35000, idempotencyKey: uuid() };
final = await invoice(final.id, 'pay', finalPay);
assert.equal(final.status, 'paid');
const income = (await api('/api/entries')).filter(row => row.classification !== 'private' && row.type === 'income');
assert.equal(
  income.reduce((sum, row) => sum + row.amount, 0),
  50000,
);
await api('/api/payments/' + finalPay.idempotencyKey + '/void', { reason: 'Falscher Zahlungseingang' });
final = (await api('/api/invoices')).find(row => row.id === final.id);
assert.equal(final.remaining, 35000);
final = await invoice(final.id, 'pay', { ...finalPay, idempotencyKey: uuid() });
const { original, cancellation } = await invoice(final.id, 'cancel', { date: '2026-09-15', reason: 'Auftrag storniert' });
assert.deepEqual([original.status, cancellation.total], ['cancelled', -50000]);
assert.ok((await invoicePage(cancellation.id)).includes('Stornorechnung'));
assert.equal((await invoice(final.id, 'refund', { date: '2026-09-20', amount: 35000, idempotencyKey: uuid() })).direct_paid, 0);
const replacement = await invoice(final.id, 'replacement');
assert.deepEqual([replacement.parent_id, replacement.status], [final.id, 'draft']);

// E-Rechnung: das Original kommt unverändert zurück, fremde Entitäten werden abgewiesen.
const xml = '<?xml version="1.0"?><Invoice xmlns="urn:test"><ID>123</ID></Invoice>';
const doc = await api('/api/documents', formData({ kind: 'E-Rechnung' }, xmlFile(xml, 'rechnung.xml'))),
  stored = await send('/api/documents/' + doc.id);
assert.equal(await stored.text(), xml);
assert.ok(stored.headers.get('Content-Disposition').startsWith('attachment'));
const evil = '<!DOCTYPE Invoice [<!ENTITY x SYSTEM "file:///etc/passwd">]><Invoice/>';
await refused(400, '/api/documents', formData({ kind: 'E-Rechnung' }, xmlFile(evil, 'bad.xml')));

// Anlage: Abschreibung auf den Cent, Buchung hängt an der Anlage.
const camera = { name: 'Kamera', date: '2026-09-01', cost: 300000, business_percent: 80, years: 5, method: 'linear', note: '' };
let asset = await api('/api/assets', camera);
assert.equal((await api('/api/entries')).find(row => row.id === asset.entry_id).classification, 'asset');
const byYear = Array.from({ length: 7 }, (_, index) => depreciation(asset, 2026 + index));
assert.deepEqual([byYear[0], byYear[1], byYear.reduce((sum, cent) => sum + cent, 0)], [16000, 48000, 240000]);
await refused(409, '/api/entries/' + asset.entry_id, { reason: 'test' }, { method: 'DELETE' });
asset = await api('/api/assets', { ...asset, cost: 350000, reason: 'Kosten berichtigt' });
assert.equal(db.prepare('SELECT amount FROM entries WHERE id=?').get(asset.entry_id).amount, 350000);

// Jahresvorbereitung, Steuergrenzen und Monatsbericht.
const setTax = (startYear, priorTurnover, estimatedTax = 0, paidAdvances = 0) =>
  api('/api/tax?year=2026', { startYear, priorTurnover, estimatedTax, paidAdvances });
const taxStatus = async () => (await api('/api/tax?year=2026')).status;
const annual = await api('/api/annual-preparation?year=2026');
assert.deepEqual([annual.operatingExpense, annual.depreciation], [35000, 18667]);
const tax = await setTax(2020, 1200000, 30000, 10000);
assert.deepEqual([tax.current, tax.status, tax.reserve], [15000, 'ok', 20000]);
await api('/api/month-note?month=2026-09', { note: 'Mit Beratung vereinbart', agreedAmount: 10000, transferredAmount: 5000 });
const month = await api('/api/month-report?month=2026-09');
assert.deepEqual([month.income, month.expense, month.note.transferredAmount], [50000, 385000, 5000]);
assert.ok(!month.rows.some(row => row.id === entry.id));

// Sicherung und Protokoll.
assert.equal((await send('/api/backup')).status, 200);
const actions = (await api('/api/audit')).map(row => row.action);
for (const action of ['correct', 'void', 'cancel', 'void_error']) assert.ok(actions.includes(action), action);
assert.equal(count('operation_guards'), 0);

// Gründungsjahr, Überschreiten und zu hoher Vorjahresumsatz sperren neue Rechnungen.
await setTax(2026, 0);
assert.equal((await api('/api/tax?year=2026')).limit, 2500000);
const crossing = await save({ type: 'income', amount: 25000, turnover: 1 });
assert.equal(await taxStatus(), 'exceeded');
const blocked = await draft('standard', september);
await refused(400, '/api/invoices/' + blocked.id + '/issue', {});
await remove('/api/entries/' + crossing.id, 'Nur Grenzentest');
await setTax(2020, 2500001);
assert.equal(await taxStatus(), 'ineligible');
await refused(400, '/api/invoices/' + blocked.id + '/issue', {});
await setTax(2020, 1200000, 30000, 10000);
assert.equal(await taxStatus(), 'ok');
close();
console.log('Buchungen, Rechnungen, Anlagen, Steuergrenzen, Monatsbericht und Protokoll bestanden');
