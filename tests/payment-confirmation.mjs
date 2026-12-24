import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore,sha} from '../server/store/storage.ts';
import {settingsStore} from '../server/store/secrets.ts';
import {createDelivery} from '../server/invoices/delivery.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-confirm-')),store=createStore(root,path.join(temp,'data')),settings=settingsStore(store),archiveRoot=path.join(temp,'archive'),origin='http://127.0.0.1:8789';
fs.mkdirSync(archiveRoot);const pdf=Buffer.from('%PDF-fixture');fs.writeFileSync(path.join(archiveRoot,'invoice.pdf'),pdf);
const profile={id:'brand',name:'Matchmaker',from:'sender@example.org',color:'#dc2626',invoiceDesign:'matchmaker-v1',smtp:{host:'smtp.example.org',port:465,user:'sender'}};
settings.set('delivery/profile/brand',profile);
let calls=0,offline=false,unknown=false;
const context=sha(JSON.stringify([profile.from,profile.smtp.host,profile.smtp.port,profile.smtp.user]));
const options={store,environment:{testing:true},origin,archiveRoot,reconcile:async()=>{},backup:async()=>{},pdfPath:()=>path.join(archiveRoot,'invoice.pdf'),paymentLinks:{payments:()=>[]},worker:{fetch:async()=>new Response(JSON.stringify([{id:'invoice',number:'RE-TEST',kind:'advance',total:10470,remaining:10470,status:'open',data:JSON.stringify({sender:'Firma',address:'Teststraße',customer:'Test',date:'2026-10-02',brandSnapshot:profile})}]))},vault:{get:async()=>JSON.stringify({context,password:'fixture'})},transportFactory:()=>({verify:async()=>{if(offline)throw Error('SMTP-secret');},sendMail:async({envelope,raw})=>{calls++;assert.deepEqual(envelope.to,['recipient@example.org','partner@example.org','info@example.com']);assert.doesNotMatch(raw.toString(),/^Bcc:/im);assert.ok(!raw.toString().includes('info@example.com'));assert.match(raw.toString(),/application\/pdf/);if(unknown)throw Object.assign(Error('secret'),{code:'ETIMEDOUT'});return {accepted:envelope.to};},close(){}})};
const payment={invoiceId:'invoice',account:'acct_fixture',chargeId:'ch_fixture',state:'ready',amount:10470};
const target={invoiceId:'invoice',profileId:'brand',from:profile.from,to:'recipient@example.org',to2:'partner@example.org',enabledAt:new Date().toISOString(),excludedCharges:[],pdfFile:'invoice.pdf',pdfHash:sha(pdf)};
try{
 let delivery=createDelivery(options);await delivery.confirmPayments([payment]);assert.equal(calls,0,'old invoices never retroactively email');
 settings.set('delivery/confirmation-target/invoice',target);await delivery.confirmPayments([{...payment,state:'pending'}]);assert.equal(calls,0,'processing never emails');
 await delivery.confirmPayments([{...payment,paidAt:'2020-01-01T00:00:00Z'}]);assert.equal(calls,0,'old charge never emails');
 offline=true;await delivery.confirmPayments([payment]);let record=settings.list('delivery/outbox/')[0];assert.equal(record.state,'pending');assert.ok(!record.error.includes('secret'));await delivery.confirmPayments([payment]);assert.equal(calls,0,'backoff after disconnected SMTP');
 settings.set(record.key,{...record,retryAt:null});offline=false;unknown=true;await delivery.confirmPayments([payment]);assert.equal(calls,1);record=settings.list('delivery/outbox/')[0];assert.equal(record.state,'unknown');
 unknown=false;delivery=createDelivery(options);delivery.recover();await delivery.confirmPayments([payment]);assert.equal(calls,1,'ambiguous delivery never retries after restart');
 await delivery.confirmPayments([{...payment,chargeId:'ch_second'}]);assert.equal(calls,2);await delivery.confirmPayments([{...payment,chargeId:'ch_second',state:'imported'}]);assert.equal(calls,2,'ready/imported deduplicates the charge');
 const main=createDelivery({...options,environment:{testing:false}});await main.confirmPayments([{...payment,chargeId:'ch_main'}]);assert.equal(calls,2,'main environment cannot auto-email');
 console.log('PASS: automatic confirmation future-only, canonical status gating, offline/backoff, ambiguous-result no replay, restart dedup and main isolation');
}finally{store.close();fs.rmSync(temp,{recursive:true,force:true});}
