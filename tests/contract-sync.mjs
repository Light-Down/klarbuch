import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {createStore,sha,validateDatabase} from '../server/store/storage.ts';import {settingsStore} from '../server/store/secrets.ts';import {createContractSync} from '../server/crm/contract-sync.ts';import worker from '../server/app/worker.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'contract-sync-')),store=createStore(root,temp),settings=settingsStore(store),pdf=Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF'),sourceId='fixture-source';
const configOverride={url:'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php',sourceId},origin='http://127.0.0.1:8787';
settings.set('sender',{sender:'Test Sender',address:'Teststraße 1',taxId:'TEST',iban:'',email:'inhaber@matchmaker-frankfurt.de'});
settings.set('delivery/profile/test',{id:'test',name:'Matchmaker Frankfurt',from:'inhaber@matchmaker-frankfurt.de',invoiceDesign:'matchmaker-v1',color:'#ff0044',invoiceClosing:'Viele Grüße'});
const make=(id,deposit=false)=>({id:id.repeat(32),reference:'MM-20261109-'+id.repeat(8).toUpperCase()+'-V1',acceptedAt:1794200000,pdfHash:sha(pdf),withdrawn:false,sandbox:false,customer:{name:'Kunde '+id,street:'Testweg 1',postal_code:'60311',city:'Frankfurt',country:'Deutschland',email:id+'@example.invalid'},package:{name:'Paket',services:'Foto-Walk',price_cents:59900,appointment_date:'2026-11-20',deposit_required:deposit}});
let contracts=[make('a'),make('b',true)],offline=false,badHash=false,source=sourceId,backups=0,requests=0;
const fetchImpl=async(url,options)=>{requests++;assert.equal(options.headers.Authorization,'Bearer fixture-token');if(offline)throw Error('offline');const u=new URL(url);if(u.searchParams.has('document'))return Response.json({sha256:sha(pdf),base64:(badHash?Buffer.from('%PDF-wrong'):pdf).toString('base64')});const t=Number(u.searchParams.get('afterTime')),id=u.searchParams.get('afterId');return Response.json({version:1,environment:'production',sourceId:source,contracts:contracts.filter(v=>v.acceptedAt>t||(v.acceptedAt===t&&v.id>id)),hasMore:false});};
const client=extra=>createContractSync({store,worker,environment:{testing:false},origin,backup:async()=>{backups++;},fetchImpl,configOverride,tokenOverride:'fixture-token',...extra});
const counts=()=>Object.fromEntries(['invoices','payments','entries','documents','invoice_sequence'].map(t=>[t,store.sqlite.prepare('SELECT count(*) n FROM '+t).get().n]));
try{
 let c=client();assert.equal((await c.sync()).imported,2);let rows=store.sqlite.prepare('SELECT * FROM invoices ORDER BY kind').all();assert.equal(rows.find(r=>r.kind==='advance').total,17970);assert.equal(rows.find(r=>r.kind==='final').total,59900);assert(rows.every(r=>r.number===null&&r.status==='draft'));
 assert.equal(counts().payments,0);assert.equal(counts().entries,0);assert.equal(counts().invoice_sequence,0);assert.equal(counts().documents,2);validateDatabase(store.sqlite,path.join(store.state,'files'));
 const before=counts();await c.sync();assert.deepEqual(counts(),before);assert.equal(backups,1);
 // Replay after a lost cursor still adopts existing records and never numbers.
 store.sqlite.prepare("DELETE FROM settings WHERE key LIKE 'contract-sync/%'").run();c=client();assert.equal((await c.sync()).imported,2);assert.deepEqual(counts(),before);
 // Existing manual draft is found by the precise reference and is not modified.
 const d=make('c');const existing=JSON.parse(rows[0].data);existing.sourceContractId=undefined;existing.sourceContractNumber=d.reference;existing.customer=d.customer.name;existing.customerEmail=d.customer.email;existing.serviceDate=d.package.appointment_date;existing.items=[{description:'Manuell geprüft',quantity:1,unit:'Paket',price:59900}];delete existing.advanceBasis;
 const r=await worker.fetch(new Request(origin+'/api/invoices',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({data:existing,kind:'final'})}),{DB:store.DB,BUCKET:store.BUCKET});const manual=await r.json();assert.equal(r.status,200);contracts.push(d);assert.equal((await c.sync()).imported,1);assert.equal(store.sqlite.prepare('SELECT data FROM invoices WHERE id=?').get(manual.id).data,manual.data);assert.equal(counts().invoices,3);
 // Offline and corrupt PDFs must not advance past the failed contract.
 const e=make('d');contracts.push(e);const cursor=settings.get('contract-sync/cursor');offline=true;assert.equal((await c.sync()).ok,false);offline=false;badHash=true;assert.equal((await c.sync()).ok,false);assert.deepEqual(settings.get('contract-sync/cursor'),cursor);badHash=false;assert.equal((await c.sync()).imported,1);
 source='wrong-source';assert.equal((await c.sync()).ok,false);source=sourceId;
 const skipped=make('e');skipped.sandbox=true;skipped.package={};contracts.push(skipped);const withdrawn=make('f');withdrawn.withdrawn=true;contracts.push(withdrawn);assert.equal((await c.sync()).imported,0);assert.equal(counts().invoices,4);
 const calls=requests;assert.equal((await client({environment:{testing:true}}).sync()).skipped,true);assert.equal(requests,calls);
 // A slower signature may commit with an older acceptance timestamp. It must
 // still be imported on the following scan, even behind the previous cursor.
 const late=make('0');late.acceptedAt-=20;contracts.unshift(late);assert.equal((await c.sync()).imported,1);assert.equal(counts().invoices,5);
 console.log('PASS: full/30% drafts, original PDF hashes, no numbering/payments/mail, replay/crash recovery, manual draft adoption, offline catch-up, corrupt document cursor safety, dataset/test isolation, withdrawn and sandbox exclusions.');
}finally{store.close();fs.rmSync(temp,{recursive:true,force:true});}
