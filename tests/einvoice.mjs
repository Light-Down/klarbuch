// E-Rechnung: CII-Inhalt für Kleinunternehmer, Anzahlungen, deterministische Einbettung in die PDF.
import assert from 'node:assert/strict';import {ciiXml,embedFacturX,splitAddress} from '../server/invoices/einvoice.ts';
const row={number:'RE-2026-0013',kind:'final',data:JSON.stringify({sender:'Erika Beispiel',address:'Musterstraße 1\n60311, Frankfurt',taxId:'0000/000/00000',iban:'DE89 3704 0044 0532 0130 00',email:'mark@example.org',customer:'Kunde & Co <x>',customerAddress:'Beispielallee 5\n60311 Frankfurt am Main',date:'2026-12-09',serviceDate:'2026-12-01',dueDate:'2026-12-23',items:[{description:'Fotos',quantity:2,unit:'Stunde',price:5000,amount:10000},{description:'Paket',quantity:1,unit:'Paket',price:334,amount:334}],advances:[{number:'RE-2026-0012',total:100,date:'2026-12-09'}]})};
const xml=ciiXml(row);
assert.deepEqual(splitAddress('Musterstraße 1\n60311, Frankfurt'),{postcode:'60311',city:'Frankfurt',lines:['Musterstraße 1']});
for(const s of ['<ram:ID>urn:cen.eu:en16931:2017</ram:ID>','<ram:TypeCode>380</ram:TypeCode>','<ram:CategoryCode>E</ram:CategoryCode>','§ 19 UStG','<ram:LineTotalAmount>103.34</ram:LineTotalAmount>','<ram:TotalPrepaidAmount>1.00</ram:TotalPrepaidAmount>','<ram:DuePayableAmount>102.34</ram:DuePayableAmount>','<ram:IBANID>DE89370400440532013000</ram:IBANID>','<ram:ID schemeID="FC">0000/000/00000</ram:ID>','unitCode="HUR">2<','<ram:ChargeAmount>50.0000</ram:ChargeAmount>','<ram:IssuerAssignedID>RE-2026-0012</ram:IssuerAssignedID>','Kunde &amp; Co &lt;x&gt;','<udt:DateTimeString format="102">20261223</udt:DateTimeString>'])assert.ok(xml.includes(s),s);
assert.ok(ciiXml({...row,kind:'advance'}).includes('<ram:TypeCode>386</ram:TypeCode>'));
assert.throws(()=>ciiXml({...row,number:null}),/ausgestellte/);
// Minimale PDF mit klassischer Querverweistabelle
const objs=['<</Type /Catalog /Pages 2 0 R>>','<</Type /Pages /Kids [3 0 R] /Count 1>>','<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]>>'];
let body='%PDF-1.4\n',off=[];objs.forEach((o,i)=>{off.push(body.length);body+=`${i+1} 0 obj\n${o}\nendobj\n`;});
const x0=body.length;body+=`xref\n0 4\n0000000000 65535 f \n${off.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<</Size 4 /Root 1 0 R>>\nstartxref\n${x0}\n%%EOF\n`;
const pdf=Buffer.from(body,'latin1'),out=embedFacturX(pdf,xml,{date:'2026-12-09'}),again=embedFacturX(pdf,xml,{date:'2026-12-09'});
assert.ok(out.equals(again),'gleiche Bytes bei gleicher Rechnung');assert.ok(out.subarray(0,pdf.length).equals(pdf),'Original bleibt unverändert davor');
const s=out.toString('latin1');assert.match(s,/\/AFRelationship \/Alternative/);assert.match(s,/\/Prev \d+/);assert.ok(out.includes(Buffer.from(xml,'utf8')));
// Querverweise zeigen auf die richtigen Objekte
const xr=s.slice(s.lastIndexOf('xref\n'));for(const m of xr.matchAll(/^(\d+) (\d+)\n((?:\d{10} 00000 n \n)+)/gm)){const start=+m[1];m[3].trim().split('\n').forEach((l,i)=>assert.ok(s.startsWith((start+i)+' 0 obj',+l.slice(0,10)),'Objekt '+(start+i)));}
const sx=+s.match(/startxref\n(\d+)\n%%EOF\n$/)[1];assert.ok(s.startsWith('xref',sx));
assert.throws(()=>embedFacturX(out,xml),/schon eine E-Rechnung/);
console.log('E-Rechnung: ok');
