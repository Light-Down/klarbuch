// Rechnungsdesign „Olenberg Media“: Rechnung, Anzahlung, Schlussrechnung und Storno mit QR-Code und Anrede „Sie“.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { createStore, berlinDate } from '../server/store/storage.ts';
import { createServices } from '../server/app/services.ts';
import { invoiceHtml } from '../server/invoices/html.ts';
import { emailContent } from '../server/invoices/delivery.ts';
import { paymentStatementHtml } from '../server/invoices/payment-statement.ts';
import { ciiXml, splitAddress } from '../server/invoices/einvoice.ts';
import { splitVatId } from '../server/invoices/media-design.ts';
import { giroCode } from '../server/invoices/qr-code.ts';

assert.deepEqual(splitVatId('c/o Haus\nWeg 1\n60311 Frankfurt\nUSt-IdNr. DE123456789'), { address: 'c/o Haus\nWeg 1\n60311 Frankfurt', vatId: 'DE123456789' });
assert.deepEqual(splitVatId('Weg 1\nUSt-ID: de 123 456 789\n60311 Frankfurt'), { address: 'Weg 1\n60311 Frankfurt', vatId: 'DE123456789' });
assert.deepEqual(splitVatId('USt-Gasse 1\n60311 Frankfurt'), { address: 'USt-Gasse 1\n60311 Frankfurt', vatId: '' });
assert.deepEqual(splitAddress('Weg 1\n60311 Frankfurt\nUSt-IdNr. DE123456789').lines, ['Weg 1']);

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-media-')), origin = 'http://127.0.0.1:8789', day = berlinDate(), store = createStore(root, path.join(temp, 'test'));
const memory = new Map(), vault = { get: async id => memory.get(id) || null, set: async (id, value) => memory.set(id, value) };
const services = createServices({ root, store, worker, archiveRoot: path.join(temp, 'archive'), driveRoot: path.join(temp, 'drive'), environment: { id: 'test', testing: true }, origin, deliveryOptions: { vault, transportFactory: () => { throw Error('kein Versand in diesem Test'); } } });
const read = async response => { const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value; };
const request = (url, body) => new Request(origin + url, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
const local = async (url, body) => read(await services.route(request('/api/local/' + url, body)));
const api = async (url, body) => read(await worker.fetch(await services.prepareRequest(request('/api/' + url, body)), { DB: store.DB, BUCKET: store.BUCKET }));
const pages = bytes => (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
try {
  await api('sender', { sender: 'Erika Muster', address: 'Teststraße 1\n60311 Frankfurt', taxId: '12/345/67890', iban: 'DE89370400440532013000', email: 'recht@example.org' });
  const { profile } = await local('invoice-profiles', { name: 'Olenberg Media', from: 'info@example.org', phone: '+49 69 000000', color: '#f2590d', invoiceDesign: 'olenberg-media-v1', invoiceIntro: 'Guten Tag,\nfür Ihren Auftrag berechne ich Ihnen wie vereinbart:', invoiceClosing: 'Vielen Dank für den Auftrag.', smtp: { host: '', port: 587, user: '' } });
  for (const kind of ['standard', 'advance', 'final']) for (const mode of ['pdf', 'stripe']) { assert.match(profile.emailTemplates[kind][mode], /^Guten Tag,[\s\S]*Olenberg Media$/); assert.doesNotMatch(profile.emailTemplates[kind][mode], /\b(du|dein\w*|dir)\b/i); }

  const base = { customer: 'Muster & Söhne GmbH', customerAddress: 'c/o Gründerhaus\nPlatz 2\n60327 Frankfurt\nUSt-IdNr. DE123456789', customerEmail: 'kunde@example.org', date: day, serviceDate: day, dueDate: day, intro: profile.invoiceIntro, note: profile.invoiceClosing, profileId: profile.id };
  const items = [{ description: 'Website · Gestaltung und Umsetzung', quantity: 1, unit: 'Pauschale', price: 190000 }, { description: 'Fotoshooting\nTeam und Räume', quantity: 1, unit: 'Pauschale', price: 60000 }];
  const { html: preview } = await local('invoice-preview', { kind: 'standard', data: { ...base, items } });
  assert.match(preview, /Entwurf, noch nicht ausgestellt/); assert.match(preview, /<svg class="qr"/); assert.match(preview, /<strong>Fotoshooting<\/strong><small>Team und Räume<\/small>/);

  let advance;
  for (const kind of ['standard', 'advance', 'final']) {
    const data = kind === 'advance' ? { ...base, items: [{ description: 'Anzahlung für den vereinbarten Auftrag', quantity: 1, unit: 'Pauschale', price: 75000 }], advanceBasis: { items, mode: 'percent', value: 30 } } : { ...base, items, ...(kind === 'final' && { advanceIds: [advance.id] }) };
    const draft = await api('invoices', { kind, data }), row = await api('invoices/' + draft.id + '/issue', {}); await services.reconcile();
    const html = invoiceHtml(row), frozen = JSON.parse(row.data);
    assert.equal(frozen.brandSnapshot.phone, '+49 69 000000'); assert.match(html, /Olenberg<span>Media<\/span>/); assert.match(html, /\+49 69 000000/); assert.match(html, /Muster &amp; Söhne GmbH/);
    assert.match(html, /<td>USt-IdNr\. Kunde<\/td><td>DE123456789<\/td>/); assert.match(html, /Gemäß § 19 UStG steuerfrei/); assert.match(html, /Steuernummer\n12\/345\/67890/); assert.match(html, /DE89 3704 0044 0532 0130 00/);
    assert.match(html, new RegExp('<dt>Verwendungszweck</dt><dd>' + row.number)); assert.match(html, new RegExp('Zu zahlen</span><span>' + { standard: '2\\.500', advance: '750', final: '1\\.750' }[kind] + ',00'));
    if (kind === 'advance') assert.match(html, /Auftragswert 2\.500,00/);
    if (kind === 'final') assert.match(html, new RegExp('Anzahlung ' + advance.number + '<small>bereits bezahlt</small></span><span>−750,00'));
    const bytes = fs.readFileSync(path.join(store.state, 'issued', row.id + '.pdf')); assert.equal(pages(bytes), 1, kind + ' passt auf eine Seite'); assert.match(bytes.toString('latin1'), /Schibsted/, 'eigene Schrift steckt in der PDF');
    if (process.env.KLARBUCH_PDF_OUT) fs.writeFileSync(path.join(process.env.KLARBUCH_PDF_OUT, 'media-' + kind + '.pdf'), bytes);
    const mail = emailContent({ row, profile, subject: 'Rechnung', text: 'Text', link: { url: 'https://example.org/zahlen' } }); assert.match(mail.html, /finden Sie als PDF/); assert.match(mail.html, /können Sie den Link/); assert.doesNotMatch(mail.html, /kannst du|findest du/);
    assert.match(paymentStatementHtml({ ...row, payments: [], paid_amount: 0, remaining: row.total }), /Bitte begleichen Sie/);
    const xml = ciiXml(row); assert.match(xml, /<ram:ID schemeID="VA">DE123456789<\/ram:ID><\/ram:SpecifiedTaxRegistration><\/ram:BuyerTradeParty>/); assert.doesNotMatch(xml, /USt-IdNr/);
    if (kind === 'advance') {
      advance = row; await api('invoices/' + row.id + '/pay', { date: day, amount: 75000, idempotencyKey: 'media-anzahlung' });
      const { draft: final } = await local('invoices/' + row.id + '/final-draft', {}); assert.match(JSON.parse(final.data).intro, /Ihre bezahlte Anzahlung/);
      assert.equal(JSON.parse(final.data).items.length, 2); await local('invoices/' + final.id + '/delete-draft', { version: final.version });
    }
  }

  const cancelled = invoiceHtml({ number: 'RE-1', kind: 'cancellation', total: -250000, data: JSON.stringify({ ...base, sender: 'Erika Muster', iban: 'DE89370400440532013000', originalNumber: 'RE-0', items: items.map(x => ({ ...x, amount: x.price })), brandSnapshot: profile }) });
  assert.match(cancelled, /Stornobetrag<\/span><span>−2\.500,00/); assert.doesNotMatch(cancelled, /class="qr"|überweisen/);
  const many = await api('invoices', { kind: 'standard', data: { ...base, items: Array.from({ length: 40 }, (_, i) => ({ description: 'Leistung ' + i + ' · ' + 'Beschreibung '.repeat(8), quantity: 1.5, unit: 'Stunden', price: 9900 })) } });
  const long = await api('invoices/' + many.id + '/issue', {}); await services.reconcile(); const longPdf = fs.readFileSync(path.join(store.state, 'issued', long.id + '.pdf')); assert.ok(pages(longPdf) > 1, 'lange Rechnungen laufen auf weitere Seiten');
  if (process.env.KLARBUCH_PDF_OUT) fs.writeFileSync(path.join(process.env.KLARBUCH_PDF_OUT, 'media-lang.pdf'), longPdf);
  assert.equal(giroCode({ name: 'Erika Muster', iban: 'DE89 3704 0044 0532 0130 00', cent: 175000, reference: 'RE-1' }), 'BCD\n002\n1\nSCT\n\nErika Muster\nDE89370400440532013000\nEUR1750.00\n\n\nRE-1');
  console.log('PASS: Olenberg-Media-Design für Rechnung, Anzahlung, Schlussrechnung und Storno, QR-Code, USt-IdNr. des Kunden, E-Rechnung und Sie-Texte');
} finally { services.stop(); store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
