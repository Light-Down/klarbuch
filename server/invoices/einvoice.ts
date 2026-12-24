// E-Rechnung: Klarbuch-Rechnung als ZUGFeRD/Factur-X (Profil EN 16931, Syntax UN/CEFACT CII).
// ciiXml baut die strukturierte Rechnung, embedFacturX hängt sie per inkrementeller Aktualisierung an das
// vorhandene PDF an (Datei „factur-x.xml“, Beziehung „Alternative“, XMP-Angaben). Das Aussehen bleibt gleich.
// Alles ist deterministisch aus der Rechnung abgeleitet, damit Vorschau und Versand dieselben Bytes haben.
import { createHash } from 'node:crypto';
import type { Row } from '../store/storage.ts';
import { credited, dataOf, esc, type InvoiceData, type InvoiceItem } from './format.ts';
import { splitVatId } from './media-design.ts';

const x = (value: unknown) => esc(value).replaceAll('&#39;', '&apos;');
const amt = (cent: number) => (Math.round(cent) / 100).toFixed(2);
const units: Record<string, string> = {
  stunde: 'HUR', stunden: 'HUR', std: 'HUR', tag: 'DAY', tage: 'DAY', monat: 'MON', km: 'KMT', stück: 'H87', stk: 'H87',
};
const unitCode = (unit: unknown) => units[String(unit || '').trim().toLowerCase()] || 'C62';

/** Ein Element der CII-Rechnung, name auch mit Attributen („ID schemeID="VA"“). Die Inhalte sind schon maskiert. */
const el = (name: string, ...content: (string | number)[]) => `<ram:${name}>${content.join('')}</ram:${name.split(' ')[0]}>`;
/** Dasselbe für einen freien Text; ohne Text entfällt das Element. */
const optional = (name: string, value: unknown) => value ? el(name, x(value)) : '';
const day = (date: string, space = 'udt') =>
  `<${space}:DateTimeString format="102">${date.replaceAll('-', '')}</${space}:DateTimeString>`;

export function splitAddress(text: unknown) {
  const lines = splitVatId(text).address.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const town = /^(?:D-)?(\d{5}),?\s+(.+)$/, at = lines.findLastIndex(line => town.test(line)), found = lines[at]?.match(town);
  return {
    postcode: found?.[1] ?? '', city: found?.[2]!.replace(/^,\s*/, '') ?? '',
    lines: lines.filter((line, i) => i !== at && !/^deutschland$/i.test(line)).slice(0, 3),
  };
}

function address(text: string) {
  const { postcode, city, lines } = splitAddress(text);
  return el('PostalTradeAddress', optional('PostcodeCode', postcode), optional('LineOne', lines[0]), optional('LineTwo', lines[1]),
    optional('CityName', city), el('CountryID', 'DE'));
}
const party = (role: string, name: string, place: string, email: string | undefined, taxScheme: string, taxId: string) =>
  el(role, el('Name', x(name)), address(place), email ? el('URIUniversalCommunication', optional('URIID schemeID="EM"', email)) : '',
    taxId ? el('SpecifiedTaxRegistration', optional(`ID schemeID="${taxScheme}"`, taxId)) : '');

function lineItem({ description, quantity, unit, amount }: InvoiceItem, i: number) {
  const count = Number(quantity) || 1, net = Math.round(amount);
  return el('IncludedSupplyChainTradeLineItem',
    el('AssociatedDocumentLineDocument', el('LineID', i + 1)),
    el('SpecifiedTradeProduct', el('Name', x(description))),
    el('SpecifiedLineTradeAgreement', el('NetPriceProductTradePrice', el('ChargeAmount', (net / 100 / count).toFixed(4)))),
    el('SpecifiedLineTradeDelivery', el(`BilledQuantity unitCode="${unitCode(unit)}"`, count)),
    el('SpecifiedLineTradeSettlement',
      el('ApplicableTradeTax', el('TypeCode', 'VAT'), el('CategoryCode', 'E'), el('RateApplicablePercent', 0)),
      el('SpecifiedTradeSettlementLineMonetarySummation', el('LineTotalAmount', amt(net)))));
}

const reason = 'Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG';
function settlement(number: string, d: InvoiceData, items: InvoiceItem[]) {
  const total = items.reduce((sum, item) => sum + Math.round(item.amount), 0), prepaid = credited(d);
  return el('ApplicableHeaderTradeSettlement',
    el('PaymentReference', x(number)), el('InvoiceCurrencyCode', 'EUR'),
    d.iban ? el('SpecifiedTradeSettlementPaymentMeans', el('TypeCode', 58), el('PayeePartyCreditorFinancialAccount',
      el('IBANID', x(d.iban.replace(/\s+/g, ''))), el('AccountName', x(d.sender)))) : '',
    el('ApplicableTradeTax', el('CalculatedAmount', '0.00'), el('TypeCode', 'VAT'), el('ExemptionReason', x(reason)),
      el('BasisAmount', amt(total)), el('CategoryCode', 'E'), el('RateApplicablePercent', 0)),
    d.dueDate ? el('SpecifiedTradePaymentTerms', el('DueDateDateTime', day(d.dueDate))) : '',
    el('SpecifiedTradeSettlementHeaderMonetarySummation',
      el('LineTotalAmount', amt(total)), el('TaxBasisTotalAmount', amt(total)), el('TaxTotalAmount currencyID="EUR"', '0.00'),
      el('GrandTotalAmount', amt(total)), el('TotalPrepaidAmount', amt(prepaid)), el('DuePayableAmount', amt(total - prepaid))),
    ...(d.advances || []).map(advance => el('InvoiceReferencedDocument',
      el('IssuerAssignedID', x(advance.number)), el('FormattedIssueDateTime', day(advance.date, 'qdt')))));
}

export function ciiXml(row: Row) {
  const d = dataOf(row), number: string = row.number;
  if (!number) throw Error('Nur ausgestellte Rechnungen haben eine E-Rechnung.');
  const items = d.items.filter(item => item.amount || item.price);
  const notes = [reason, d.intro, ...(d.advances || []).map(({ number, date, total }) =>
    `Abzüglich Anzahlung ${number} vom ${date.split('-').reverse().join('.')}: ${amt(total).replace('.', ',')} €`)].filter(Boolean);
  const standard = 'urn:un:unece:uncefact:data:standard';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="${standard}:CrossIndustryInvoice:100" xmlns:ram="${standard}:ReusableAggregateBusinessInformationEntity:100"${
  ''} xmlns:udt="${standard}:UnqualifiedDataType:100" xmlns:qdt="${standard}:QualifiedDataType:100">
<rsm:ExchangedDocumentContext>${el('GuidelineSpecifiedDocumentContextParameter', el('ID', 'urn:cen.eu:en16931:2017'))}</rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument>${el('ID', x(number))}${el('TypeCode', row.kind === 'advance' ? 386 : 380)}${el('IssueDateTime', day(d.date))}${
  notes.map(note => el('IncludedNote', el('Content', x(note)))).join('')}</rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>${items.map(lineItem).join('')}${el('ApplicableHeaderTradeAgreement', el('BuyerReference', x(number)),
  party('SellerTradeParty', d.sender, d.address, d.email, 'FC', d.taxId),
  party('BuyerTradeParty', d.customer, d.customerAddress, d.customerEmail, 'VA', splitVatId(d.customerAddress).vatId))}
${el('ApplicableHeaderTradeDelivery',
  d.serviceDate ? el('ActualDeliverySupplyChainEvent', el('OccurrenceDateTime', day(d.serviceDate))) : '')}
${settlement(number, d, items)}
</rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

const xmp = (title: string) => {
  const pdfa = 'http://www.aiim.org/pdfa/ns', invoice = 'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#';
  const about = (space: string, uri: string, content: string) =>
    `<rdf:Description rdf:about="" xmlns:${space}="${uri}"${content}</rdf:Description>`;
  const property = (name: string) => `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${name}</pdfaProperty:name>`
    + '<pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category>'
    + `<pdfaProperty:description>${name}</pdfaProperty:description></rdf:li>`;
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    about('pdfaid', pdfa + '/id/', '><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>'),
    about('dc', 'http://purl.org/dc/elements/1.1/', `><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${x(title)}</rdf:li></rdf:Alt></dc:title>`),
    about('fx', invoice, '><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>'
      + '<fx:Version>1.0</fx:Version><fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>'),
    about('pdfaExtension', pdfa + '/extension/', ` xmlns:pdfaSchema="${pdfa}/schema#" xmlns:pdfaProperty="${pdfa}/property#">`
      + '<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>'
      + `<pdfaSchema:namespaceURI>${invoice}</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>`
      + ['DocumentFileName', 'DocumentType', 'Version', 'ConformanceLevel'].map(property).join('')
      + '</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas>'),
    '</rdf:RDF></x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('\n');
};

/** PDF: inkrementelle Aktualisierung. Die vorhandenen Bytes bleiben, neue Objekte und Verweise kommen dahinter. */
export function embedFacturX(input: Uint8Array, xml: string, { date = '2026-01-01', title = 'Rechnung' } = {}) {
  const pdf = Buffer.from(input);
  if (pdf.includes('/AFRelationship')) throw Error('Diese PDF enthält schon eine E-Rechnung.');
  const tail = pdf.subarray(-2048).toString('latin1'), previous = tail.match(/startxref\s+(\d+)\s+%%EOF\s*$/)?.[1];
  if (!previous) throw Error('PDF-Aufbau nicht erkannt.');
  const trailer = tail.slice(tail.lastIndexOf('trailer'));
  const size = Number(trailer.match(/\/Size (\d+)/)?.[1]), root = trailer.match(/\/Root (\d+) 0 R/)?.[1], info = trailer.match(/\/Info \d+ 0 R/);
  if (!size || !root || !trailer.startsWith('trailer')) throw Error('PDF-Aufbau nicht erkannt (nur klassische Querverweistabellen).');
  const catalog = pdf.toString('latin1').match(new RegExp(`(?:^|[\\r\\n])${root} 0 obj\\s*([\\s\\S]*?)endobj`))?.[1]!.trim();
  if (catalog === undefined) throw Error('PDF-Objekt fehlt.');
  if (!/^<<[\s\S]*>>$/.test(catalog) || /\/(Names|AF|Metadata)\b/.test(catalog)) throw Error('PDF-Katalog wird nicht unterstützt.');

  const file = size, spec = size + 1, names = size + 2, meta = size + 3;
  const parts: Buffer[] = [], offsets = new Map<number, number>();
  let position = pdf.length + 1; // nach dem Zeilenumbruch
  const add = (id: number, head: string, stream?: Buffer) => {
    const body = stream ? [Buffer.from('\nstream\n'), stream, Buffer.from('\nendstream')] : [];
    const object = Buffer.concat([Buffer.from(`${id} 0 obj\n${head}`, 'latin1'), ...body, Buffer.from('\nendobj\n')]);
    offsets.set(id, position);
    parts.push(object);
    position += object.length;
  };
  const attachment = Buffer.from(xml), metadata = Buffer.from(xmp(title)), checksum = createHash('md5').update(attachment).digest('hex');
  const modified = `D:${date.replaceAll('-', '').slice(0, 8)}000000Z`;
  const fileName = '<FEFF' + Buffer.from('factur-x.xml', 'utf16le').swap16().toString('hex').toUpperCase() + '>';
  add(file, `<</Type /EmbeddedFile /Subtype /text#2Fxml /Length ${attachment.length} /Params <</Size ${attachment.length}`
    + ` /ModDate (${modified}) /CheckSum <${checksum}>>>>>`, attachment);
  add(spec, `<</Type /Filespec /F (factur-x.xml) /UF ${fileName} /Desc (Factur-X/ZUGFeRD Rechnung) /AFRelationship /Alternative`
    + ` /EF <</F ${file} 0 R /UF ${file} 0 R>>>>`);
  add(names, `<</Names [${fileName} ${spec} 0 R]>>`);
  add(meta, `<</Type /Metadata /Subtype /XML /Length ${metadata.length}>>`, metadata);
  add(Number(root), catalog.replace(/>>$/,
    `\n/Names <</EmbeddedFiles ${names} 0 R>>\n/AF [${spec} 0 R]\n/Metadata ${meta} 0 R\n/PageMode /UseAttachments>>`));

  // Aufeinanderfolgende Objekte stehen in einem Abschnitt der Querverweistabelle.
  const ids = [...offsets.keys()].sort((a, b) => a - b), sections: number[][] = [];
  for (const id of ids) {
    const last = sections.at(-1);
    if (last?.at(-1) === id - 1) last.push(id);
    else sections.push([id]);
  }
  const xref = sections.map(section => `${section[0]} ${section.length}\n`
    + section.map(id => String(offsets.get(id)).padStart(10, '0') + ' 00000 n \n').join('')).join('');
  const end = `xref\n${xref}trailer\n<</Size ${meta + 1} /Root ${root} 0 R${info ? ' ' + info[0] : ''} /Prev ${previous}>>\n`
    + `startxref\n${position}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from('\n'), ...parts, Buffer.from(end)]);
}

export const facturXFor = (row: Row, pdf: Uint8Array) => embedFacturX(pdf, ciiXml(row), { date: dataOf(row).date, title: row.number + ' · Rechnung' });
