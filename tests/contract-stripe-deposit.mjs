// Website contract -> deposit invoice with Stripe link -> link shown on the
// website -> Stripe payment booked automatically -> website shows "paid".
// Stripe and the website are simulated; nothing leaves this process.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import worker from '../server/app/worker.ts';import {createStore,sha} from '../server/store/storage.ts';import {createServices} from '../server/app/services.ts';import {settingsStore} from '../server/store/secrets.ts';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-stripe-deposit-')),origin='http://127.0.0.1:8787',account='acct_fixture';
if(!process.env.KLARBUCH_CHROME&&!fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')){const runner=path.join(temp,'renderer');fs.writeFileSync(runner,'#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) t="${a#--print-to-pdf=}";; esac; done\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$t"\n',{mode:0o700});process.env.KLARBUCH_CHROME=runner;}
const store=createStore(root,path.join(temp,'main')),env={DB:store.DB,BUCKET:store.BUCKET},settings=settingsStore(store);
const liveKey='rk_live_'+'a'.repeat(32),memory=new Map(),vault={get:async id=>memory.get(id)||null,set:async(id,v)=>memory.set(id,v)};
const pdf=Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF'),sourceId='fixture-source';
let mails=[],contracts=[],pushes=[],websiteDown=false,linkKey=liveKey,sessionList=[],transactions=[],linkIndex=0;const remoteLinks=new Map();
const transportFactory=()=>({verify:async()=>{},sendMail:async msg=>{mails.push(msg);return {accepted:msg.envelope.to,messageId:'<fixture@local>'};},close(){}});
const make=id=>({id:id.repeat(32),reference:'MM-20261209-'+id.repeat(8).toUpperCase()+'-V1',acceptedAt:1796800000,pdfHash:sha(pdf),withdrawn:false,sandbox:false,customer:{name:'Kunde '+id,street:'Testweg 1',postal_code:'60311',city:'Frankfurt',country:'Deutschland',email:id+'@example.invalid'},package:{name:'Match-Magnet',services:'90 Min. Foto-Walk',price_cents:34900,appointment_date:'2026-12-30',deposit_required:true}});
const fetchImpl=async(url,options={})=>{const u=new URL(url),p=u.pathname,method=options.method||'GET';
 if(u.hostname==='matchmaker-frankfurt.de'){
  if(p==='/klarbuch-payment-status.php'){assert.equal(method,'POST');assert.equal(options.headers.Authorization,'Bearer pay-token');if(websiteDown)return new Response('{}',{status:503});pushes.push(JSON.parse(options.body));return Response.json({ok:true});}
  assert.equal(options.headers.Authorization,'Bearer fixture-token');if(u.searchParams.has('document'))return Response.json({sha256:sha(pdf),base64:pdf.toString('base64')});if(u.searchParams.has('leads'))return Response.json({version:1,environment:'production',sourceId,leads:[],hasMore:false});const t=Number(u.searchParams.get('afterTime')),id=u.searchParams.get('afterId');return Response.json({version:1,environment:'production',sourceId,contracts:contracts.filter(v=>v.acceptedAt>t||(v.acceptedAt===t&&v.id>id)).sort((x,y)=>x.acceptedAt-y.acceptedAt||(x.id<y.id?-1:1)),hasMore:false});}
 assert.equal(u.origin,'https://api.stripe.com');
 if(String(options.headers?.Authorization||'').includes('rk_live_broken'))return Response.json({error:{message:'Invalid API Key'}},{status:401});
 let data;const form=Object.fromEntries(new URLSearchParams(options.body||''));
 if(method==='GET'){
  if(p==='/v1/account')data={id:account};else if(p==='/v1/balance')data={object:'balance',livemode:true};
  else if(p==='/v1/checkout/sessions')data={object:'list',data:sessionList.filter(s=>s.payment_link===u.searchParams.get('payment_link')),has_more:false};
  else if(p.startsWith('/v1/payment_links/'))data=remoteLinks.get(p.split('/').at(-1));
  else if(p==='/v1/balance_transactions')data={object:'list',data:transactions,has_more:false};else throw Error('unexpected GET '+p);
 }else{
  if(p==='/v1/products')data={id:'prod_fixture'+(++linkIndex)};else if(p==='/v1/prices')data={id:'price_fixture'+linkIndex};
  else if(p==='/v1/payment_links'){data={id:'plink_fixture'+linkIndex,url:'https://buy.stripe.com/fixture'+linkIndex,livemode:true,active:true,metadata:{klarbuch_invoice_id:form['metadata[klarbuch_invoice_id]']},amount:null};remoteLinks.set(data.id,data);}
  else if(p.startsWith('/v1/payment_links/')){data={...remoteLinks.get(p.split('/').at(-1)),active:false};remoteLinks.set(data.id,data);}
  else if(p.endsWith('/expire')){const s=sessionList.find(s=>p.includes(s.id));s.status='expired';data=s;}else throw Error('unexpected POST '+p);
 }
 return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});};
const config={url:'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php',sourceId,autoSendAdvance:true,autoSendSince:'2000-01-01T00:00:00Z',autoSendMode:'stripe-email',paymentStatusPush:true,autoWithdraw:true};
const services=createServices({root,store,worker,archiveRoot:path.join(temp,'archive'),driveRoot:path.join(temp,'drive'),environment:{id:'main',testing:false},origin,
 deliveryOptions:{vault,transportFactory},contractSyncOptions:{fetchImpl,configOverride:config,tokenOverride:'fixture-token',paymentTokenOverride:'pay-token'},
 paymentLinkOptions:{credentials:{get:async()=>linkKey,set:async()=>{}},readCredentials:{get:async()=>({account,key:liveKey})},fetchImpl,cliEnabled:false},stripeOptions:{credentials:{get:async()=>({account,key:liveKey})},fetchImpl}});
async function local(endpoint,body){const r=await services.route(new Request(origin+'/api/local/'+endpoint,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}));const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
async function api(endpoint,body){const req=await services.prepareRequest(new Request(origin+'/api/'+endpoint,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}));const r=await worker.fetch(req,env),v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;}
const rec=c=>settings.get('contract-sync/contract/'+c.id),invoiceFor=c=>store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(rec(c).invoiceId);
const sync=()=>local('contracts/sync',{}),last=c=>pushes.filter(p=>p.contractId===c.id).at(-1);
try{
 await api('sender',{sender:'Erika Beispiel',address:'Teststraße 1',taxId:'TEST',iban:'DE02120300000000202051',email:'inhaber@matchmaker-frankfurt.de'});
 await local('invoice-profiles',{name:'Matchmaker Frankfurt',from:'inhaber@matchmaker-frankfurt.de',color:'#ff0044',text:'Hallo,\nanbei deine Rechnung.',invoiceDesign:'matchmaker-v1',invoiceClosing:'Viele Grüße',smtp:{host:'smtp.example.de',port:465,user:'inhaber@matchmaker-frankfurt.de'},password:'fixture-password'});
 await local('stripe/links/connect',{key:liveKey});
 // 1. Signed contract: deposit issued, mailed once with PDF and Stripe link; website gets the link.
 const a=make('a');contracts.push(a);const r1=await sync();assert.equal(r1.ok,true,JSON.stringify(r1));
 const inv=invoiceFor(a);assert.match(inv.number,/^RE-\d{4}-/);assert.equal(inv.total,10470);assert.equal(mails.length,1);
 const raw=mails[0].raw.toString();assert.match(raw,/buy\.stripe\.com\/fixture1/);assert.match(raw,/Content-Type: application\/pdf/);
 assert.equal(rec(a).autoDelivery.state,'sent');assert.equal(rec(a).autoDelivery.mode,'stripe-email');assert.equal(rec(a).autoDelivery.linkUrl,'https://buy.stripe.com/fixture1');
 assert.deepEqual(last(a),{contractId:a.id,state:'open',invoiceNumber:inv.number,amount:10470,url:'https://buy.stripe.com/fixture1'});
 await sync();await sync();assert.equal(pushes.length,1,'unchanged status is not pushed again');assert.equal(mails.length,1);
 // 2. Customer pays via Stripe: payment booked automatically (with fee), confirmation mailed, website shows paid.
 const link=settings.list('delivery/link/').find(l=>l.invoiceId===inv.id);
 const charge={id:'ch_a',object:'charge',livemode:true,paid:true,status:'succeeded',currency:'eur',amount:10470,created:Math.floor(Date.now()/1000)+2,metadata:{klarbuch_invoice_id:inv.id},balance_transaction:null};
 const bt={id:'txn_a',object:'balance_transaction',created:Math.floor(Date.now()/1000),currency:'eur',amount:10470,fee:212,net:10258,type:'charge'};charge.balance_transaction=bt;
 sessionList.push({id:'cs_live_a',object:'checkout.session',livemode:true,payment_link:link.linkId,currency:'eur',amount_total:10470,metadata:{klarbuch_invoice_id:inv.id},status:'complete',payment_status:'paid',payment_intent:{id:'pi_a',status:'succeeded',livemode:true,latest_charge:charge}});
 transactions.push({...bt,source:charge});
 await local('stripe/sync',{});
 const paid=store.sqlite.prepare('SELECT SUM(amount) n FROM payments WHERE invoice_id=?').get(inv.id).n;assert.equal(paid,10470,'payment booked on the deposit invoice');
 assert.ok(store.read().entries.some(e=>e.type==='expense'&&e.category==='Zahlungsgebühren'&&e.amount===212),'Stripe fee booked as expense');
 assert.equal(invoiceFor(a).remaining??0,0);
 const confirmations=settings.list('delivery/outbox/').filter(x=>x.mode==='payment-confirmation'&&x.invoiceId===inv.id);assert.equal(confirmations.length,1);assert.equal(confirmations[0].state,'sent');
 await local('stripe/sync',{});assert.equal(store.sqlite.prepare('SELECT COUNT(*) n FROM payments WHERE invoice_id=?').get(inv.id).n,1,'booked once');
 await sync();assert.equal(last(a).state,'paid');assert.equal(last(a).url,null);
 // 3. Stripe not usable: customer still gets the PDF invoice, website shows "open" without link, Mark sees a warning.
 linkKey='rk_live_broken'+'b'.repeat(20);const b=make('b');contracts.push(b);const r3=await sync();
 assert.equal(rec(b).autoDelivery.state,'sent');assert.equal(rec(b).autoDelivery.mode,'pdf-email');assert.ok(rec(b).autoDelivery.stripeError);
 assert.equal(r3.ok,false);assert.match(r3.error,/ohne Stripe-Link/);assert.doesNotMatch(mails.at(-1).raw.toString(),/buy\.stripe\.com/);
 assert.equal(last(b).state,'open');assert.equal(last(b).url,null);linkKey=liveKey;
 // 4. Website briefly unreachable: status is delivered on a later sync.
 const c=make('c');contracts.push(c);websiteDown=true;const r4=await sync();assert.equal(r4.ok,false);assert.match(r4.error,/Website-Zahlstatus/);assert.equal(last(c),undefined);
 websiteDown=false;await sync();assert.equal(last(c).state,'open');assert.match(last(c).url,/^https:\/\/buy\.stripe\.com\//);
 // 5. Withdrawal: invoice cancelled, link deactivated, website shows cancelled.
 c.withdrawn=true;await sync();await sync();assert.equal(invoiceFor(c).status,'cancelled');assert.equal(last(c).state,'cancelled');assert.equal(last(c).url,null);
 await services.afterMutation();const cLink=settings.list('delivery/link/').find(l=>l.invoiceId===invoiceFor(c).id);assert.equal(remoteLinks.get(cLink.linkId).active,false,'Stripe link deactivated after cancellation');
 // 6. A manually sent invoice is never booked automatically.
 assert.equal(settings.get('delivery/auto-book/'+invoiceFor(b).id),null,'PDF fallback does not enable auto booking');
 console.log('PASS: deposit with Stripe link mailed once and pushed to website; Stripe payment booked automatically with fee and confirmation; website shows paid; PDF fallback when Stripe fails; push retried after outage; withdrawal cancels and deactivates link.');
}finally{services.stop();store.close();fs.rmSync(temp,{recursive:true,force:true});}
