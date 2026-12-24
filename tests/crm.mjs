import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createStore,sha,berlinDate} from '../server/store/storage.ts';
import {settingsStore} from '../server/store/secrets.ts';
import {createServices} from '../server/app/services.ts';
import worker from '../server/app/worker.ts';

const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-crm-'));
const store=createStore(root,temp+'/data'),settings=settingsStore(store),origin='http://127.0.0.1:8787',date=berlinDate();
const pdf=Buffer.from('%PDF-1.7\nisolated original\n%%EOF'),mail=[];
const profile={id:'fixture',name:'Matchmaker Frankfurt',from:'fixture@matchmaker-frankfurt.de',color:'#216352',invoiceDesign:'matchmaker-v1',logo:'',text:'Anbei die Rechnung.',smtp:{host:'smtp.example.invalid',port:465,user:'fixture'}};
settings.set('delivery/profile/fixture',profile);
settings.set('sender',{sender:'Fixture Sender',address:'Testweg 1',taxId:'TEST',iban:'TEST',email:profile.from});
const vault={get:async()=>JSON.stringify({password:'fixture',context:sha(JSON.stringify([profile.from,profile.smtp.host,profile.smtp.port,profile.smtp.user]))})};
const lead={seq:1,id:'1'.repeat(64),name:'Fixture Client',email:'client@example.invalid',phone:'123',package:'Essential Match',message:'Erstes Shooting',createdAt:'2026-10-01T10:00:00Z'};
const contract={id:'a'.repeat(32),reference:'MM-20261002-AAAAAAAA-V1',acceptedAt:Date.parse('2026-10-02T10:00:00Z')/1000,pdfHash:sha(pdf),withdrawn:false,sandbox:false,
  customer:{name:lead.name,street:'Testweg 2',postal_code:'60311',city:'Frankfurt',country:'Deutschland',email:lead.email},
  package:{name:lead.package,services:'Foto-Walk',price_cents:40000,appointment_date:date,deposit_required:false}};
const sourceId='fixture-crm';
let offline=true,leadRows=[lead];
const fetchImpl=async(url,{headers})=>{
  assert.equal(headers.Authorization,'Bearer fixture');
  if(offline)throw Error('offline');
  const query=new URL(url).searchParams;
  if(query.has('document'))return Response.json({sha256:sha(pdf),base64:pdf.toString('base64')});
  const envelope={version:1,environment:'production',sourceId,hasMore:false};
  return Response.json(query.has('leads')?{...envelope,leads:leadRows.filter(l=>l.seq>Number(query.get('afterSeq')))}:{...envelope,contracts:[contract]});
};
const services=createServices({root,store,worker,environment:{id:'test',testing:true},origin,archiveRoot:temp+'/archive',driveRoot:null,
  contractSyncOptions:{allowTestFixture:true,configOverride:{url:'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php',sourceId,leadsEnabled:true},tokenOverride:'fixture',fetchImpl},
  paymentLinkOptions:{cliEnabled:false},deliveryOptions:{vault,transportFactory:()=>({verify:async()=>{},sendMail:async message=>{
    mail.push(message);return {accepted:[lead.email,'info@example.com'],messageId:'fixture'};
  },close(){}})}});
const crm='/api/local/crm';
async function call(route,body){
  const request=new Request(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const res=await services.route(request.clone())||await worker.fetch(await services.prepareRequest(request),{DB:store.DB,BUCKET:store.BUCKET});
  if(!res.ok)throw Error((await res.json()).error);
  return res.headers.get('content-type').includes('application/pdf')?Buffer.from(await res.arrayBuffer()):res.json();
}
try{
  assert.equal((await call(crm+'/sync',{})).ok,false);
  assert.equal((await call(crm)).projects.length,0);
  offline=false;
  await call(crm+'/sync',{});
  await call(crm+'/sync',{});
  let state=await call(crm);
  assert.equal(state.projects.length,1);
  assert.equal(state.projects[0].stage,'booked');
  assert.equal(state.contracts[0].projectId,state.projects[0].id);
  assert.equal(state.invoices[0].projectId,state.projects[0].id);
  assert.equal(state.invoices[0].number,null);
  assert.deepEqual(await call(crm+'/contracts/'+contract.id+'/pdf'),pdf);

  leadRows.push({...lead,seq:2,id:'2'.repeat(64),message:'Zweites Shooting',createdAt:'2026-10-03T10:00:00Z'});
  await call(crm+'/sync',{});
  state=await call(crm);
  assert.equal(state.projects.length,2);
  assert.equal(new Set(state.projects.map(p=>p.contactId)).size,1);
  assert.equal(state.projects.find(p=>p.message==='Zweites Shooting').stage,'new');
  const second=state.projects.find(p=>p.stage==='new');
  await call(crm+'/project',{projectId:second.id,stage:'contacted',nextDate:date,nextStep:'Antworten'});
  await call(crm+'/notes',{projectId:second.id,text:'Termin klären'});
  state=await call(crm);
  assert.equal(state.notes[0].text,'Termin klären');
  assert.equal(state.projects.find(p=>p.id===second.id).nextStep,'Antworten');

  const mailInput={profileId:'fixture',to:lead.email,subject:'Vertragskopie',text:'Hier ist deine Kopie.'};
  const contractPreview=await call(crm+'/contracts/'+contract.id+'/preview',mailInput);
  assert.equal(mail.length,0);
  assert.equal((await call(crm+'/send',{token:contractPreview.token,confirm:true})).state,'sent');
  await call(crm+'/send',{token:contractPreview.token,confirm:true});
  assert.equal(mail.length,1);
  assert.match(mail[0].raw.toString(),/Vertrag-MM-20261002-AAAAAAAA-V1\.pdf/);

  const first=state.invoices[0];
  const imported=store.sqlite.prepare('SELECT data FROM invoices WHERE id=?').get(first.id);
  const draft=await call('/api/invoices',{kind:'final',data:{...JSON.parse(imported.data),sourceContractId:undefined,sourceContractNumber:undefined,crmProjectId:second.id}});
  state=await call(crm);
  assert.equal(state.invoices.find(i=>i.id===draft.id).projectId,second.id);
  const inv='/api/invoices/'+first.id,local='/api/local/invoices/'+first.id;
  const issued=await call(inv+'/issue',{});
  await assert.rejects(call(local+'/payment-confirmation'),/vollständiger Zahlung/);
  await call(inv+'/pay',{date,amount:25000,idempotencyKey:'fixture-partial'});
  await assert.rejects(call(local+'/delivery/preview',{...mailInput,mode:'pdf-email',documentKind:'receipt'}),/vollständiger Zahlung/);
  await call(inv+'/pay',{date,amount:15000,idempotencyKey:'fixture-remainder'});
  const receipt=await call(local+'/payment-confirmation');
  assert.equal(receipt.subarray(0,5).toString(),'%PDF-');
  const both=await call(local+'/delivery/preview',{...mailInput,mode:'pdf-email',documentKind:'invoice-receipt'});
  assert.equal(both.attachment,issued.number+'.pdf, Zahlungsbestaetigung-'+issued.number+'.pdf');
  assert.equal((await call(local+'/delivery/send',{token:both.token,confirm:true})).state,'sent');
  assert.equal((mail[1].raw.toString().match(/Content-Type: application\/pdf/g)||[]).length,2);
  const confirmed=await call(local+'/delivery/preview',{...mailInput,mode:'pdf-email',documentKind:'receipt'});
  await call(inv+'/refund',{date,amount:1000,idempotencyKey:'fixture-refund'});
  await assert.rejects(call(local+'/delivery/send',{token:confirmed.token,confirm:true}),/vollständiger Zahlung/);
  assert.equal(mail.length,2);
  const base=JSON.parse(imported.data);
  const advance=await call('/api/invoices',{kind:'advance',data:{...base,sourceContractId:undefined,sourceContractNumber:undefined,crmProjectId:second.id,items:[{description:'Anzahlung',price:12000,quantity:1,unit:'Paket'}]}});
  const advancePath='/api/invoices/'+advance.id;
  await call(advancePath+'/issue',{});
  await call(advancePath+'/pay',{date,amount:12000,idempotencyKey:'fixture-advance'});
  const final=await call('/api/invoices',{kind:'final',data:{...JSON.parse(draft.data),advanceIds:[advance.id]}});
  const finalPath='/api/invoices/'+final.id;
  await call(finalPath+'/issue',{});
  await call(finalPath+'/pay',{date,amount:28000,idempotencyKey:'fixture-final-advance'});
  const finalReceipt=await call('/api/local/invoices/'+final.id+'/payment-confirmation');
  assert.equal(finalReceipt.subarray(0,5).toString(),'%PDF-');
  assert.equal((await call(crm)).invoices.find(i=>i.id===final.id).paidAmount,40000);
  contract.withdrawn=true;
  await call(crm+'/sync',{});
  assert.equal((await call(crm)).contracts[0].withdrawn,true);
  await assert.rejects(call(crm+'/contracts/'+contract.id+'/preview',mailInput),/widerrufen/);
  console.log('PASS: offline website lead catch-up, replay deduplication, separate shoots, related contracts and invoices, manual SMTP previews, receipt eligibility, two attachments, stale preview and withdrawal.');
} finally {
  services.stop();store.close();fs.rmSync(temp,{recursive:true,force:true});
}
