// Automatic deposit invoice after a website contract: issued once, mailed once
// to the customer (plus archive BCC), never for old or adopted contracts.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import worker from '../server/app/worker.ts';import {createStore,sha} from '../server/store/storage.ts';import {createServices} from '../server/app/services.ts';import {settingsStore} from '../server/store/secrets.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-autosend-')),origin='http://127.0.0.1:8787',account='acct_fixture';
// Without Chrome (CI/Linux) a stand-in renderer writes a minimal PDF; the flow under test is issue, journal and mail.
if(!process.env.KLARBUCH_CHROME&&!fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')){const runner=path.join(temp,'renderer');fs.writeFileSync(runner,'#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) t="${a#--print-to-pdf=}";; esac; done\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$t"\n',{mode:0o700});process.env.KLARBUCH_CHROME=runner;}
const store=createStore(root,path.join(temp,'main')),env={DB:store.DB,BUCKET:store.BUCKET},settings=settingsStore(store);
const secret='fixture-password',liveKey='rk_live_'+'a'.repeat(32),memory=new Map(),vault={get:async id=>memory.get(id)||null,set:async(id,v)=>memory.set(id,v)};
const pdf=Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF'),sourceId='fixture-source';
let mails=[],smtpMode='ok',contracts=[];
const transportFactory=()=>({verify:async()=>{},sendMail:async msg=>{if(smtpMode==='unknown')throw Object.assign(Error('timeout'),{code:'ETIMEDOUT'});mails.push(msg);return {accepted:msg.envelope.to,messageId:'<fixture@local>'};},close(){}});
const make=(id,deposit=true)=>({id:id.repeat(32),reference:'MM-20261209-'+id.repeat(8).toUpperCase()+'-V1',acceptedAt:1796800000,pdfHash:sha(pdf),withdrawn:false,sandbox:false,customer:{name:'Kunde '+id,street:'Testweg 1',postal_code:'60311',city:'Frankfurt',country:'Deutschland',email:id+'@example.invalid'},package:{name:'Match-Magnet',services:'90 Min. Foto-Walk',price_cents:34900,appointment_date:'2026-12-30',deposit_required:deposit}});
const fetchImpl=async(url,options)=>{const u=new URL(url);
 if(u.hostname==='matchmaker-frankfurt.de'){assert.equal(options.headers.Authorization,'Bearer fixture-token');if(u.searchParams.has('document'))return Response.json({sha256:sha(pdf),base64:pdf.toString('base64')});if(u.searchParams.has('leads'))return Response.json({version:1,environment:'production',sourceId,leads:[],hasMore:false});const t=Number(u.searchParams.get('afterTime')),id=u.searchParams.get('afterId');return Response.json({version:1,environment:'production',sourceId,contracts:contracts.filter(v=>v.acceptedAt>t||(v.acceptedAt===t&&v.id>id)).sort((x,y)=>x.acceptedAt-y.acceptedAt||(x.id<y.id?-1:1)),hasMore:false});}
 if(u.pathname==='/v1/account')return Response.json({id:account});if(u.pathname==='/v1/balance')return Response.json({livemode:true});if(u.pathname==='/v1/balance_transactions'||u.pathname==='/v1/checkout/sessions')return Response.json({object:'list',data:[],has_more:false});
 throw Error('unexpected request '+u.pathname);};
const config={url:'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php',sourceId,autoSendAdvance:true,autoSendSince:'2999-01-01T00:00:00Z'};
const services=createServices({root,store,worker,archiveRoot:path.join(temp,'archive'),driveRoot:path.join(temp,'drive'),environment:{id:'main',testing:false},origin,
 deliveryOptions:{vault,transportFactory},contractSyncOptions:{fetchImpl,configOverride:config,tokenOverride:'fixture-token'},
 paymentLinkOptions:{credentials:{get:async()=>liveKey,set:async()=>{}},readCredentials:{get:async()=>({account,key:liveKey})},fetchImpl,cliEnabled:false},stripeOptions:{credentials:{get:async()=>({account,key:liveKey})},fetchImpl}});
async function local(endpoint,body){const r=await services.route(new Request(origin+'/api/local/'+endpoint,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}));const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
async function api(endpoint,body){const req=await services.prepareRequest(new Request(origin+'/api/'+endpoint,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}));const r=await worker.fetch(req,env),v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
const invoiceFor=c=>store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(settings.get('contract-sync/contract/'+c.id).invoiceId);
const auto=c=>settings.get('contract-sync/contract/'+c.id).autoDelivery;
const sync=()=>local('contracts/sync',{});
try{
 await api('sender',{sender:'Erika Beispiel',address:'Teststraße 1',taxId:'TEST',iban:'',email:'inhaber@matchmaker-frankfurt.de'});
 await local('invoice-profiles',{name:'Matchmaker Frankfurt',from:'inhaber@matchmaker-frankfurt.de',color:'#ff0044',text:'Hallo,\nanbei deine Rechnung.',invoiceDesign:'matchmaker-v1',invoiceClosing:'Viele Grüße',smtp:{host:'smtp.example.de',port:465,user:'inhaber@matchmaker-frankfurt.de'},password:secret});
 const savedSecrets=new Map(memory);
 // 1. Contracts that arrived before automatic sending was switched on stay drafts.
 const old=make('a');contracts.push(old);await sync();
 assert.equal(invoiceFor(old).number,null);assert.equal(auto(old),undefined);assert.equal(mails.length,0);
 await new Promise(r=>setTimeout(r,20));config.autoSendSince=new Date().toISOString();await sync();
 assert.equal(invoiceFor(old).number,null,'old contract never sent');assert.equal(mails.length,0);
 // 2. New deposit contract: issued and mailed exactly once, with the PDF, to the customer.
 const fresh=make('b');contracts.push(fresh);const res=await sync();assert.equal(res.ok,true,JSON.stringify(res));
 const inv=invoiceFor(fresh);assert.match(inv.number,/^RE-\d{4}-/);assert.equal(inv.total,10470);assert.equal(mails.length,1);
 const raw=mails[0].raw.toString();assert.deepEqual(mails[0].envelope.to.map(s=>s.toLowerCase()).sort(),['b@example.invalid','info@example.com']);assert.match(raw,/Content-Type: application\/pdf/);assert.match(raw,new RegExp(inv.number));assert.doesNotMatch(raw,/TESTUMGEBUNG/);
 assert.equal(auto(fresh).state,'sent');assert.equal(auto(fresh).number,inv.number);
 await sync();await sync();assert.equal(mails.length,1,'never sent twice');
 // 3. Contract without deposit: final invoice stays a draft for Mark.
 const full=make('c',false);contracts.push(full);await sync();assert.equal(invoiceFor(full).number,null);assert.equal(mails.length,1);
 // 4. Unclear SMTP result: recorded, warned, never retried automatically.
 smtpMode='unknown';const unclear=make('d');contracts.push(unclear);const r4=await sync();assert.equal(r4.ok,false);assert.match(r4.error,/Automatischer Anzahlungsversand/);assert.equal(auto(unclear).state,'unknown');
 smtpMode='ok';await sync();assert.equal(mails.length,1,'unknown result not resent');
 // 5. Missing SMTP password: blocked before issuing mail, no retry loop.
 memory.clear();const blocked=make('e');contracts.push(blocked);const r5=await sync();assert.equal(r5.ok,false);assert.equal(auto(blocked).state,'blocked');const outboxBefore=settings.list('delivery/outbox/').length;await sync();assert.equal(settings.list('delivery/outbox/').length,outboxBefore,'no new preview every 15 seconds');assert.equal(mails.length,1);
 // 6. A crash after journaling the token (state sending) never leads to a second mail.
 const crashed=make('f');contracts.push(crashed);await sync();const k='contract-sync/contract/'+crashed.id;settings.set(k,{...settings.get(k),autoDelivery:{state:'sending',token:'x',at:new Date().toISOString()}});await sync();assert.equal(settings.get(k).autoDelivery.state,'sending');assert.equal(mails.length,1);
 // 7. Switched off: nothing is sent.
 config.autoSendAdvance=false;memory.clear();const off=make('1');contracts.push(off);await sync();assert.equal(invoiceFor(off).number,null);assert.equal(auto(off),undefined);
 // 8. Withdrawals: only those seen after autoWithdraw is on; cancel issued invoice, trash draft, mail Mark once.
 for(const [k,v] of savedSecrets)memory.set(k,v);config.autoSendAdvance=true;
 const before=make('2');contracts.push(before);await sync();before.withdrawn=true;await sync();
 config.autoWithdraw=true;await sync();assert.equal(settings.get('contract-sync/contract/'+before.id).withdrawal,undefined,'withdrawal from before activation is ignored');
 const paidOne=make('3');contracts.push(paidOne);await sync();const paidInv=invoiceFor(paidOne);assert.ok(paidInv.number);
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Berlin'});await api('invoices/'+paidInv.id+'/pay',{date:today,amount:paidInv.total,idempotencyKey:crypto.randomUUID()});
 const notices=()=>mails.filter(m=>!m.raw&&m.envelope.to.includes('inhaber@matchmaker-frankfurt.de'));
 fresh.withdrawn=true;full.withdrawn=true;paidOne.withdrawn=true;const r8=await sync();assert.equal(r8.ok,true,JSON.stringify(r8));
 assert.equal(invoiceFor(fresh).status,'cancelled');assert.ok(store.sqlite.prepare("SELECT id FROM invoices WHERE parent_id=? AND kind='cancellation'").get(invoiceFor(fresh).id));
 assert.ok(JSON.parse(invoiceFor(full).data).draftDeletedAt,'draft moved to trash');assert.equal(invoiceFor(full).number,null);
 assert.equal(invoiceFor(paidOne).status,'cancelled');
 assert.equal(notices().length,3);const paidNotice=notices().find(m=>m.subject.includes(paidOne.reference));assert.match(paidNotice.text,/Bereits bezahlt: 104,70/);assert.match(paidNotice.text,/zurücküberweisen/);
 assert.match(notices().find(m=>m.subject.includes(fresh.reference)).text,/storniert/);
 assert.equal(settings.get('contract-sync/contract/'+fresh.id).withdrawal.notified,true);
 const sent=mails.length;await sync();await sync();assert.equal(mails.length,sent,'withdrawal handled and notified once');
 assert.notEqual(invoiceFor(before).status,'cancelled','old withdrawal untouched');
 console.log('PASS: automatic deposit invoice issued and mailed once (PDF, customer + archive BCC), old/full/disabled contracts untouched, unknown SMTP result and missing password never retried, crash after journaling never resends; withdrawals after activation cancel/trash once and mail Mark with refund deadline.');
}finally{services.stop();store.close();fs.rmSync(temp,{recursive:true,force:true});}
