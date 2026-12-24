// Rechnungsdesign „Olenberg Media“: Rechnung, Anzahlung, Schlussrechnung und Storno mit QR-Code und Anrede „Sie“.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ciiXml, splitAddress } from '../server/invoices/einvoice.ts';
import { invoiceHtml } from '../server/invoices/html.ts';
import { emailContent } from '../server/invoices/mail.ts';
import { splitVatId } from '../server/invoices/media-design.ts';
import { paymentStatementHtml } from '../server/invoices/payment-statement.ts';
import { giroCode } from '../server/invoices/qr-code.ts';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';
import { day, invoicing, item, keepPdf, pageCount, sender } from './fixtures/rechnungen.mjs';

const matches = (text, ...patterns) => patterns.forEach(pattern => assert.match(text, pattern));
assert.deepEqual(splitVatId('c/o Haus\nWeg 1\n60311 Frankfurt\nUSt-IdNr. DE123456789'), { address: 'c/o Haus\nWeg 1\n60311 Frankfurt', vatId: 'DE123456789' });
assert.deepEqual(splitVatId('Weg 1\nUSt-ID: de 123 456 789\n60311 Frankfurt'), { address: 'Weg 1\n60311 Frankfurt', vatId: 'DE123456789' });
assert.deepEqual(splitVatId('USt-Gasse 1\n60311 Frankfurt'), { address: 'USt-Gasse 1\n60311 Frankfurt', vatId: '' });
assert.deepEqual(splitAddress('Weg 1\n60311 Frankfurt\nUSt-IdNr. DE123456789').lines, ['Weg 1']);
assert.equal(giroCode({ name: 'Erika Muster', iban: 'DE89 3704 0044 0532 0130 00', cent: 175000, reference: 'RE-1' }),
  'BCD\n002\n1\nSCT\n\nErika Muster\nDE89370400440532013000\nEUR1750.00\n\n\nRE-1');

const transportFactory = () => { throw Error('kein Versand in diesem Test'); };
const book = klarbuch({ name: 'media', deliveryOptions: { vault: memoryVault(), transportFactory } });
const { api, local, issue, pay, issuedPdf } = invoicing(() => book);
async function issued(data, kind) {
  const row = await issue(data, kind);
  await book.services.reconcile();
  return { row, pdf: fs.readFileSync(issuedPdf(row.id)) };
}
try {
  await api('sender', sender);
  const { profile } = await local('invoice-profiles', {
    name: 'Olenberg Media', from: 'info@example.org', phone: '+49 69 000000', color: '#f2590d', invoiceDesign: 'olenberg-media-v1',
    invoiceIntro: 'Guten Tag,\nfür Ihren Auftrag berechne ich Ihnen wie vereinbart:', invoiceClosing: 'Vielen Dank für den Auftrag.',
    smtp: { host: '', port: 587, user: '' },
  });
  for (const { pdf, stripe } of ['standard', 'advance', 'final'].map(kind => profile.emailTemplates[kind])) for (const text of [pdf, stripe]) {
    assert.match(text, /^Guten Tag,[\s\S]*Olenberg Media$/);
    assert.doesNotMatch(text, /\b(du|dein\w*|dir)\b/i);
  }
  const items = [item('Website · Gestaltung und Umsetzung', 190000), item('Fotoshooting\nTeam und Räume', 60000)];
  const base = {
    customer: 'Muster & Söhne GmbH', customerAddress: 'c/o Gründerhaus\nPlatz 2\n60327 Frankfurt\nUSt-IdNr. DE123456789',
    customerEmail: 'kunde@example.org', date: day, serviceDate: day, dueDate: day, intro: profile.invoiceIntro, note: profile.invoiceClosing,
    profileId: profile.id, items,
  };
  matches((await local('invoice-preview', { kind: 'standard', data: base })).html,
    /Entwurf, noch nicht ausgestellt/, /<svg class="qr"/, /<strong>Fotoshooting<\/strong><small>Team und Räume<\/small>/);

  let advance;
  const cases = {
    standard: { due: '2\\.500', data: () => base, extra: () => [] },
    advance: {
      due: '750', extra: () => [/Auftragswert 2\.500,00/],
      data: () => ({ ...base, items: [item('Anzahlung für den vereinbarten Auftrag', 75000)], advanceBasis: { items, mode: 'percent', value: 30 } }),
    },
    final: {
      due: '1\\.750', data: () => ({ ...base, advanceIds: [advance.id] }),
      extra: () => [new RegExp('Anzahlung ' + advance.number + '<small>bereits bezahlt</small></span><span>−750,00')],
    },
  };
  for (const [kind, { due, data, extra }] of Object.entries(cases)) {
    const { row, pdf } = await issued(data(), kind);
    assert.equal(JSON.parse(row.data).brandSnapshot.phone, '+49 69 000000');
    matches(invoiceHtml(row), /Olenberg<span>Media<\/span>/, /\+49 69 000000/, /Muster &amp; Söhne GmbH/,
      /<td>USt-IdNr\. Kunde<\/td><td>DE123456789<\/td>/, /Gemäß § 19 UStG steuerfrei/, /Steuernummer\n12\/345\/67890/,
      /DE89 3704 0044 0532 0130 00/, new RegExp('<dt>Verwendungszweck</dt><dd>' + row.number),
      new RegExp('Zu zahlen</span><span>' + due + ',00'), ...extra());
    assert.equal(pageCount(pdf), 1, kind + ' passt auf eine Seite');
    assert.match(pdf.toString('latin1'), /Schibsted/, 'eigene Schrift steckt in der PDF');
    keepPdf('media-' + kind, pdf);
    const mail = emailContent({ row, profile, subject: 'Rechnung', text: 'Text', link: { url: 'https://example.org/zahlen' } }).html;
    matches(mail, /finden Sie als PDF/, /können Sie den Link/);
    assert.doesNotMatch(mail, /kannst du|findest du/);
    assert.match(paymentStatementHtml({ ...row, payments: [], paid_amount: 0, remaining: row.total }), /Bitte begleichen Sie/);
    const xml = ciiXml(row);
    assert.match(xml, /<ram:ID schemeID="VA">DE123456789<\/ram:ID><\/ram:SpecifiedTaxRegistration><\/ram:BuyerTradeParty>/);
    assert.doesNotMatch(xml, /USt-IdNr/);
    if (kind !== 'advance') continue;
    advance = row;
    await pay(row.id, 75000);
    const { draft: final } = await local('invoices/' + row.id + '/final-draft', {}), finalData = JSON.parse(final.data);
    assert.match(finalData.intro, /Ihre bezahlte Anzahlung/);
    assert.equal(finalData.items.length, 2);
    await local('invoices/' + final.id + '/delete-draft', { version: final.version });
  }

  const cancelled = invoiceHtml({
    number: 'RE-1', kind: 'cancellation', total: -250000,
    data: JSON.stringify({ ...base, ...sender, originalNumber: 'RE-0', items: items.map(x => ({ ...x, amount: x.price })), brandSnapshot: profile }),
  });
  assert.match(cancelled, /Stornobetrag<\/span><span>−2\.500,00/);
  assert.doesNotMatch(cancelled, /class="qr"|überweisen/);
  const many = Array.from({ length: 40 }, (_, i) => ({
    description: 'Leistung ' + i + ' · ' + 'Beschreibung '.repeat(8), quantity: 1.5, unit: 'Stunden', price: 9900,
  }));
  const long = await issued({ ...base, items: many }, 'standard');
  assert.ok(pageCount(long.pdf) > 1, 'lange Rechnungen laufen auf weitere Seiten');
  keepPdf('media-lang', long.pdf);
  console.log('PASS: Olenberg-Media-Design für Rechnung, Anzahlung, Schlussrechnung und Storno, QR-Code, USt-IdNr. des Kunden, E-Rechnung und Sie-Texte');
} finally { book.close(); }
