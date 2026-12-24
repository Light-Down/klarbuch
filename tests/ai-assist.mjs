// Haiku-Helfer: Kategorie aus dem Verlauf/KI, Monats-Check, Mail-Vorfilter, gelernte Bank-Regeln.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createStore} from '../server/store/storage.ts';
import {createAssist,categoryFromHistory,monthFindings,squash} from '../server/ai/assist.ts';
import {createBank} from '../server/bank/bank.ts';
import {parseMail,createMailReceipts} from '../server/receipts/mail-receipts.ts';

// ---- Verlauf ----
const hist=[{description:'Hostinger Webhosting November',type:'expense',category:'Software & Abos',classification:'operating'},{description:'Hostinger Webhosting Oktober',type:'expense',category:'Software & Abos',classification:'operating'},{description:'Rewe Einkauf',type:'expense',category:'Sonstiges',classification:'private'},{description:'Rewe Einkauf',type:'expense',category:'Sonstiges',classification:'private'}];
let h=categoryFromHistory(hist,{type:'expense',description:'Hostinger Webhosting Dezember'});assert.equal(h.category,'Software & Abos');assert.equal(h.source,'verlauf');
h=categoryFromHistory(hist,{type:'expense',description:'REWE Einkauf'});assert.equal(h.classification,'private');assert.equal(h.count,2);
assert.equal(categoryFromHistory(hist,{type:'income',description:'Hostinger Webhosting Dezember'}),null);
assert.equal(categoryFromHistory(hist,{type:'expense',description:'Objektiv Sigma 35mm'}),null);

// ---- Monats-Check ohne KI ----
const E=(id,date,description,amount,extra={})=>({id,date,description,type:'expense',amount,category:'Software & Abos',classification:'operating',file_name:'x.pdf',archived:0,...extra});
const entries=[E('a1','2026-09-03','Hostinger Webhosting',1427),E('a2','2026-10-03','Hostinger Webhosting',1427),E('a3','2026-11-03','Hostinger Webhosting',1427),
 E('b1','2026-12-05','Adobe Creative Cloud',2399),E('b2','2026-12-06','Adobe CC Abo',2399),E('c1','2026-12-08','Kamera-Gurt',1999,{file_name:null}),E('p1','2026-12-09','Rewe',5000,{file_name:null,classification:'private'})];
let f=monthFindings({month:'2026-12',entries,today:'2026-12-10',bank:[{date:'2026-12-02',amount:-900,party:'Amazon',text:'',status:'open'}],drafts:[{status:'ready'}]});
const kinds=f.map(x=>x.kind).sort();assert.deepEqual(kinds,['abo','bank','beleg','doppelt','entwurf']);
assert.deepEqual(f.find(x=>x.kind==='beleg').entryIds,['c1']);assert.deepEqual(f.find(x=>x.kind==='doppelt').entryIds.sort(),['b1','b2']);assert.match(f.find(x=>x.kind==='abo').title,/Hostinger.*Dezember/);
// Am 2. Dezember ist Hostinger (sonst am 3.) noch nicht überfällig.
assert.ok(!monthFindings({month:'2026-12',entries,today:'2026-12-02'}).some(x=>x.kind==='abo'));

// ---- Service mit falscher KI ----
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-assist-')),root=path.resolve(import.meta.dirname,'..'),store=createStore(root,path.join(temp,'data'));
const calls=[];let reply=null;
const clientFactory=({apiKey})=>async args=>{calls.push({apiKey,...args});const r=typeof reply==='function'?reply(args):reply;if(r instanceof Error)throw r;return {data:r,usage:{input:10,output:2}};};
let key='sk-ant-test';
const assist=createAssist({store,apiKey:async()=>key,clientFactory,today:()=>'2026-12-10'});
const ins=store.sqlite.prepare("INSERT INTO entries (id,date,description,type,amount,category,note,file_name,created,classification) VALUES (?,?,?,?,?,?,'',?,?,?)");
ins.run('e1','2026-11-03','Hostinger Webhosting','expense',1427,'Software & Abos','h.pdf','2026-11-03T00:00:00Z','operating');
ins.run('e2','2026-12-04','Adobe Creative Cloud','expense',2399,'Sonstiges',null,'2026-12-04T00:00:00Z','operating');
const origin='http://127.0.0.1:8789',post=(p,b,o=origin)=>assist.route(new Request(origin+p,{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify(b)})).then(r=>r.json()),get=p=>assist.route(new Request(origin+p)).then(r=>r.json());
const cats=['Software & Abos','Büro & Telefon','Sonstiges'];
let out=await post('/api/local/assist/category',{type:'expense',description:'Hostinger Webhosting Januar',categories:cats});assert.equal(out.suggestion.source,'verlauf');assert.equal(calls.length,0,'Verlauf braucht keine KI');
reply={category:'Büro & Telefon',private:false,reason:'Telefonvertrag'};out=await post('/api/local/assist/category',{type:'expense',description:'Telekom Mobilfunk',categories:cats});assert.equal(out.suggestion.category,'Büro & Telefon');assert.equal(out.suggestion.source,'ki');assert.equal(calls.at(-1).apiKey,'sk-ant-test');assert.ok(JSON.stringify(calls.at(-1).payload).includes('Telekom'));
reply={category:'Erfunden',private:false,reason:''};out=await post('/api/local/assist/category',{type:'expense',description:'Etwas Neues',categories:cats});assert.equal(out.suggestion,null,'nur Kategorien aus der Liste');
reply=new Error('down');out=await post('/api/local/assist/category',{type:'expense',description:'Noch was',categories:cats});assert.equal(out.suggestion,null);
key=null;const before=calls.length;out=await post('/api/local/assist/category',{type:'expense',description:'Ohne Schlüssel',categories:cats});assert.equal(out.suggestion,null);assert.equal(calls.length,before);key='sk-ant-test';
await assert.rejects(()=>post('/api/local/assist/category',{},'http://evil.invalid'),/akzeptiert/);

// Monats-Check mit KI: nur bekannte IDs, Fehler fallen auf die Prüfung ohne KI zurück.
reply={findings:[{id:'e2',issue:'Adobe ist ein Software-Abo.',suggestion:'Kategorie Software & Abos'},{id:'gibtsnicht',issue:'x',suggestion:'y'}]};
let mc=await get('/api/local/assist/month-check?month=2026-12&ai=1');assert.equal(mc.ai.status,'ok');assert.equal(mc.ai.count,1);assert.ok(mc.items.some(i=>i.kind==='ki'&&i.entryIds[0]==='e2'));assert.ok(mc.items.some(i=>i.kind==='beleg'));
reply=new Error('down');mc=await get('/api/local/assist/month-check?month=2026-12&ai=1');assert.equal(mc.ai.status,'fehler');assert.ok(mc.items.some(i=>i.kind==='beleg'));
mc=await get('/api/local/assist/month-check?month=2026-12');assert.equal(mc.ai,null);
await assert.rejects(()=>get('/api/local/assist/month-check?month=2026-13'),/Ungültiger Monat/);

// Mail-Vorfilter
const mail=raw=>parseMail(Buffer.from(raw.join('\r\n')));
reply={is_receipt:false,reason:'Newsletter'};let v=await assist.mailPrefilter(mail(['From: Shop <news@shop.de>','Subject: 20 % auf alles','Content-Type: text/html; charset=utf-8','','<html><body><p>Nur heute!</p></body></html>']));assert.deepEqual(v,{receipt:false,reason:'Newsletter'});assert.ok(calls.at(-1).payload.text.includes('Nur heute'));
reply={is_receipt:true,reason:'Rechnung'};v=await assist.mailPrefilter(mail(['From: a@b.de','Subject: Rechnung','Content-Type: text/plain','','Betrag 10 EUR']));assert.equal(v.receipt,true);
reply=new Error('down');v=await assist.mailPrefilter(mail(['From: a@b.de','Subject: x','Content-Type: text/plain','','y']));assert.equal(v.receipt,true,'im Zweifel einlesen');

// ---- Gelernte Bank-Regeln ----
const bank=createBank({store,worker:null,origin,learnedRule:t=>assist.learnedRule(t),vault:{async get(){return null},async set(){}},aiVault:{async get(){return null},async set(){}}});
const tx=store.sqlite.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,decision,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
const dec=d=>JSON.stringify(d),exp={kind:'expense',description:'Hostinger Webhosting',category:'Software & Abos',share:100};
tx.run('t1','acc','2026-09-03',-1427,'EUR','HOSTINGER INTERNATIONAL','', 'Rechnung 1','booked',dec(exp),'x','x');
tx.run('t2','acc','2026-10-03',-1427,'EUR','Hostinger International','', 'Rechnung 2','booked',dec(exp),'x','x');
let rs=await get('/api/local/assist/bank-rules');assert.equal(rs.suggestions.length,0,'erst ab drei gleichen');
tx.run('t3','acc','2026-11-03',-1427,'EUR','Hostinger International','', 'Rechnung 3','booked',dec(exp),'x','x');
tx.run('s1','acc','2026-11-01',-500,'EUR','Spotify','', '','ignored',dec({kind:'private',reason:''}),'x','x');tx.run('s2','acc','2026-10-01',-500,'EUR','Spotify','', '','ignored',dec({kind:'private',reason:''}),'x','x');tx.run('s3','acc','2026-09-01',-500,'EUR','Spotify','', '','booked',dec({...exp,description:'Spotify'}),'x','x');
tx.run('o1','acc','2026-12-03',-1427,'EUR','Hostinger International','', 'Rechnung 4','open',null,'x','x');
rs=await get('/api/local/assist/bank-rules');assert.equal(rs.suggestions.length,1,'Spotify uneinheitlich, kein Vorschlag');const sg=rs.suggestions[0];assert.equal(sg.key,squash('Hostinger International'));assert.equal(sg.count,3);assert.equal(sg.category,'Software & Abos');
out=await post('/api/local/assist/bank-rules',{action:'accept',key:sg.key,direction:'out'});assert.equal(out.applied,1);
assert.equal(JSON.parse(store.sqlite.prepare("SELECT suggestion FROM bank_transactions WHERE id='o1'").get().suggestion).rule,sg.key);
assert.equal((await get('/api/local/assist/bank-rules')).suggestions.length,0);
// Neuer Umsatz bekommt den Regel-Vorschlag ohne KI (suggest läuft über ruleSuggestion || learnedRule).
tx.run('o2','acc','2027-01-03',-1500,'EUR','Hostinger International','', 'Rechnung 5','open',null,'x','x');await bank.suggest(['o2']);
const s2=JSON.parse(store.sqlite.prepare("SELECT suggestion FROM bank_transactions WHERE id='o2'").get().suggestion);assert.equal(s2.kind,'expense');assert.equal(s2.source,'regel');assert.equal(s2.auto,true);assert.equal(s2.description,'Hostinger Webhosting');
assert.equal(assist.learnedRule({amount:1427,party:'Hostinger International',text:''}),null,'Regel gilt nur für Abbuchungen');
await assert.rejects(()=>post('/api/local/assist/bank-rules',{action:'accept',key:sg.key,direction:'out'}),/nicht mehr aktuell/);
out=await post('/api/local/assist/bank-rules',{action:'delete',key:sg.key,direction:'out'});assert.equal(out.ok,true);assert.equal(assist.learnedRule({amount:-1,party:'Hostinger International',text:''}),null);
rs=await get('/api/local/assist/bank-rules');assert.equal(rs.suggestions.length,1);out=await post('/api/local/assist/bank-rules',{action:'dismiss',key:sg.key,direction:'out'});assert.equal((await get('/api/local/assist/bank-rules')).suggestions.length,0);
// Abholschleife: Newsletter ohne Anhang wird aussortiert, Mail mit PDF geht ohne Rückfrage durch.
{const ingested=[],mem=new Map(),vault={async get(k){return mem.get(k)??null},async set(k,v){mem.set(k,v)}};
 const pdf=Buffer.from('%PDF-1.4\n'+'x'.repeat(400));
 const inbox=[['From: Shop <news@shop.de>','Subject: Sale','Content-Type: text/html; charset=utf-8','','<p>'+'Nur heute! '.repeat(30)+'</p>'].join('\r\n'),
  ['From: Hostinger <b@h.com>','Subject: Invoice','MIME-Version: 1.0','Content-Type: multipart/mixed; boundary="A"','','--A','Content-Type: text/plain','','Siehe Anhang','--A','Content-Type: application/pdf','Content-Disposition: attachment; filename="r.pdf"','Content-Transfer-Encoding: base64','',pdf.toString('base64'),'--A--',''].join('\r\n')].map(x=>Buffer.from(x));
 const imapFactory=()=>({async open(){},async login(){},async select(){return {uidValidity:1}},async search(from){return inbox.map((_,i)=>i+1).filter(u=>u>=from)},async fetch(u){return inbox[u-1]},async close(){}});
 const asked=[];const mr=createMailReceipts({store,receiptAi:{ingest(f){ingested.push(f.name);return true}},renderPdf:async()=>pdf,workDir:temp,vault,imapFactory,prefilter:async m=>{asked.push(m.subject);return {receipt:false,reason:'Werbung'}}});
 const r=await mr.route(new Request(origin+'/api/local/mail-receipts/settings',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({user:'m@example.com',folder:'Klarbuch',enabled:true,password:'abcdabcdabcdabcd'})}));assert.equal(r.status,200);
 const res=await mr.run();assert.equal(res.mails,2);assert.equal(res.imported,1);assert.equal(res.skipped,1);assert.deepEqual(asked,['Sale'],'nur die Mail ohne Anhang wird gefragt');assert.deepEqual(ingested,['r.pdf']);
 const st=await mr.status();assert.equal(st.lastResult.skipped,1);assert.equal(st.lastResult.skippedList[0].reason,'Werbung');}
const usage=await get('/api/local/assist/usage');assert.equal(usage.model,'claude-haiku-5-5');assert.ok(usage.calls>0);
store.close();fs.rmSync(temp,{recursive:true,force:true});
console.log('PASS: Kategorie aus Verlauf und KI, Monats-Check (Belege, Dubletten, Abos, Bank, Entwürfe, KI-Prüfung), Mail-Vorfilter, gelernte Bank-Regeln');
