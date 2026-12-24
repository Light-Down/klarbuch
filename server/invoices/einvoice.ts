// @ts-nocheck
// E-Rechnung: Klarbuch-Rechnung als ZUGFeRD/Factur-X (Profil EN 16931, Syntax UN/CEFACT CII).
// ciiXml baut die strukturierte Rechnung, embedFacturX hängt sie per inkrementeller Aktualisierung an das
// vorhandene PDF an (Datei „factur-x.xml“, Beziehung „Alternative“, XMP-Angaben). Das Aussehen bleibt gleich.
// Alles ist deterministisch aus der Rechnung abgeleitet, damit Vorschau und Versand dieselben Bytes haben.
import { createHash } from 'node:crypto';
import { splitVatId } from './media-design.ts';

const x = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const amt = c => (Math.round(c) / 100).toFixed(2);
const d102 = s => String(s || '').replace(/-/g, '');
const UNITS = { stunde: 'HUR', stunden: 'HUR', std: 'HUR', tag: 'DAY', tage: 'DAY', monat: 'MON', km: 'KMT', stück: 'H87', stk: 'H87' };
const unitCode = u => UNITS[String(u || '').trim().toLowerCase()] || 'C62';

export function splitAddress(text) {
  const lines = splitVatId(text).address.split(/\n+/).map(l => l.trim()).filter(Boolean);
  let postcode = '', city = '', idx = -1;
  for (let i = lines.length - 1; i >= 0; i--) { const m = lines[i].match(/^(?:D-)?(\d{5}),?\s+(.+)$/); if (m) { postcode = m[1]; city = m[2].replace(/^,\s*/, ''); idx = i; break; } }
  const street = lines.filter((_, i) => i !== idx && !/^deutschland$/i.test(lines[i]));
  return { postcode, city, lines: street.slice(0, 3) };
}

const address = a => { const p = splitAddress(a); return `<ram:PostalTradeAddress>${p.postcode ? `<ram:PostcodeCode>${x(p.postcode)}</ram:PostcodeCode>` : ''}${p.lines[0] ? `<ram:LineOne>${x(p.lines[0])}</ram:LineOne>` : ''}${p.lines[1] ? `<ram:LineTwo>${x(p.lines[1])}</ram:LineTwo>` : ''}${p.city ? `<ram:CityName>${x(p.city)}</ram:CityName>` : ''}<ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>`; };

export function ciiXml(row) {
  const d = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  if (!row.number) throw Error('Nur ausgestellte Rechnungen haben eine E-Rechnung.');
  const items = (d.items || []).filter(i => i.amount || i.price), buyerVat = splitVatId(d.customerAddress).vatId;
  const lineTotal = items.reduce((s, i) => s + Math.round(i.amount), 0);
  const prepaid = (d.advances || []).reduce((s, a) => s + Math.round(a.total), 0);
  const reason = 'Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG';
  const lines = items.map((i, n) => {
    const qty = Number(i.quantity) || 1, net = Math.round(i.amount);
    return `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${n + 1}</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>${x(i.description)}</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${(net / 100 / qty).toFixed(4)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${unitCode(i.unit)}">${qty}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>E</ram:CategoryCode><ram:RateApplicablePercent>0</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amt(net)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`;
  }).join('');
  const notes = [reason, d.intro, ...(d.advances || []).map(a => 'Abzüglich Anzahlung ' + a.number + ' vom ' + a.date.split('-').reverse().join('.') + ': ' + amt(a.total).replace('.', ',') + ' €')].filter(Boolean);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">
<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument><ram:ID>${x(row.number)}</ram:ID><ram:TypeCode>${row.kind === 'advance' ? 386 : 380}</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">${d102(d.date)}</udt:DateTimeString></ram:IssueDateTime>${notes.map(n => `<ram:IncludedNote><ram:Content>${x(n)}</ram:Content></ram:IncludedNote>`).join('')}</rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>${lines}<ram:ApplicableHeaderTradeAgreement><ram:BuyerReference>${x(row.number)}</ram:BuyerReference><ram:SellerTradeParty><ram:Name>${x(d.sender)}</ram:Name>${address(d.address)}${d.email ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${x(d.email)}</ram:URIID></ram:URIUniversalCommunication>` : ''}${d.taxId ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${x(d.taxId)}</ram:ID></ram:SpecifiedTaxRegistration>` : ''}</ram:SellerTradeParty><ram:BuyerTradeParty><ram:Name>${x(d.customer)}</ram:Name>${address(d.customerAddress)}${d.customerEmail ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${x(d.customerEmail)}</ram:URIID></ram:URIUniversalCommunication>` : ''}${buyerVat ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${x(buyerVat)}</ram:ID></ram:SpecifiedTaxRegistration>` : ''}</ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeDelivery>${d.serviceDate ? `<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">${d102(d.serviceDate)}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>` : ''}</ram:ApplicableHeaderTradeDelivery>
<ram:ApplicableHeaderTradeSettlement><ram:PaymentReference>${x(row.number)}</ram:PaymentReference><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${d.iban ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${x(String(d.iban).replace(/\s+/g, ''))}</ram:IBANID><ram:AccountName>${x(d.sender)}</ram:AccountName></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>` : ''}<ram:ApplicableTradeTax><ram:CalculatedAmount>0.00</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:ExemptionReason>${x(reason)}</ram:ExemptionReason><ram:BasisAmount>${amt(lineTotal)}</ram:BasisAmount><ram:CategoryCode>E</ram:CategoryCode><ram:RateApplicablePercent>0</ram:RateApplicablePercent></ram:ApplicableTradeTax>${d.dueDate ? `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">${d102(d.dueDate)}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>` : ''}<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${amt(lineTotal)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${amt(lineTotal)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">0.00</ram:TaxTotalAmount><ram:GrandTotalAmount>${amt(lineTotal)}</ram:GrandTotalAmount><ram:TotalPrepaidAmount>${amt(prepaid)}</ram:TotalPrepaidAmount><ram:DuePayableAmount>${amt(lineTotal - prepaid)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>${(d.advances || []).map(a => `<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>${x(a.number)}</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${d102(a.date)}</qdt:DateTimeString></ram:FormattedIssueDateTime></ram:InvoiceReferencedDocument>`).join('')}</ram:ApplicableHeaderTradeSettlement>
</rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

// ---------- PDF: inkrementelle Aktualisierung ----------
const pdfDate = iso => 'D:' + String(iso || '2026-01-01').replace(/-/g, '').slice(0, 8) + '000000Z';
const pdfString = s => '<FEFF' + Buffer.from(String(s), 'utf16le').swap16().toString('hex').toUpperCase() + '>';
export function embedFacturX(pdf, xml, { date, title } = {}) {
  pdf = Buffer.from(pdf);
  if (pdf.includes('/AFRelationship')) throw Error('Diese PDF enthält schon eine E-Rechnung.');
  const tail = pdf.subarray(Math.max(0, pdf.length - 2048)).toString('latin1');
  const sx = tail.match(/startxref\s+(\d+)\s+%%EOF\s*$/); if (!sx) throw Error('PDF-Aufbau nicht erkannt.');
  const trailer = tail.slice(tail.lastIndexOf('trailer'));
  const size = Number(trailer.match(/\/Size (\d+)/)?.[1]), root = trailer.match(/\/Root (\d+) 0 R/), info = trailer.match(/\/Info (\d+) 0 R/);
  if (!size || !root || !/^trailer/.test(trailer)) throw Error('PDF-Aufbau nicht erkannt (nur klassische Querverweistabellen).');
  const src = pdf.toString('latin1');
  const objText = n => { const m = src.match(new RegExp('(?:^|[\\r\\n])' + n + ' 0 obj\\s*([\\s\\S]*?)endobj')); if (!m) throw Error('PDF-Objekt fehlt.'); return m[1].trim(); };
  let catalog = objText(root[1]);
  if (!/^<<[\s\S]*>>$/.test(catalog) || /\/(Names|AF|Metadata)\b/.test(catalog)) throw Error('PDF-Katalog wird nicht unterstützt.');
  const xmlBytes = Buffer.from(xml, 'utf8'), md5 = createHash('md5').update(xmlBytes).digest('hex'), when = pdfDate(date);
  const N = { file: size, spec: size + 1, names: size + 2, meta: size + 3 };
  const xmp = Buffer.from(`<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${x(title || 'Rechnung')}</rdf:li></rdf:Alt></dc:title></rdf:Description>
<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>factur-x.xml</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>EN 16931</fx:ConformanceLevel></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#"><pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema><pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>${['DocumentFileName', 'DocumentType', 'Version', 'ConformanceLevel'].map(p => `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${p}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${p}</pdfaProperty:description></rdf:li>`).join('')}</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>
</rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`, 'utf8');
  const parts = [], offsets = {};
  let pos = pdf.length + 1; // nach dem Zeilenumbruch
  const add = (n, head, stream) => { offsets[n] = pos; const b = stream ? Buffer.concat([Buffer.from(`${n} 0 obj\n${head}\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]) : Buffer.from(`${n} 0 obj\n${head}\nendobj\n`, 'latin1'); parts.push(b); pos += b.length; };
  add(N.file, `<</Type /EmbeddedFile /Subtype /text#2Fxml /Length ${xmlBytes.length} /Params <</Size ${xmlBytes.length} /ModDate (${when}) /CheckSum <${md5}>>>>>`, xmlBytes);
  add(N.spec, `<</Type /Filespec /F (factur-x.xml) /UF ${pdfString('factur-x.xml')} /Desc (Factur-X/ZUGFeRD Rechnung) /AFRelationship /Alternative /EF <</F ${N.file} 0 R /UF ${N.file} 0 R>>>>`);
  add(N.names, `<</Names [${pdfString('factur-x.xml')} ${N.spec} 0 R]>>`);
  add(N.meta, `<</Type /Metadata /Subtype /XML /Length ${xmp.length}>>`, xmp);
  add(Number(root[1]), catalog.replace(/>>$/, `\n/Names <</EmbeddedFiles ${N.names} 0 R>>\n/AF [${N.spec} 0 R]\n/Metadata ${N.meta} 0 R\n/PageMode /UseAttachments>>`));
  const entries = Object.keys(offsets).map(Number).sort((a, b) => a - b);
  let xref = 'xref\n';
  for (let i = 0; i < entries.length;) { let j = i; while (j + 1 < entries.length && entries[j + 1] === entries[j] + 1) j++; xref += `${entries[i]} ${j - i + 1}\n` + entries.slice(i, j + 1).map(n => String(offsets[n]).padStart(10, '0') + ' 00000 n \n').join(''); i = j + 1; }
  const tr = `trailer\n<</Size ${N.meta + 1} /Root ${root[1]} 0 R${info ? ` /Info ${info[1]} 0 R` : ''} /Prev ${sx[1]}>>\nstartxref\n${pos}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from('\n'), ...parts, Buffer.from(xref + tr, 'latin1')]);
}

export const facturXFor = (row, pdf) => embedFacturX(pdf, ciiXml(row), { date: (typeof row.data === 'string' ? JSON.parse(row.data) : row.data).date, title: row.number + ' · Rechnung' });
