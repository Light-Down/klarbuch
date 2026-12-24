// @ts-nocheck
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fail,json,validDate} from '../app/common.ts';
import {sha} from '../store/storage.ts';
import {settingsStore} from '../store/secrets.ts';
import {decorateInvoice} from '../invoices/invoices.ts';

const stages=['new','contacted','booked','completed','archived'];
const manualSources=['manual','whatsapp','phone','email'];
const normalize=email=>String(email||'').trim().toLowerCase();
const isEmail=email=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const contactId=(email,fallback)=>isEmail(normalize(email))?'email-'+sha(normalize(email)):'record-'+fallback;
const now=()=>new Date().toISOString();
function field(value,max,required=false){
  if(typeof value!=='string'||[...value].length>max||value.includes('\0')||(required&&!value.trim()))fail('Bitte die Eingaben prüfen.');
  return value.trim();
}

export function contractCopy(store,id){
  const settings=settingsStore(store),record=settings.get('contract-sync/contract/'+id);
  if(!record?.documentId||record.skipped)fail('Vertrag nicht gefunden.',404);
  const doc=store.sqlite.prepare("SELECT * FROM documents WHERE id=? AND kind='contract'").get(record.documentId);
  if(!doc)fail('Das Vertragsoriginal fehlt.',404);
  const file=store.filePath(doc.file_key);
  if(!fs.existsSync(file))fail('Das Vertragsoriginal fehlt.',404);
  const bytes=fs.readFileSync(file);
  if(bytes.subarray(0,5).toString()!=='%PDF-'||(record.pdfHash&&sha(bytes)!==record.pdfHash))fail('Das Vertragsoriginal konnte nicht geprüft werden.',409);
  return {record,bytes,filename:doc.name,created:doc.created};
}

export function createCrm({store,origin,delivery,contracts}){
  const settings=settingsStore(store);
  const projectKey=id=>'crm/project/'+id;
  const invoiceKey=id=>'crm/invoice/'+id;
  const contractKey=id=>'crm/contract/'+id;
  const noteKey=id=>'crm/note/'+id;

  function importLead(lead){
    if(!lead||!(/^[a-f0-9]{64}$/.test(lead.id))||!Number.isSafeInteger(lead.seq)||lead.seq<1||!Number.isFinite(Date.parse(lead.createdAt)))fail('Ungültige Website-Anfrage.');
    const id='website-'+lead.id;
    if(settings.get(projectKey(id)))return;
    const project=readLead({...lead,source:'website'},id,lead.createdAt);
    settings.set(projectKey(id),project);
  }

  function readLead(input,id,createdAt){
    const email=normalize(field(input.email||'',254)),name=field(input.name,120,true);
    if(email&&input.source!=='website'&&!isEmail(email))fail('Bitte eine gültige E-Mail-Adresse eingeben.');
    return {id,contactId:contactId(email,id),name,email,phone:field(input.phone||'',80),package:field(input.package||'',120),message:field(input.message||'',3000),source:input.source,stage:'new',createdAt,updatedAt:createdAt};
  }

  async function snapshot(){
    const projects=new Map(settings.list('crm/project/').map(({key,...p})=>[p.id,p]));
    const all=store.sqlite.prepare('SELECT * FROM invoices ORDER BY created DESC').all().map(row=>({...row,details:JSON.parse(row.data)})).filter(row=>!row.details.draftDeletedAt);
    const byId=new Map(all.map(row=>[row.id,row]));
    const docs=settings.list('contract-sync/contract/').filter(c=>c.documentId&&!c.skipped);
    const contractByInvoice=new Map(docs.map(c=>[c.invoiceId,c.id]));
    function ensure(id,values){
      if(!projects.has(id))projects.set(id,{id,...values,contactId:contactId(values.email,id),updatedAt:values.createdAt});
      return projects.get(id);
    }
    const contractList=docs.map(c=>{
      const row=byId.get(c.invoiceId),data=row?.details||{},email=c.email||data.customerEmail||'';
      const possible=[...projects.values()].filter(p=>p.source!=='accounting'&&p.source!=='contract'&&isEmail(normalize(email))&&normalize(p.email)===normalize(email)&&['new','contacted','booked'].includes(p.stage));
      const assigned=settings.get(contractKey(c.id))?.projectId;
      const project=projects.get(assigned)||ensure('contract-'+c.id,{
        name:c.customer||data.customer||c.reference,email,address:c.address||data.customerAddress||'',package:c.package||data.advanceBasis?.items?.[0]?.description||data.items?.[0]?.description||'',date:c.appointmentDate||data.serviceDate||'',
        source:'contract',stage:c.withdrawn?'archived':'booked',createdAt:c.acceptedAt||c.importedAt
      });
      return {id:c.id,projectId:project.id,reference:c.reference,date:c.acceptedAt||c.importedAt,withdrawn:!!c.withdrawn,withdrawal:c.withdrawal?.action||'',invoiceId:c.invoiceId||'',source:c.source||'website',profileId:data.profileId||'',email:email||project.email,assignmentOptions:!assigned?possible.map(p=>p.id):[]};
    });
    const contractProjects=new Map(contractList.map(c=>[c.id,c.projectId]));
    const contractsByReference=new Map(contractList.map(c=>[c.reference,c.id]));
    function invoiceProject(row,seen=new Set()){
      if(seen.has(row.id))return null;
      seen.add(row.id);
      const data=row.details,assigned=settings.get(invoiceKey(row.id))?.projectId;
      if(projects.has(assigned))return assigned;
      const explicit=data.crmProjectId;
      if(projects.has(explicit))return explicit;
      const linked=contractProjects.get(contractByInvoice.get(row.id)||data.sourceContractId||contractsByReference.get(data.sourceContractNumber));
      if(linked)return linked;
      const related=[...new Set([row.parent_id,data.sourceAdvanceId,...(data.advanceIds||[])].filter(Boolean))]
        .map(id=>byId.get(id)).filter(Boolean).map(parent=>invoiceProject(parent,new Set(seen))).filter(Boolean);
      if(related.length&&related.every(id=>id===related[0]))return related[0];
      return ensure('invoice-'+row.id,{name:data.customer||row.number||'Rechnungsentwurf',email:data.customerEmail||'',address:data.customerAddress||'',date:data.serviceDate,source:'accounting',stage:'booked',createdAt:row.created||data.date}).id;
    }
    const invoices=await Promise.all(all.map(async raw=>{
      const row=await decorateInvoice(store.DB,raw);
      return {id:row.id,projectId:invoiceProject(raw),number:row.number,kind:row.kind,status:row.status,amount:row.total,remaining:row.remaining,paidAmount:row.paid_amount,directPaid:row.direct_paid,dueDate:raw.details.dueDate,date:raw.details.date,historical:!!raw.details.historical};
    }));
    const invoiceProjects=new Map(invoices.map(i=>[i.id,i.projectId]));
    const events=settings.list('delivery/outbox/').filter(r=>['sent','failed','unknown'].includes(r.state)).map(r=>({
      projectId:r.contractId?contractProjects.get(r.contractId):invoiceProjects.get(r.invoiceId),date:r.sentAt||r.at,
      text:r.subject,state:r.state
    }));
    const notes=settings.list('crm/note/').map(({key,...note})=>note);
    const occupied=new Set([...contractList.map(c=>c.projectId),...invoices.map(i=>i.projectId),...notes.map(n=>n.projectId)]);
    const visible=[...projects.values()].filter(p=>!['contract','accounting'].includes(p.source)||occupied.has(p.id));
    return {projects:visible,contracts:contractList,invoices,notes,events,sync:contracts.status()};
  }
  function attachContract(doc,project,source){
    settings.set(contractKey(doc.id),{projectId:project.id});
    settings.set(projectKey(project.id),{...project,stage:doc.withdrawn?'archived':'booked',address:project.address||source.address,date:project.date||source.date,package:source.package||project.package,updatedAt:now()});
  }
  async function reconcileContracts(){
    const state=await snapshot(),used=new Set();
    for(const doc of state.contracts){
      const linked=state.projects.find(p=>p.id===doc.projectId);
      if(linked?.source!=='contract'){used.add(doc.projectId);continue;}
      if(doc.withdrawn||doc.assignmentOptions.length!==1)continue;
      const project=state.projects.find(p=>p.id===doc.assignmentOptions[0]);
      const competing=state.contracts.filter(c=>!c.withdrawn&&c.assignmentOptions.includes(project.id));
      if(!used.has(project.id)&&competing.length===1&&project.createdAt<=doc.date&&['new','contacted'].includes(project.stage)){
        attachContract(doc,project,linked);
        used.add(project.id);
      }
    }
  }
  async function route(request){
    const url=new URL(request.url),prefix='/api/local/crm';
    if(url.pathname!==prefix&&!url.pathname.startsWith(prefix+'/'))return null;
    const action=url.pathname.slice(prefix.length),method=request.method;
    if(method==='GET'&&action==='')return json(await snapshot());
    const contract=action.match(/^\/contracts\/([a-f0-9]{32})\/(pdf|preview)$/);
    if(method==='GET'&&contract?.[2]==='pdf'){
      const {bytes,filename}=contractCopy(store,contract[1]);
      return new Response(bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':(url.searchParams.has('download')?'attachment':'inline')+"; filename*=UTF-8''"+encodeURIComponent(filename),'Cache-Control':'no-store'}});
    }
    if(method!=='POST'||request.headers.get('Origin')!==origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
    const input=await request.json();
    if(action==='/sync')return json(await contracts.sync());
    if(action==='/send')return json(await delivery.send(input,'contract'));
    if(contract?.[2]==='preview')return json(await delivery.previewContract(contract[1],input));
    if(action==='/leads'){
      if(!manualSources.includes(input.source))fail('Bitte eine gültige Quelle wählen.');
      const id=randomUUID(),project=readLead(input,id,now());
      settings.set(projectKey(id),project);
      return json(project,201);
    }
    const state=await snapshot(),project=state.projects.find(p=>p.id===input.projectId);
    if(!project)fail('Vorgang nicht gefunden.',404);
    if(action==='/project'){
      if(!stages.includes(input.stage))fail('Bitte einen gültigen Status wählen.');
      const nextDate=field(input.nextDate||'',10);
      if(nextDate&&!validDate(nextDate))fail('Bitte ein gültiges Datum für die Wiedervorlage angeben.');
      const nextStep=field(input.nextStep||'',250);
      const updated={...project,stage:input.stage,nextDate,nextStep,updatedAt:now()};
      settings.set(projectKey(project.id),updated);
      return json(updated);
    }
    if(action==='/notes'){
      const note={id:randomUUID(),projectId:project.id,text:field(input.text,3000,true),date:now()};
      settings.set(noteKey(note.id),note);
      return json(note,201);
    }
    if(action==='/assign-contract'){
      const doc=state.contracts.find(c=>c.id===input.id);
      if(!doc||project.id==='contract-'+doc.id)fail('Bitte einen anderen Vorgang auswählen.');
      const source=state.projects.find(p=>p.id===doc.projectId);
      if(!source||source.contactId!==project.contactId)fail('Der Vertrag gehört zu einer anderen Kundenakte.');
      attachContract(doc,project,source);
      return json({ok:true});
    }
    if(action==='/assign-invoice'){
      if(!state.invoices.some(i=>i.id===input.id))fail('Rechnung nicht gefunden.',404);
      settings.set(projectKey(project.id),project);
      settings.set(invoiceKey(input.id),{projectId:project.id});
      return json({ok:true});
    }
    fail('CRM-Aktion nicht gefunden.',404);
  }
  return {route,importLead,snapshot,reconcileContracts};
}
