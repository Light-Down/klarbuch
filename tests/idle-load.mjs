// Leerlauf-Last: schneller Vertrags-Check ohne Datenbank-Schreiben, Import neuer Verträge im nächsten Check,
// billiger needsBackup-Fingerabdruck, Viertelstunden-Aufgaben ohne Schreiben, verkleinerte Logos, schlanke Protokoll-Liste.
// Keine echten Mails, Bankabrufe oder Stripe-Aufrufe: Website, SMTP und Stripe sind nachgebaut.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import zlib from 'node:zlib';
import worker from '../server/app/worker.ts';import {createStore,sha} from '../server/store/storage.ts';import {createServices} from '../server/app/services.ts';import {settingsStore} from '../server/store/secrets.ts';
import {decodePng,logoInfo,migrateStoredLogos,LOGO_MAX_WIDTH} from '../server/invoices/logo.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-idle-')),origin='http://127.0.0.1:8787',account='acct_fixture';
if(!process.env.KLARBUCH_CHROME&&!fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')){const runner=path.join(temp,'renderer');fs.writeFileSync(runner,'#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) t="${a#--print-to-pdf=}";; esac; done\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$t"\n',{mode:0o700});process.env.KLARBUCH_CHROME=runner;}
const store=createStore(root,path.join(temp,'main')),env={DB:store.DB,BUCKET:store.BUCKET},settings=settingsStore(store);
const liveKey='rk_live_'+'a'.repeat(32),memory=new Map([['smtp:x','y']]),vault={get:async id=>memory.get(id)||null,set:async(id,v)=>memory.set(id,v)};
const pdf=Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF'),sourceId='fixture-source';
let mails=[],contracts=[],siteCalls=0;
const transportFactory=()=>({verify:async()=>{},sendMail:async msg=>{mails.push(msg);return {accepted:msg.envelope.to,messageId:'<fixture@local>'};},close(){}});
const make=(id,acceptedAt)=>({id:id.repeat(32),reference:'MM-20261209-'+id.repeat(8).toUpperCase()+'-V1',acceptedAt,pdfHash:sha(pdf),withdrawn:false,sandbox:false,customer:{name:'Kunde '+id,street:'Testweg 1',postal_code:'60311',city:'Frankfurt',country:'Deutschland',email:id+'@example.invalid'},package:{name:'Match-Magnet',services:'90 Min. Foto-Walk',price_cents:34900,appointment_date:'2026-12-30',deposit_required:true}});
const fetchImpl=async(url,options)=>{const u=new URL(url);
 if(u.hostname==='matchmaker-frankfurt.de'){siteCalls++;if(u.searchParams.has('document'))return Response.json({sha256:sha(pdf),base64:pdf.toString('base64')});if(u.searchParams.has('leads'))return Response.json({version:1,environment:'production',sourceId,leads:[],hasMore:false});const t=Number(u.searchParams.get('afterTime')),id=u.searchParams.get('afterId');return Response.json({version:1,environment:'production',sourceId,contracts:contracts.filter(v=>v.acceptedAt>t||(v.acceptedAt===t&&v.id>id)).sort((x,y)=>x.acceptedAt-y.acceptedAt||(x.id<y.id?-1:1)),hasMore:false});}
 if(u.pathname==='/v1/account')return Response.json({id:account});if(u.pathname==='/v1/balance')return Response.json({livemode:true});if(u.pathname==='/v1/balance_transactions'||u.pathname==='/v1/checkout/sessions')return Response.json({object:'list',data:[],has_more:false});
 throw Error('unexpected request '+u.pathname);};
const config={url:'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php',sourceId,autoSendAdvance:true,autoSendSince:'2000-01-01T00:00:00Z'};
const options={root,store,worker,archiveRoot:path.join(temp,'archive'),driveRoot:path.join(temp,'drive'),environment:{id:'main',testing:false},origin,
 deliveryOptions:{vault,transportFactory},contractSyncOptions:{fetchImpl,configOverride:config,tokenOverride:'fixture-token'},
 paymentLinkOptions:{credentials:{get:async()=>liveKey,set:async()=>{}},readCredentials:{get:async()=>({account,key:liveKey})},fetchImpl,cliEnabled:false},stripeOptions:{credentials:{get:async()=>({account,key:liveKey})},fetchImpl}};
fs.mkdirSync(options.driveRoot);
const services=createServices(options);services.structure('2026');
async function local(endpoint,body){const r=await services.route(new Request(origin+'/api/local/'+endpoint,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}));const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
async function api(endpoint,body){const req=await services.prepareRequest(new Request(origin+'/api/'+endpoint,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}));const r=await worker.fetch(req,env),v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
const changes=()=>store.sqlite.prepare('SELECT total_changes() n').get().n;
const invoiceFor=c=>store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(settings.get('contract-sync/contract/'+c.id)?.invoiceId);

// Großes RGBA-PNG (1800×900, Verlauf mit Transparenz), wie ein frisch exportiertes Logo.
function bigPng(w=1800,h=900){const raw=Buffer.alloc((w*4+1)*h);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const o=y*(w*4+1)+1+x*4,inside=((x-900)**2/700**2+(y-450)**2/350**2)<1;raw[o]=inside?(x>>3)&255:0;raw[o+1]=inside?(y>>2)&255:0;raw[o+2]=40;raw[o+3]=inside?255:(x%97<3?128:0);}
 const chunk=(t,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const body=Buffer.concat([Buffer.from(t,'latin1'),d]);const c=Buffer.alloc(4);c.writeUInt32BE(zlib.crc32(body));return Buffer.concat([l,body,c]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);}
const big='data:image/png;base64,'+bigPng().toString('base64');

try{
 // 1. Logo wird beim Speichern des Markenprofils verkleinert (Datei selbst, Format bleibt PNG).
 await api('sender',{sender:'Erika Beispiel',address:'Teststraße 1',taxId:'TEST',iban:'',email:'inhaber@matchmaker-frankfurt.de'});
 assert.ok(Buffer.from(big.split(',')[1],'base64').length>40000,'Ausgangslogo ist groß');
 await local('invoice-profiles',{name:'Matchmaker Frankfurt',from:'inhaber@matchmaker-frankfurt.de',color:'#ff0044',text:'Hallo,\nanbei deine Rechnung.',invoiceDesign:'matchmaker-v1',invoiceClosing:'Viele Grüße',logo:big,smtp:{host:'smtp.example.de',port:465,user:'inhaber@matchmaker-frankfurt.de'},password:'fixture-password'});
 const profile=settings.list('delivery/profile/')[0],info=logoInfo(profile.logo);
 assert.match(profile.logo,/^data:image\/png;base64,/);assert.ok(info.width<=LOGO_MAX_WIDTH&&info.height<=300,JSON.stringify(info));
 const decoded=decodePng(Buffer.from(profile.logo.split(',')[1],'base64'));assert.equal(decoded.width,info.width);
 console.log('Logo beim Hochladen:',Buffer.from(big.split(',')[1],'base64').length,'→',info.bytes,'Bytes',info.width+'×'+info.height);

 // 2. Voller Abgleich importiert und versendet den ersten Vertrag.
 const t0=1796800000,a=make('a',t0);contracts.push(a);
 const full=await services.contractSync();assert.equal(full.ok,true,JSON.stringify(full));assert.equal(full.imported,1);assert.equal(mails.length,1);
 assert.deepEqual(settings.get('contract-sync/cursor'),{time:t0,id:a.id});

 // 3. Schneller Check ohne neue Verträge: ein Website-Aufruf, kein einziger Schreibvorgang in der Datenbank.
 const before=changes(),calls=siteCalls;
 for(let i=0;i<3;i++){const r=await services.contractQuick();assert.equal(r.quick,true);assert.equal(r.imported,0);}
 assert.equal(changes(),before,'quickCheck ohne neue Verträge schreibt nichts');assert.equal(siteCalls-calls,3,'genau ein Abruf je Check');

 // 4. Neuer Vertrag wird im nächsten schnellen Check importiert und die Anzahlungsrechnung versendet.
 const b=make('b',t0+600);contracts.push(b);
 const rb=await services.contractQuick();assert.equal(rb.imported,1,JSON.stringify(rb));assert.match(invoiceFor(b).number,/^RE-\d{4}-/);assert.equal(mails.length,2);
 assert.equal(settings.get('contract-sync/contract/'+b.id).autoDelivery.state,'sent');assert.deepEqual(settings.get('contract-sync/cursor'),{time:b.acceptedAt,id:b.id});
 // Spät eingetragene Unterschrift (10 Minuten vor dem Cursor) wird dank Sicherheitsabstand trotzdem gefunden.
 const c=make('c',t0+60);contracts.push(c);
 const rc=await services.contractQuick();assert.equal(rc.imported,1,JSON.stringify(rc));assert.equal(mails.length,3);
 const after=changes();await services.contractQuick();assert.equal(changes(),after,'danach wieder still');

 // 5. needsBackup: nach der Sicherung billig und false; eine frische Instanz rechnet ungecacht dasselbe.
 await services.reconcile();await services.backup('Test');
 let t=performance.now();assert.equal(services.needsBackup(),false);const firstMs=performance.now()-t;
 t=performance.now();for(let i=0;i<20;i++)assert.equal(services.needsBackup(),false);const cachedMs=(performance.now()-t)/20;
 const fresh=createServices(options);assert.equal(fresh.needsBackup(),false,'Cache liefert denselben Fingerabdruck wie die volle Berechnung');
 console.log('needsBackup erster Aufruf',firstMs.toFixed(1),'ms, danach',cachedMs.toFixed(2),'ms');
 settings.set('test/change',{x:1});assert.equal(services.needsBackup(),true,'Änderung wird erkannt');
 await services.backup('Test 1b');assert.equal(services.needsBackup(),false);
 await api('sender',{sender:'Erika Beispiel',address:'Teststraße 2',taxId:'TEST',iban:'',email:'inhaber@matchmaker-frankfurt.de'});assert.equal(services.needsBackup(),true,'Änderung über die Rechnungs-API (store.DB) wird sofort erkannt');
 settings.set('test/change',{x:1});await services.backup('Test 2');assert.equal(services.needsBackup(),false);
 fs.writeFileSync(path.join(options.archiveRoot,'2026','Berichte','neu.txt'),'x');assert.equal(services.needsBackup(),true,'neue Ablagedatei wird erkannt');
 await services.backup('Test 3');

 // 6. Viertelstunden-Aufgaben ohne Änderungen: kein Schreiben in die Datenbank, keine neue Sicherung nötig.
 await services.periodic();const p0=changes();await services.periodic();await services.periodic();
 assert.equal(changes(),p0,'periodic schreibt ohne Änderungen nichts');assert.equal(services.needsBackup(),false);

 // 7. Bestehende Entwürfe bekommen das kleine Logo, ausgestellte Rechnungen bleiben unverändert.
 const draft=store.sqlite.prepare('SELECT * FROM invoices WHERE number IS NULL').get();
 const issued=invoiceFor(b);
 const withBig=row=>{const d=JSON.parse(row.data);d.brandSnapshot={...d.brandSnapshot,logo:big};return JSON.stringify(d);};
 let draftRow=draft;
 if(!draftRow){const d=make('d',t0+700);d.package.deposit_required=false;contracts.push(d);await services.contractQuick();draftRow=invoiceFor(d);assert.equal(draftRow.number,null);}
 store.sqlite.prepare('UPDATE invoices SET data=? WHERE id=?').run(withBig(draftRow),draftRow.id);
 const issuedData=issued.data;
 const migrated=migrateStoredLogos(store);
 assert.ok(migrated.some(m=>m.invoice===draftRow.id),JSON.stringify(migrated));
 assert.ok(logoInfo(JSON.parse(store.sqlite.prepare('SELECT data FROM invoices WHERE id=?').get(draftRow.id).data).brandSnapshot.logo).bytes<40000);
 assert.equal(store.sqlite.prepare('SELECT data FROM invoices WHERE id=?').get(issued.id).data,issuedData,'ausgestellte Rechnung unverändert');
 assert.deepEqual(migrateStoredLogos(store),[],'zweiter Lauf ändert nichts');

 // 8. Protokoll-Liste ohne Vorher/Nachher; Details einzeln abrufbar.
 const list=await api('audit');assert.ok(list.length>3);assert.ok(list.every(x=>!('before_json' in x)&&!('after_json' in x)));
 const one=list.find(x=>x.has_after);const detail=await api('audit/'+encodeURIComponent(one.id));assert.equal(detail.id,one.id);assert.ok(detail.after_json);
 const fullSize=JSON.stringify(store.sqlite.prepare('SELECT * FROM audit_events').all()).length,listSize=JSON.stringify(list).length;
 console.log('Protokoll-Liste',listSize,'statt',fullSize,'Bytes');assert.ok(listSize<fullSize/2);
 console.log('PASS: Leerlauf-Last (schneller Vertrags-Check, needsBackup-Cache, periodic, Logo, Protokoll)');
}finally{services.stop?.();store.close();fs.rmSync(temp,{recursive:true,force:true});}
