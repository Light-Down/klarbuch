// Belege per E-Mail: MIME lesen, IMAP-Dialog, Abholen, KI-Auslesen und Anhängen an die passende Buchung.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import net from 'node:net';
import worker from '../server/app/worker.ts';import {createStore,berlinDate} from '../server/store/storage.ts';import {createServices} from '../server/app/services.ts';
import {parseMail,receiptFiles,imapClient} from '../server/receipts/mail-receipts.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-mail-')),origin='http://127.0.0.1:8789',store=createStore(root,path.join(temp,'data')),env={DB:store.DB,BUCKET:store.BUCKET};
const mem=()=>{const m=new Map();return {async get(id){return m.get(id)??null;},async set(id,v){m.set(id,v);}};};
const pdfBytes=label=>Buffer.from('%PDF-1.4\n% '+label+' '+'x'.repeat(400)+'\n%%EOF');
const b64=b=>b.toString('base64').replace(/.{76}/g,'$&\r\n');
const mailWithPdf=(subject,label,file='Rechnung.pdf')=>Buffer.from([
 'From: =?UTF-8?B?'+Buffer.from('Adobe Systems Software Ireland').toString('base64')+'?= <mail@mail.adobe.com>','Subject: =?UTF-8?Q?'+subject.replace(/ /g,'_')+'?=','Date: Tue, 17 Nov 2026 09:00:00 +0000','Message-ID: <'+label+'@adobe>','MIME-Version: 1.0',
 'Content-Type: multipart/mixed; boundary="AAA"','','--AAA','Content-Type: multipart/alternative; boundary="BBB"','','--BBB','Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: quoted-printable','','Danke f=C3=BCr Ihren Einkauf','--BBB--','',
 '--AAA','Content-Type: application/pdf','Content-Disposition: attachment; filename*=UTF-8\'\''+encodeURIComponent(file),'Content-Transfer-Encoding: base64','',b64(pdfBytes(label)),'--AAA--',''].join('\r\n'));
const htmlOnly=Buffer.from(['From: Hostinger <billing@hostinger.com>','Subject: Your invoice H-1','Content-Type: text/html; charset=utf-8','','<html><head><style>x{}</style></head><body><h1>Invoice</h1><p>Total '+'EUR 14.27 '.repeat(30)+'</p><script>alert(1)</script></body></html>'].join('\r\n'));
let answer,haikuAnswer={is_receipt:true,reason:''},haikuCalls=0;const extractorFactory=()=>async()=>({result:answer,model:'claude-haiku-5-5',usage:{}});
// Nachgebautes Gmail: liefert die Mails im Postfach, merkt sich, was abgefragt wurde.
let inbox=[],asked=[],loginOk=true,postbox=[],boxAsked=[],fetchedFull=[];
// Label „Klarbuch“ = inbox, Posteingang (INBOX) = postbox. Kopfzeilen und ganze Mails werden getrennt gezählt.
const imapFactory=()=>{let cur='Klarbuch';const box=()=>cur==='INBOX'?postbox:inbox;return {async open(){},async login(){if(!loginOk)throw Object.assign(Error('Invalid credentials'),{imap:'NO [AUTHENTICATIONFAILED] Invalid credentials'});},async select(f){cur=f;return {uidValidity:7};},
 async search(from){(cur==='INBOX'?boxAsked:asked).push(from);return box().map((_,i)=>i+1).filter(u=>u>=from);},async searchSince(day){boxAsked.push('seit '+day);return postbox.map((m,i)=>({u:i+1,d:m.day||'2026-12-05'})).filter(x=>x.d>=day).map(x=>x.u);},
 async fetch(uid){if(cur==='INBOX')fetchedFull.push(uid);const m=box()[uid-1];return m?.raw||m;},async fetchHeader(uid){const m=box()[uid-1],raw=Buffer.from(m?.raw||m),i=raw.indexOf('\r\n\r\n');return raw.subarray(0,i+4);},async close(){}};};
const renderPdf=async html=>{assert.ok(!/<script/i.test(html),'keine Skripte im Mail-PDF');return pdfBytes('html-'+html.length);};
const receiptVault=mem(),mailVault=mem();await receiptVault.set('anthropic','sk-ant-test');
const services=createServices({root,store,worker,origin,environment:{id:'test',testing:true},archiveRoot:path.join(temp,'archive'),driveRoot:null,paymentLinkOptions:{cliEnabled:false},financeOptions:{apiKey:async()=>null},receiptAiOptions:{vault:receiptVault,extractorFactory},mailOptions:{vault:mailVault,imapFactory,renderPdf},assistOptions:{clientFactory:()=>async()=>{haikuCalls++;return {data:haikuAnswer,usage:{}};}}});
services.structure(berlinDate().slice(0,4));
const req=(url,body,o=origin)=>new Request(origin+url,{method:body===undefined?'GET':'POST',headers:{...(o?{Origin:o}:{}),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
const call=async(url,body)=>{const r=await services.route(req(url,body));const v=await r.json();if(r.status!==200)throw Error(v.error);return v;};
const entry=async(o)=>{const f=new FormData();for(const [k,v] of Object.entries({date:'2026-11-17',type:'expense',category:'Software & Abos',classification:'operating',note:'',...o}))f.set(k,v);const r=await worker.fetch(new Request(origin+'/api/entries',{method:'POST',headers:{Origin:origin},body:f}),env);const v=await r.json();assert.equal(r.status,200,v.error);return v.id;};
const adobe={is_receipt:true,direction:'expense',document_type:'Abo-Beleg',vendor:'Adobe',invoice_number:'IEN123',invoice_date:'2026-11-17',currency:'EUR',gross_total:15.46,net_total:12.99,vat_total:2.47,vat_rate:19,description:'Adobe Creative Cloud Foto-Abo',category:'Software & Abos',business_share:100,share_reason:'Geschäftlich',confidence:'hoch',hints:''};
const settle=async()=>{await new Promise(r=>setTimeout(r,20));await services.route(req('/api/local/receipt-ai'));for(let i=0;i<100;i++){const s=await call('/api/local/receipt-ai');if(!s.drafts.some(d=>d.status==='pending'))return s;await new Promise(r=>setTimeout(r,10));}throw Error('hängt');};
const db=store.sqlite;
try{
 // MIME: verschachtelt, Base64, Dateiname nach RFC 2231, kodierter Betreff und Absender
 const m=parseMail(mailWithPdf('Ihre Rechnung für November','a','Rechnung Nov ü.pdf'));
 assert.equal(m.subject,'Ihre Rechnung für November');assert.match(m.from,/^Adobe Systems Software Ireland </);
 assert.equal(m.parts.find(p=>p.type==='text/plain').data.toString(),'Danke für Ihren Einkauf');
 const files=receiptFiles(m);assert.equal(files.length,1);assert.equal(files[0].name,'Rechnung Nov ü.pdf');assert.ok(files[0].bytes.equals(pdfBytes('a')));
 const h=receiptFiles(parseMail(htmlOnly));assert.equal(h.length,1);assert.equal(h[0].type,'text/html');assert.ok(!/<script|<style/i.test(h[0].html));assert.match(h[0].html,/billing@hostinger\.com/);

 // IMAP-Dialog gegen einen nachgebauten Server: Literale, Anführungszeichen im Passwort, nur lesen (PEEK)
 const raw=mailWithPdf('Test','imap');const seen=[];
 const server=net.createServer(s=>{s.write('* OK ready\r\n');let b='';s.on('data',d=>{b+=d;let i;while((i=b.indexOf('\r\n'))>=0){const line=b.slice(0,i);b=b.slice(i+2);seen.push(line);const [tag,...rest]=line.split(' '),c=rest.join(' ');
  if(c.startsWith('LOGIN'))s.write(tag+' OK logged in\r\n');else if(c.startsWith('SELECT'))s.write('* 3 EXISTS\r\n* OK [UIDVALIDITY 42] x\r\n'+tag+' OK [READ-WRITE] done\r\n');
  else if(c.startsWith('UID SEARCH'))s.write('* SEARCH 5 9\r\n'+tag+' OK\r\n');else if(c.startsWith('UID FETCH')){s.write('* 1 FETCH (UID 5 BODY[] {'+raw.length+'}\r\n');s.write(raw);s.write(')\r\n'+tag+' OK\r\n');}
  else if(c.startsWith('LOGOUT')){s.write('* BYE\r\n'+tag+' OK\r\n');s.end();}}});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const client=imapClient({host:'x',connect:()=>net.connect(server.address().port,'127.0.0.1')});
 await client.open();await client.login('mark@example.com','ab"c\\d');assert.equal((await client.select('Klarbuch')).uidValidity,42);
 assert.deepEqual(await client.search(5),[5,9]);assert.ok((await client.fetch(5)).equals(raw));await client.close();server.close();
 assert.ok(seen.some(l=>l.endsWith('LOGIN "mark@example.com" "ab\\"c\\\\d"')));assert.ok(seen.some(l=>l.includes('BODY.PEEK[]')),'Mails bleiben ungelesen');assert.ok(!seen.some(l=>/STORE|EXPUNGE|DELETE|COPY|MOVE/.test(l)),'nichts wird verändert');

 // Einrichten: nur über die Seite, Passwort-Format, nie zurück an den Browser
 await assert.rejects(()=>services.route(req('/api/local/mail-receipts/settings',{user:'a@b.de'},null)),/akzeptiert/);
 await assert.rejects(()=>call('/api/local/mail-receipts/settings',{password:'kurz'}),/16 Buchstaben/);
 await assert.rejects(()=>call('/api/local/mail-receipts/settings',{folder:'Belege ü'}),/Umlaute/);
 let st=await call('/api/local/mail-receipts/settings',{user:'Inhaber@example.com',password:'abcd efgh ijkl mnop',enabled:true});
 assert.equal(st.user,'inhaber@example.com');assert.equal(st.passwordStored,true);assert.ok(!JSON.stringify(st).includes('abcd'));

 // Abbuchung aus dem Bankabgleich ohne Beleg, dazu zwei Mails: Adobe (passt) und Hostinger (keine Buchung)
 const adobeEntry=await entry({description:'Adobe · Creative Cloud Foto-Abo',amount:'15.46',date:'2026-11-18'});
 await entry({description:'IONOS · Domain',amount:'1.50',date:'2026-11-24'});
 inbox=[mailWithPdf('Ihre Adobe-Rechnung','adobe'),htmlOnly];answer=adobe;
 await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));
 let s=await settle();
 let e=db.prepare('SELECT * FROM entries WHERE id=?').get(adobeEntry);assert.ok(e.file_key,'Beleg hängt an der Adobe-Buchung');assert.equal(e.amount,1546);assert.equal(e.description,'Adobe · Creative Cloud Foto-Abo','Buchung selbst bleibt gleich');
 assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE entity_id=? AND reason LIKE 'Beleg aus E-Mail%'").get(adobeEntry).n,1);
 const notes=db.prepare('SELECT kind,title FROM ai_notes ORDER BY created').all();assert.ok(notes.some(n=>n.kind==='gebucht'&&/Adobe/.test(n.title)));
 // Hostinger hat dieselbe KI-Antwort bekommen (Adobe), aber die Buchung hat schon einen Beleg: bleibt als Entwurf und Frage
 assert.equal(s.drafts.filter(d=>d.status==='ready').length,1);assert.equal(s.drafts.find(d=>d.status==='ready').origin.kind,'mail');
 st=await call('/api/local/mail-receipts');assert.equal(st.lastResult.mails,2);assert.equal(st.lastError,null);

 // Zweiter Lauf holt nur Neues; dieselbe Datei wird nicht doppelt eingelesen
 asked=[];inbox.push(mailWithPdf('Nochmal Adobe','adobe'));await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));
 assert.deepEqual(asked,[3]);s=await settle();assert.equal(db.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n,2,'Dublette übersprungen');

 // Mehrdeutig: zwei gleiche Abbuchungen ohne Anbieter-Treffer werden nicht geraten
 await entry({description:'Lastschrift A',amount:'9.99',date:'2026-11-10'});await entry({description:'Lastschrift B',amount:'9.99',date:'2026-11-12'});
 answer={...adobe,vendor:'Unbekannt GmbH',gross_total:9.99,invoice_date:'2026-11-11',description:'Abo'};inbox.push(mailWithPdf('Abo','unklar'));
 await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));await settle();
 assert.equal(db.prepare("SELECT COUNT(*) n FROM entries WHERE description LIKE 'Lastschrift%' AND file_key IS NOT NULL").get().n,0);
 assert.ok(db.prepare("SELECT 1 FROM ai_notes WHERE kind='frage' AND title LIKE 'Welche Buchung%'").get());

 // Ganzer Posteingang (ohne Label): billiger Filter, dann Haiku, Label-Mails nicht doppelt, nicht rückwirkend
 const plainMail=(from,subject,id,{html=false,unsub=false,body='Hallo'}={})=>Buffer.from(['From: '+from,'Subject: '+subject,'Message-ID: <'+id+'>',...(unsub?['List-Unsubscribe: <mailto:x@y>']:[]),'Content-Type: '+(html?'text/html':'text/plain')+'; charset=utf-8','',html?'<p>'+body+' '+'Betrag 27,98 EUR '.repeat(20)+'</p>':body+' '+'x'.repeat(300)].join('\r\n'));
 const withPdf=(from,subject,id,file)=>Buffer.from(mailWithPdf(subject,id,file).toString('latin1').replace(/^From: .*$/m,'From: '+from).replace(/^Message-ID: .*$/m,'Message-ID: <'+id+'>'),'latin1');
 postbox=[
  {raw:plainMail('Alt <alt@example.org>','Rechnung Oktober','alt1'),day:'2026-11-20'},                                                     // vor dem Startdatum: nicht rückwirkend
  {raw:plainMail('Shop <news@shop.de>','20 % Rabatt auf deine nächste Bestellung','n1',{html:true,unsub:true}),day:'2026-12-02'},          // Newsletter: nicht laden
  {raw:plainMail('Vodafone <info@vodafone.example>','Deine Kabel-Rechnung vom 07.12.2026 steht im Internet bereit','v1',{html:true,unsub:true}),day:'2026-12-08'}, // Beleg ohne Anhang → Haiku
  {raw:withPdf('Kollege <k@example.org>','Unterlagen','scan1','Rechnung_4711.pdf'),day:'2026-12-09'},                                     // Anhang mit Rechnungsnamen
  {raw:plainMail('Ich <rechnung@meinefirma.example>','Anzahlungsrechnung RE-1','own1'),day:'2026-12-09'},                                // eigene Ausgangsrechnung: ignorieren
  {raw:plainMail('Oma <oma@example.org>','Hallo','p1'),day:'2026-12-10'},                                                                 // privat: nicht laden
  {raw:withPdf('Kollege <k@example.org>','Fotos','fotos1','Urlaub.pdf'),day:'2026-12-10'},                                              // Anhang ohne Belegnamen: laden, aber kein Beleg
  {raw:mailWithPdf('Ihre Adobe-Rechnung','adobe'),day:'2026-12-10'}                                                                       // schon übers Label eingelesen (gleiche Message-ID)
 ];
 st=await call('/api/local/mail-receipts/settings',{inbox:true,ignoreFrom:['@meinefirma.example']});assert.equal(st.inbox,true);assert.deepEqual(st.ignoreFrom,['@meinefirma.example']);
 const draftsBefore=db.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n;
 answer={...adobe,vendor:'Vodafone',invoice_number:'K-1',gross_total:27.98,invoice_date:'2026-12-07',description:'Kabel'};haikuCalls=0;fetchedFull=[];boxAsked=[];
 await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));await settle();
 st=await call('/api/local/mail-receipts');const ir=st.inboxResult;
 assert.deepEqual(boxAsked,['seit 2026-12-01'],'erster Lauf: ab Startdatum, nicht der ganze Posteingang');
 assert.deepEqual(fetchedFull.sort(),[3,4,7],'nur Vodafone, Scan mit Rechnungsnamen und die Mail mit Anhang ganz geladen');
 assert.equal(ir.cheapSkipped,3,'Newsletter, eigene Rechnung, private Mail ohne KI aussortiert');assert.equal(ir.known,1,'Label-Mail nicht doppelt');
 assert.equal(haikuCalls,1,'nur die Mail ohne Beleg-Anhang geht an Haiku');assert.equal(ir.imported,2);assert.equal(ir.notReceipt,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n,draftsBefore+2);
 assert.ok(db.prepare("SELECT 1 FROM receipt_drafts WHERE json_extract(origin,'$.via')='posteingang' AND json_extract(origin,'$.messageId')='<v1>'").get());
 // Zweiter Lauf: nur Neues; Haiku sagt „kein Beleg“ → nichts eingelesen
 postbox.push({raw:plainMail('Paket <p@versand.example>','Deine Bestellung ist unterwegs','ship1',{html:true}),day:'2026-12-11'});haikuAnswer={is_receipt:false,reason:'Versandinfo'};boxAsked=[];fetchedFull=[];
 await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));await settle();
 st=await call('/api/local/mail-receipts');assert.deepEqual(boxAsked,[postbox.length]);assert.deepEqual(fetchedFull,[postbox.length]);assert.equal(st.inboxResult.aiSkipped,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM receipt_drafts').get().n,draftsBefore+2);
 haikuAnswer={is_receipt:true,reason:''};
 // Haiku-Tageslimit erreicht: Mail bleibt liegen (Stand rückt nicht vor) und kommt beim nächsten Mal dran
 const assist=services.assist||null;
 if(assist?.usage){Object.assign(assist.usage,{day:berlinDate(),calls:300});
  postbox.push({raw:plainMail('Shop <s@shop.example>','Zahlungsbestätigung','pay1',{html:true}),day:'2026-12-11'});boxAsked=[];
  await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));
  st=await call('/api/local/mail-receipts');assert.equal(st.inboxResult.postponed,true);
  Object.assign(assist.usage,{calls:0});boxAsked=[];await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));await settle();
  assert.deepEqual(boxAsked,[postbox.length],'die liegengebliebene Mail wird erneut angesehen');assert.ok(db.prepare("SELECT 1 FROM receipt_drafts WHERE json_extract(origin,'$.messageId')='<pay1>'").get());
 } else throw Error('services.assist fehlt');
 // Falsches App-Passwort: verständlicher Fehler
 loginOk=false;await call('/api/local/mail-receipts/run',{});await new Promise(r=>setTimeout(r,30));
 st=await call('/api/local/mail-receipts');assert.match(st.lastError,/App-Passwort/);
 console.log('Belege per E-Mail: ok');
}finally{store.close?.();fs.rmSync(temp,{recursive:true,force:true});}
