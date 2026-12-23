import assert from 'node:assert/strict';import Anthropic from '@anthropic-ai/sdk';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import worker from '../dist/server/index.js';import {createStore,berlinDate} from '../local-storage.mjs';import {createServices} from '../local-services.mjs';
import {normalizeExtraction,draftFrom,bookingFor,missingFor,validateDraft,detectType,EXTRACTION_SCHEMA,CATEGORIES,friendlyError} from '../local-receipt-ai.mjs';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-receipt-ai-')),origin='http://127.0.0.1:8789',date=berlinDate(),store=createStore(root,path.join(temp,'data')),env={DB:store.DB,BUCKET:store.BUCKET};
// Ohne echten Schlüssel und ohne Netz: ein Speicher im Arbeitsspeicher und eine nachgebaute KI-Antwort.
const secrets=new Map(),vault={async get(id){return secrets.get(id)??null;},async set(id,v){secrets.set(id,v);}};
const calls=[];let answer;
const extractorFactory=({apiKey,model})=>async input=>{calls.push({apiKey,model,...input});if(answer instanceof Error)throw answer;return {result:answer,model,usage:{input:1200,output:150}};};
const services=createServices({root,store,worker,origin,environment:{id:'test',testing:true},archiveRoot:path.join(temp,'archive'),driveRoot:null,paymentLinkOptions:{cliEnabled:false},receiptAiOptions:{vault,extractorFactory}});services.structure(date.slice(0,4));
const req=(url,body,o=origin)=>new Request(origin+url,{method:body===undefined?'GET':'POST',headers:{...(o?{Origin:o}:{}),...(body instanceof FormData?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
async function local(endpoint,body){const r=await services.route(req('/api/local/receipt-ai'+endpoint,body));const v=r.headers.get('Content-Type')?.includes('json')?await r.json():r;if(r.status!==200)throw Error(v.error||r.status);return v;}
const pdf=name=>{const f=new FormData();f.set('file',new File([Buffer.from('%PDF-1.4\n% '+name+'\n%%EOF')],name,{type:'application/pdf'}));return f;};
const settle=async()=>{for(let i=0;i<50;i++){const s=await local('');if(!s.drafts.some(d=>d.status==='pending'))return s;await new Promise(r=>setTimeout(r,10));}throw Error('Auslesen hängt');};
const hostinger={is_receipt:true,direction:'expense',document_type:'Rechnung',vendor:'Hostinger',invoice_number:'HC-123',invoice_date:date,currency:'EUR',gross_total:14.27,net_total:11.99,vat_total:2.28,vat_rate:19,description:'Hostinger Webhosting',category:'Software & Abos',business_share:100,share_reason:'Website',confidence:'hoch',hints:''};
try{
 // Reine Hilfsfunktionen
 assert.equal(EXTRACTION_SCHEMA.additionalProperties,false);assert.deepEqual([...EXTRACTION_SCHEMA.required].sort(),Object.keys(EXTRACTION_SCHEMA.properties).sort());
 const n=normalizeExtraction({...hostinger,business_share:180,category:'Erfunden',invoice_date:'2026-13-45',gross_total:'14.27'});
 assert.equal(n.share,100);assert.equal(n.category,'Sonstiges');assert.equal(n.invoiceDate,'');assert.equal(n.gross,1427);
 const phone=draftFrom(normalizeExtraction({...hostinger,vendor:'mobilfix',gross_total:15,business_share:50,category:'Büro & Telefon'}),'f.pdf');
 assert.deepEqual(bookingFor(phone).amount,750);assert.match(bookingFor(phone).note,/Brutto 15,00 €, davon 50 % geschäftlich/);
 assert.equal(draftFrom(normalizeExtraction({...hostinger,currency:'USD'}),'x.pdf').gross,0,'Fremdwährung wird nicht als Euro übernommen');
 assert.deepEqual(missingFor({...phone,date:'',gross:0}),['Datum','Betrag in Euro']);assert.deepEqual(missingFor({...phone,share:0}),['Privat (0 %), wird nicht gebucht']);
 assert.throws(()=>validateDraft({...phone,date:'2999-01-01'},date),/Zukunft/);assert.throws(()=>validateDraft({...phone,share:101}),/Anteil/);
 assert.equal(detectType('a.pdf',Buffer.from('%PDF-1.7')),'application/pdf');assert.equal(detectType('a.pdf',Buffer.from('<html>')),null);assert.equal(detectType('a.heic',Buffer.from('xx')),null);
 assert.ok(CATEGORIES.includes('Software & Abos'));

 // Ohne Schlüssel: Einrichtung nötig, Upload abgelehnt
 let s=await local('');assert.equal(s.configured,false);assert.equal(s.model,'claude-sonnet-5-5');
 await assert.rejects(()=>local('/upload',pdf('a.pdf')),/API-Schlüssel/);
 await assert.rejects(()=>local('/settings',{apiKey:'falsch'}),/sk-ant-/);
 await assert.rejects(()=>local('/settings',{model:'gpt-4o'}),/Unbekanntes Modell/);
 await assert.rejects(()=>services.route(req('/api/local/receipt-ai/settings',{model:'claude-haiku-5-5'},null)),/akzeptiert/);
 await local('/settings',{apiKey:'sk-ant-api03-'+'x'.repeat(40),model:'claude-haiku-5-5'});
 s=await local('');assert.equal(s.configured,true);assert.equal(s.keySource,'gespeichert');assert.ok(!JSON.stringify(s).includes('xxxxxxxx'),'Schlüssel geht nie an den Browser');
 const only=await local('/settings');assert.deepEqual(Object.keys(only),['configured','keySource','model','models']);assert.deepEqual([only.configured,only.keySource,only.model],[true,'gespeichert','claude-haiku-5-5']);assert.ok(!JSON.stringify(only).includes('xxxxxxxx'));

 // Hochladen, auslesen, prüfen, übernehmen
 await assert.rejects(()=>local('/upload',(()=>{const f=new FormData();f.set('file',new File(['nur text'],'a.pdf'));return f;})()),/PDF, JPG, PNG/);
 answer=hostinger;const first=await local('/upload',pdf('hostinger.pdf'));
 s=await settle();let d=s.drafts.find(x=>x.id===first.id);
 assert.equal(d.status,'ready');assert.equal(calls.at(-1).model,'claude-haiku-5-5');assert.equal(calls.at(-1).contentType,'application/pdf');assert.equal(calls.at(-1).apiKey.slice(0,7),'sk-ant-');
 assert.equal(d.draft.gross,1427);assert.equal(d.booking.amount,1427);assert.deepEqual(d.missing,[]);
 const orig=await services.route(req('/api/local/receipt-ai/'+first.id+'/file'));assert.equal(orig.headers.get('Content-Type'),'application/pdf');
 // Handy-Rechnung: Anteil 50 % von Hand gesetzt
 answer={...hostinger,vendor:'mobilfix',invoice_number:'F-9',gross_total:15,description:'mobilfix Mobilfunk',category:'Büro & Telefon',business_share:50};const second=await local('/upload',pdf('mobilfix.pdf'));
 // Fehler beim Auslesen wird angezeigt und lässt sich wiederholen
 answer=Object.assign(new Error('kaputt'),{status:502});const third=await local('/upload',pdf('defekt.pdf'));
 s=await settle();assert.equal(s.drafts.find(x=>x.id===third.id).status,'error');assert.match(s.drafts.find(x=>x.id===third.id).error,/kaputt/);
 answer={...hostinger,is_receipt:false,vendor:'Urlaubsfoto',gross_total:0,description:''};await local('/'+third.id+'/retry',{});s=await settle();d=s.drafts.find(x=>x.id===third.id);
 assert.equal(d.status,'ready');assert.match(d.error,/nicht wie ein Beleg/);assert.ok(d.missing.includes('Betrag in Euro'));
 // Technische Meldungen der KI kommen nie auf Englisch an
 for(const [status,type,message,expected] of [
  [400,'invalid_request_error','messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.',/konnte die Datei nicht lesen/],[400,'invalid_request_error','The PDF specified is password protected.',/Passwort/],
  [400,'invalid_request_error','image exceeds 5 MB maximum',/zu groß/],[400,'invalid_request_error','Your credit balance is too low to access the Anthropic API.',/Guthaben/],[413,'request_too_large','Request exceeds the maximum size',/zu groß/],
  [401,'authentication_error','invalid x-api-key',/Schlüssel wurde abgelehnt/],[404,'not_found_error','model: claude-x',/Fehler \(404\)/],[429,'rate_limit_error','Number of requests',/Zu viele Anfragen/],[529,'overloaded_error','Overloaded',/überlastet/]
 ]){
  const text=friendlyError(Anthropic.APIError.generate(status,{type:'error',error:{type,message}},undefined,new Headers()));
  assert.match(text,expected);assert.ok(!text.includes(type)&&!text.includes(message)&&!/request_id|\{/.test(text),text);
 }
 answer=Anthropic.APIError.generate(400,{type:'error',error:{type:'invalid_request_error',message:'Could not process image'}},undefined,new Headers());await local('/'+third.id+'/retry',{});s=await settle();
 assert.equal(s.drafts.find(x=>x.id===third.id).error,'Die KI konnte die Datei nicht lesen. Bitte ein klares Foto oder eine andere PDF-Datei nehmen oder von Hand buchen.');
 answer={...hostinger,is_receipt:false,vendor:'Urlaubsfoto',gross_total:0,description:''};await local('/'+third.id+'/retry',{});await settle();
 // Doppelter Upload wird erkannt
 answer=hostinger;const dup=await local('/upload',pdf('hostinger.pdf'));s=await settle();assert.match(s.drafts.find(x=>x.id===dup.id).duplicates.join(' '),/schon einmal hochgeladen/);
 // Bearbeiten mit Versionsschutz
 d=s.drafts.find(x=>x.id===second.id);await assert.rejects(()=>local('/'+second.id+'/update',{version:d.version-1,draft:d.draft}),/inzwischen geändert/);
 const edited=await local('/'+second.id+'/update',{version:d.version,draft:{...d.draft,share:40}});assert.equal(edited.booking.amount,600);
 // Unvollständige Entwürfe werden nicht gebucht, vollständige schon
 let r=await local('/accept',{ids:[first.id,second.id,third.id]});assert.equal(r.booked,2);assert.equal(r.errors.length,1);assert.match(r.errors[0],/Betrag in Euro/);
 const entries=(await (await worker.fetch(req('/api/entries'),env)).json());
 const host=entries.find(e=>e.description==='Hostinger Webhosting'),fr=entries.find(e=>e.description==='mobilfix Mobilfunk');
 assert.equal(host.amount,1427);assert.equal(host.category,'Software & Abos');assert.equal(host.file_name,'hostinger.pdf');assert.match(host.note,/KI-Beleg · Hostinger · Nr\. HC-123/);
 assert.equal(fr.amount,600);assert.match(fr.note,/davon 40 % geschäftlich/);
 const file=await worker.fetch(req('/api/file/'+encodeURIComponent(host.id)),env);assert.equal(file.status,200);assert.match(Buffer.from(await file.arrayBuffer()).toString(),/hostinger\.pdf/);
 await assert.rejects(()=>local('/accept',{ids:[first.id]}).then(x=>{if(x.errors.length)throw Error(x.errors[0]);}),/schon erledigt/);
 // Nach dem Buchen wird ein zweiter Upload als mögliche Doppelbuchung gemeldet
 s=await local('');assert.match(s.drafts.find(x=>x.id===dup.id).duplicates.join(' '),/Ähnliche Buchung vorhanden: Hostinger Webhosting/);
 // Verwerfen löscht die Datei
 await local('/'+dup.id+'/discard',{});s=await local('');assert.ok(!s.drafts.some(x=>x.id===dup.id));await assert.rejects(()=>local('/'+dup.id+'/file'),/nicht gefunden/);
 assert.equal(store.sqlite.prepare("SELECT COUNT(*) n FROM receipt_drafts WHERE file IS NOT NULL AND status IN ('accepted','discarded')").get().n,0);
 // Belegsammlung: verständliche Namen aus eigenen Daten, Vertrag über contract-sync, KI für Unklares, Umbenennen
 const lib=async()=>{const x=await services.route(req('/api/local/receipts/library?year='+date.slice(0,4)));assert.equal(x.status,200);return x.json();};
 store.sqlite.prepare("INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES ('website-contract-abc','Vertrag-MM-20261106-7A513E71-V1.pdf','contract','receipts/c-abc','application/pdf',?)").run(date+'T10:00:00Z');
 store.sqlite.prepare("INSERT INTO settings (key,value) VALUES ('contract-sync/contract/abc',?)").run(JSON.stringify({documentId:'website-contract-abc',customer:'Anton Muster'}));
 await store.BUCKET.put('receipts/scan-1',Buffer.from('%PDF-1.4\n%%EOF'),{httpMetadata:{contentType:'application/pdf'}});
 store.sqlite.prepare("INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES ('doc-scan','2026-12-09_1591429365-export.pdf','Beleg','receipts/scan-1','application/pdf',?)").run(date+'T11:00:00Z');
 answer={...hostinger,vendor:'Seobility',description:'SEO-Tool Premium Abo',document_type:'Rechnung'};
 let L=await lib();
 const contract=L.documents.find(x=>x.id==='website-contract-abc');assert.equal(contract.title,'Anton Muster');assert.equal(contract.kind,'Vertrag');assert.equal(contract.date,'2026-11-06');assert.ok(contract.clear);
 assert.equal(L.receipts.find(x=>x.id===host.id).title,'Hostinger');assert.equal(L.receipts.find(x=>x.id===host.id).party,'Hostinger Webhosting');assert.ok(L.missing.every(x=>x.title!=='Hostinger Webhosting'));
 await services.receiptAi?.namingSettled?.();for(let i=0;i<50&&(L=await lib()).naming;i++)await new Promise(r=>setTimeout(r,10));
 const scan=L.documents.find(x=>x.id==='doc-scan');assert.equal(scan.title,'Seobility');assert.equal(scan.origin,'ki');assert.equal(scan.party,'SEO-Tool Premium Abo');
 assert.equal(calls.filter(c=>c.fileName==='2026-12-09_1591429365-export.pdf').length,1,'jede Datei wird nur einmal benannt');
 await assert.rejects(()=>services.route(req('/api/local/receipts/document/doc-scan/name',{title:'x'},null)),/akzeptiert/);
 let x=await services.route(req('/api/local/receipts/entry/'+encodeURIComponent(host.id)+'/name',{title:'Hostinger Website',party:'Website-Hosting',kind:'Rechnung'}));assert.equal(x.status,200);
 L=await lib();assert.equal(L.receipts.find(y=>y.id===host.id).title,'Hostinger Website');assert.equal(L.receipts.find(y=>y.id===host.id).origin,'hand');
 x=await services.route(req('/api/local/receipts/entry/'+encodeURIComponent(host.id)+'/name',{title:''}));L=await lib();assert.equal(L.receipts.find(y=>y.id===host.id).title,'Hostinger');
 await assert.rejects(()=>services.route(req('/api/local/receipts/entry/gibtsnicht/name',{title:'a'})),/nicht gefunden/);
 // Seite und Stile werden ausgeliefert
 for(const p of ['/receipt-ai.js','/receipt-ai.css','/receipts-page.js'])assert.equal((await services.route(req(p))).status,200);
 console.log('PASS: Belegsammlung mit Namen, Schema, Normalisierung, Anteil, Fremdwährung, Schlüssel bleibt serverseitig, Upload-Prüfung, Auslesen im Hintergrund, Fehler und Wiederholen, Doppelte erkennen, Versionsschutz, nur vollständige Entwürfe buchen, Beleg an der Buchung, Verwerfen');
}finally{await new Promise(r=>setTimeout(r,20));services.stop();store.close();fs.rmSync(temp,{recursive:true,force:true});}
