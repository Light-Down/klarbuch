// @ts-nocheck
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sha,atomicJson,berlinDate} from '../store/storage.ts';
import {settingsStore,secretVault} from '../store/secrets.ts';
import {json,fail} from '../app/common.ts';
import {isLiveCopy} from '../store/live-copy.ts';

export function createContractSync({store,worker,environment,origin,backup,fetchImpl=fetch,configOverride,tokenOverride,paymentTokenOverride,allowTestFixture=false,importLead=()=>{},reconcileCrm=()=>{},autoDeliver=null,localRoute=null,notifyOwner=null}){
 const settings=settingsStore(store),vault=secretVault(store.dataRoot,'contract-sync'),file=path.join(store.dataRoot,'contract-sync.json');
 let running=false,error=null,leadError=null,autoError=null,lastCheck=settings.get('contract-sync/status');
 const config=()=>configOverride||(fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null);
 const enabled=()=>(!environment.testing||(allowTestFixture&&!!configOverride&&!!tokenOverride&&fetchImpl!==fetch))&&!!config();
 async function remote(query){
  const c=config();if(!c||c.url!=='https://matchmaker-frankfurt.de/klarbuch-contract-sync.php'||typeof c.sourceId!=='string')fail('Ungültige Live-Vertragsverbindung.');
  const token=tokenOverride||await vault.get('production');if(!token)fail('Zugang für die Vertragsübernahme fehlt.',503);
  let r;try{r=await fetchImpl(c.url+'?'+new URLSearchParams(query),{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)});}catch{fail('Website derzeit nicht erreichbar. Verträge werden beim nächsten Abgleich nachgeholt.',503);}
  if(!r.ok)fail('Vertragsabgleich fehlgeschlagen (HTTP '+r.status+').',503);
  const raw=await r.text();if(Buffer.byteLength(raw)>18000000)fail('Vertragsantwort ist zu groß.');return JSON.parse(raw);
 }
 function validate(v){
  const c=v.customer,p=v.package;
  if(!/^[a-f0-9]{32}$/.test(v.id)||!/^MM-\d{8}-[A-F0-9]{8}-V\d+$/.test(v.reference)||!Number.isSafeInteger(v.acceptedAt)||v.acceptedAt<1||!/^[a-f0-9]{64}$/.test(v.pdfHash)||!c||!p)fail('Ungültige Vertragsdaten.');
  if(v.sandbox===true||v.withdrawn===true)return;
  for(const k of ['name','street','postal_code','city','country','email'])if(typeof c[k]!=='string'||!c[k].trim()||c[k].length>300)fail('Unvollständige Kundendaten.');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)||typeof p.name!=='string'||!p.name||typeof p.services!=='string'||p.services.length>4000||!Number.isSafeInteger(p.price_cents)||p.price_cents<=0||p.price_cents>99999999||typeof p.deposit_required!=='boolean'||!/^\d{4}-\d{2}-\d{2}$/.test(p.appointment_date))fail('Ungültige Vertragsleistung.');
 }
 async function importContract(v){
  validate(v);const key='contract-sync/contract/'+v.id,existing=settings.get(key);
  const c=v.customer,pkg=v.package;
  const details={email:c.email,address:[c.street,[c.postal_code,c.city].filter(Boolean).join(' '),c.country].filter(Boolean).join('\n'),package:pkg.name,appointmentDate:pkg.appointment_date,acceptedAt:new Date(v.acceptedAt*1000).toISOString(),pdfHash:v.pdfHash,withdrawn:!!v.withdrawn};
  const reactivated=existing?.skipped==='withdrawn'&&!v.withdrawn&&!v.sandbox;
  if(existing&&!reactivated){
   // A withdrawal seen now (not one that happened before automation was switched on) is handled by handleWithdrawals.
   if(!existing.skipped&&Object.entries(details).some(([k,value])=>existing[k]!==value))settings.set(key,{...existing,...details,...(details.withdrawn&&!existing.withdrawn&&config()?.autoWithdraw===true?{withdrawnSeenAt:new Date().toISOString()}:{})});
   return false;
  }
  if(v.sandbox||v.withdrawn){settings.set(key,{id:v.id,reference:v.reference,skipped:v.sandbox?'sandbox':'withdrawn'});return false;}
  const profiles=settings.list('delivery/profile/');
  // Use the configured Matchmaker sender, not a copied logo or SMTP secret.
  const profile=profiles.find(p=>p.invoiceDesign==='matchmaker-v1'&&p.from?.endsWith('@matchmaker-frankfurt.de'));
  if(!profile)fail('Matchmaker-Markenprofil für Vertragsübernahme fehlt.');
  const customer=v.customer,p=v.package,amount=p.deposit_required?Math.round(p.price_cents*0.30):p.price_cents,kind=p.deposit_required?'advance':'final';
  const all=store.sqlite.prepare('SELECT * FROM invoices').all();
  const exact=all.filter(r=>{const d=JSON.parse(r.data);return d.sourceContractNumber===v.reference||d.sourceContractId===v.id||(d.note||'').includes(v.reference);});
  const candidates=exact.length?exact:all.filter(r=>{const d=JSON.parse(r.data);return d.customerEmail?.toLowerCase()===customer.email.toLowerCase()&&d.customer===customer.name&&r.total===amount&&r.kind===kind&&d.serviceDate===p.appointment_date&&!d.sourceContractId;});
  if(candidates.length>1)fail('Mehrere Rechnungen passen zu '+v.reference+'. Bitte Zuordnung prüfen.');
  const document=await remote({document:v.id}),bytes=Buffer.from(document.base64||'','base64');
  if(bytes.length>12000000||bytes.subarray(0,5).toString()!=='%PDF-'||sha(bytes)!==v.pdfHash||document.sha256!==v.pdfHash)fail('Originalvertrag konnte nicht geprüft werden.');
  const fileKey='receipts/contract-'+v.id,target=store.filePath(fileKey);
  if(fs.existsSync(target)){if(sha(fs.readFileSync(target))!==v.pdfHash)fail('Gespeichertes Vertragsoriginal stimmt nicht überein.');}
  else{fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});}
  if(!fs.existsSync(target+'.json'))atomicJson(target+'.json',{contentType:'application/pdf'});
  const sender=settings.get('sender')||{},today=berlinDate(),due=new Date(today+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+(p.deposit_required?7:14));
  let dueDate=due.toISOString().slice(0,10);if(p.deposit_required&&dueDate>=p.appointment_date){const before=new Date(p.appointment_date+'T12:00:00Z');before.setUTCDate(before.getUTCDate()-1);dueDate=before.toISOString().slice(0,10);if(dueDate<today)dueDate=today;}
  const fullItems=[{description:(p.name+' · '+p.services.replace(/\s+/g,' ')).slice(0,300),quantity:1,unit:'Paket',price:p.price_cents,amount:p.price_cents}];
  const data={...Object.fromEntries(['sender','address','taxId','iban','email'].map(k=>[k,sender[k]||''])),email:profile.from,profileId:profile.id,customer:customer.name,customerAddress:customer.street+'\n'+customer.postal_code+' '+customer.city+'\n'+customer.country,customerEmail:customer.email,date:today,serviceDate:p.appointment_date,dueDate,sourceContractNumber:v.reference,sourceContractId:v.id,sourceAppointmentProvisional:true,
   intro:p.deposit_required?'Vielen Dank für deine Buchung. Wie vereinbart berechne ich dir folgende Anzahlung.':'Vielen Dank für dein Vertrauen. Hier findest du die Schlussrechnung für die vereinbarten Leistungen.',
   note:'Zum Vertrag '+v.reference+'. '+(p.deposit_required?'30 % Anzahlung auf den Gesamtpreis; die Anzahlung wird in der Schlussrechnung angerechnet.':'Keine Anzahlung vereinbart. Abgerechnet wird der vollständige Paketpreis.')+'\n\n'+(profile.invoiceClosing||'Viele Grüße\nMark'),
   items:p.deposit_required?[{description:('30 % Anzahlung für '+p.name).slice(0,300),quantity:1,unit:'Pauschale',price:amount,amount}]:fullItems,advanceIds:[],advances:[],brandSnapshot:Object.fromEntries(['id','name','from','replyTo','color','logoBackground','logo','text','invoiceDesign','invoiceIntro','invoiceClosing'].filter(k=>profile[k]!==undefined).map(k=>[k,profile[k]]))};
  if(p.deposit_required)data.advanceBasis={mode:'percent',value:30,items:fullItems,total:p.price_cents,amount};
  let row=candidates[0];
  // The normal invoice API owns its transaction. A crash after creation is safe:
  // the immutable sourceContractId above matches the draft on the next retry.
  if(!row){const r=await worker.fetch(new Request(origin+'/api/invoices',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({data,kind})}),{DB:store.DB,BUCKET:store.BUCKET});const result=await r.json();if(!r.ok)fail(result.error||'Vertragsentwurf konnte nicht gespeichert werden.');row=result;}
  store.sqlite.exec('BEGIN');try{
   const docId='website-contract-'+v.id;
   store.sqlite.prepare('INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(docId,'Vertrag-'+v.reference+'.pdf','contract',fileKey,'application/pdf',new Date(v.acceptedAt*1000).toISOString());
   const record={...details,id:v.id,reference:v.reference,invoiceId:row.id,documentId:docId,customer:customer.name,importedAt:new Date().toISOString(),adopted:candidates.length===1};
   settings.set(key,record);settings.audit('contract_sync',v.id,'import_contract',record);store.sqlite.exec('COMMIT');return true;
  }catch(e){if(store.sqlite.isTransaction)store.sqlite.exec('ROLLBACK');throw e;}
 }
 async function syncLeads(){
  if(!config()?.leadsEnabled)return;
  const key='crm/website-cursor/'+config().sourceId;
  let cursor=settings.get(key)||0;
  for(let page=0;page<20;page++){
   const batch=await remote({leads:'1',afterSeq:String(cursor)});
   if(batch.version!==1||batch.environment!=='production'||batch.sourceId!==config().sourceId||!Array.isArray(batch.leads)||batch.leads.length>50)fail('Ungültiger Website-Anfragebestand.');
   for(const lead of batch.leads){
    if(!Number.isSafeInteger(lead.seq)||lead.seq<=cursor)fail('Ungültige Reihenfolge der Website-Anfragen.');
    importLead(lead);
    cursor=lead.seq;
    settings.set(key,cursor);
   }
   if(!batch.hasMore)return;
   if(!batch.leads.length)fail('Ungültige Seite mit Website-Anfragen.');
  }
 }
 const eur=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
 async function invoiceCall(pathname,body){const r=await worker.fetch(new Request(origin+pathname,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),{DB:store.DB,BUCKET:store.BUCKET});const v=await r.json();if(!r.ok)fail(v.error||'Rechnung konnte nicht geändert werden.',r.status);return v;}
 // Legal withdrawal via the website: the deposit invoice is cancelled (or the
 // draft moved to the recoverable trash) and Mark gets an e-mail. Refunds of
 // received payments are never automatic; the e-mail names amount and deadline.
 async function handleWithdrawals(){
  if(config()?.autoWithdraw!==true)return;
  const problems=[];
  for(const rec of settings.list('contract-sync/contract/')){
   if(!rec.withdrawn||!rec.withdrawnSeenAt||rec.withdrawal||!rec.invoiceId)continue;
   const key='contract-sync/contract/'+rec.id,today=berlinDate(),lines=[];let action='none',error=null;
   try{
    const row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(rec.invoiceId);
    if(!row)action='missing';
    else if(rec.adopted){action='manual';lines.push('Die Rechnung war schon vorher von Hand angelegt und wurde nicht automatisch geändert.');}
    else if(!row.number){if(!localRoute)fail('Entwurf kann nicht automatisch entfernt werden.');const r=await localRoute(new Request(origin+'/api/local/invoices/'+encodeURIComponent(row.id)+'/delete-draft',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({version:row.version})}));const v=await r.json();if(!r.ok)fail(v.error||'Entwurf konnte nicht entfernt werden.');action='draft_trashed';lines.push('Der Rechnungsentwurf wurde in den Papierkorb verschoben.');}
    else if(row.status==='cancelled'){action='already_cancelled';}
    else{const d=JSON.parse(row.data);const result=await invoiceCall('/api/invoices/'+encodeURIComponent(row.id)+'/cancel',{reason:'Widerruf des Vertrags '+rec.reference,date:today<d.date?d.date:today});action='cancelled';lines.push('Rechnung '+row.number+' wurde storniert'+(result.cancellation?.number?' (Storno '+result.cancellation.number+').':'.'));}
    const paid=row?store.sqlite.prepare("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount ELSE amount END),0) n FROM payments WHERE invoice_id=?").get(row.id).n:0;
    if(paid>0){const due=new Date(today+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+14);lines.push('Bereits bezahlt: '+eur(paid)+'. Bitte bis spätestens '+due.toISOString().slice(0,10).split('-').reverse().join('.')+' zurücküberweisen und die Rückzahlung in Klarbuch erfassen.');}
   }catch(e){error=e.message;action='failed';lines.push('Automatische Stornierung fehlgeschlagen: '+e.message+' Bitte in Klarbuch von Hand stornieren.');}
   const state={action,at:new Date().toISOString(),error,notified:false};settings.set(key,{...settings.get(key),withdrawal:state});settings.audit('contract_sync',rec.id,'withdrawal',state);
   try{
    if(!notifyOwner)fail('Benachrichtigung nicht verfügbar.');
    const profileId=rec.invoiceId?JSON.parse(store.sqlite.prepare('SELECT data FROM invoices WHERE id=?').get(rec.invoiceId)?.data||'{}').profileId:null;
    await notifyOwner(profileId,{subject:'Vertrag widerrufen: '+rec.reference+' ('+rec.customer+')',text:'Hallo Mark,\n\n'+rec.customer+' ('+rec.email+') hat den Vertrag '+rec.reference+' über die Website widerrufen.\n\n'+(lines.join('\n')||'In Klarbuch war nichts zu ändern.')+'\n\nKlarbuch'});
    settings.set(key,{...settings.get(key),withdrawal:{...state,notified:true}});
   }catch(e){problems.push(rec.reference+': Benachrichtigung fehlgeschlagen ('+e.message+')');}
   if(error)problems.push(rec.reference+': '+error);
  }
  if(problems.length)fail('Widerruf: '+problems.join(' | '));
 }
 async function autoSendDeposits(){
  const c=config();if(c?.autoSendAdvance!==true||isLiveCopy(store,environment))return;
  if(!autoDeliver)fail('Automatischer Rechnungsversand ist nicht verfügbar.');
  const since=Date.parse(c.autoSendSince);if(!Number.isFinite(since))fail('Automatischer Versand: Startzeitpunkt (autoSendSince) fehlt.');
  const problems=[];
  for(const rec of settings.list('contract-sync/contract/')){
   if(rec.skipped||rec.adopted||rec.withdrawn||rec.autoDelivery||!rec.invoiceId||!(Date.parse(rec.importedAt)>=since))continue;
   const row=store.sqlite.prepare('SELECT kind,status,data FROM invoices WHERE id=?').get(rec.invoiceId);
   if(!row||row.kind!=='advance'||row.status==='cancelled')continue;
   const key='contract-sync/contract/'+rec.id,at=new Date().toISOString();
   let prepared,mode=c.autoSendMode==='stripe-email'?'stripe-email':'pdf-email',stripeError=null;
   const profileId=JSON.parse(row.data).profileId;
   try{
    try{prepared=await autoDeliver(rec.invoiceId,{profileId,to:rec.email,mode});}
    catch(e){
     // Stripe unavailable (key, account, network): the customer still gets the PDF invoice with bank details.
     if(mode!=='stripe-email'||e.status===409)throw e;stripeError=e.message;mode='pdf-email';
     prepared=await autoDeliver(rec.invoiceId,{profileId,to:rec.email,mode});
    }
   }
   catch(e){
    // Nothing was sent. Do not retry every 15 seconds; Mark sends it manually.
    const state={state:'blocked',at,error:e.message};settings.set(key,{...settings.get(key),autoDelivery:state});settings.audit('contract_sync',rec.id,'auto_send_blocked',state);problems.push(rec.reference+': '+e.message);continue;
   }
   settings.set(key,{...settings.get(key),autoDelivery:{state:'sending',token:prepared.token,mode,linkUrl:prepared.linkUrl||null,stripeError,at}});
   let result;try{result=await prepared.send();}catch(e){result={state:'unknown',error:e.message};}
   const state={state:result.state,token:prepared.token,mode,linkUrl:prepared.linkUrl||null,stripeError,number:result.number||null,at,sentAt:result.sentAt||null,error:result.error||null};
   settings.set(key,{...settings.get(key),autoDelivery:state});settings.audit('contract_sync',rec.id,'auto_send_deposit',state);
   if(result.state!=='sent')problems.push(rec.reference+': '+(result.error||'Versand nicht bestätigt.'));
   else if(stripeError)problems.push(rec.reference+': ohne Stripe-Link als PDF gesendet ('+stripeError+')');
  }
  if(problems.length)fail('Automatischer Anzahlungsversand: '+problems.join(' | '));
 }
 // Payment state of automatically sent deposits for the website's contract
 // confirmation page: open (with Stripe link), partial, paid or cancelled.
 // Separate write key, only these fields, resent only when something changed.
 const PAYMENT_STATUS_URL='https://matchmaker-frankfurt.de/klarbuch-payment-status.php';
 async function pushPaymentStatus(){
  if(config()?.paymentStatusPush!==true||isLiveCopy(store,environment))return;
  // Schlüssel erst holen, wenn wirklich etwas zu senden ist (läuft auch nach jeder Änderung).
  let token=null;const writeToken=async()=>{if(!token)token=paymentTokenOverride||await vault.get('payment-status');if(!token)fail('Website-Zahlstatus: Schreibzugang fehlt.');return token;};
  const problems=[],linkPayments=settings.list('delivery/payment/');
  for(const rec of settings.list('contract-sync/contract/')){
   const a=rec.autoDelivery;if(!a||a.state!=='sent'||!rec.invoiceId)continue;
   const row=store.sqlite.prepare('SELECT number,status,total FROM invoices WHERE id=?').get(rec.invoiceId);if(!row?.number)continue;
   const booked=store.sqlite.prepare("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount ELSE amount END),0) n FROM payments WHERE invoice_id=?").get(rec.invoiceId).n;
   const viaStripe=linkPayments.some(p=>p.invoiceId===rec.invoiceId&&['ready','pending_balance','imported'].includes(p.state));
   const state=row.status==='cancelled'?'cancelled':booked>=row.total||viaStripe?'paid':booked>0?'partial':'open';
   const body={contractId:rec.id,state,invoiceNumber:row.number,amount:row.total,url:state==='open'&&a.linkUrl?a.linkUrl:null};
   const hash=sha(JSON.stringify(body)),key='contract-sync/contract/'+rec.id;if(rec.websitePayment?.hash===hash)continue;
   try{
    const auth='Bearer '+await writeToken();let r;try{r=await fetchImpl(PAYMENT_STATUS_URL,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)});}catch{fail('Website nicht erreichbar.');}
    if(!r.ok)fail('HTTP '+r.status);
    settings.set(key,{...settings.get(key),websitePayment:{hash,state,at:new Date().toISOString()}});
   }catch(e){problems.push(rec.reference+': '+e.message);}
  }
  if(problems.length)fail('Website-Zahlstatus: '+problems.join(' | '));
 }
 async function sync(){
  if(!enabled()||running)return {skipped:true};running=true;let imported=0;
  // Scan committed contracts from the beginning and use the durable import
  // journal for deduplication. Acceptance timestamps precede PDF rendering and
  // transaction commit, so a forward-only timestamp cursor could miss a slower
  // concurrent signature that commits behind the last observed timestamp.
  try{leadError=null;try{await syncLeads();}catch(e){leadError=e.message;}let cursor={time:0,id:''};
   for(let page=0;page<100;page++){
    const batch=await remote({afterTime:String(cursor.time),afterId:cursor.id});
    if(batch.version!==1||batch.environment!=='production'||batch.sourceId!==config().sourceId||!Array.isArray(batch.contracts)||batch.contracts.length>50)fail('Falscher Live-Vertragsbestand.');
    for(const v of batch.contracts){validate(v);if(v.acceptedAt<cursor.time||(v.acceptedAt===cursor.time&&v.id<=cursor.id))fail('Ungültige Reihenfolge der Vertragsdaten.');if(await importContract(v))imported++;cursor={time:v.acceptedAt,id:v.id};}
    if(!batch.hasMore)break;if(!batch.contracts.length)fail('Ungültige Vertragsseite.');
   }
   error=null;lastCheck={at:new Date().toISOString(),imported,total:settings.list('contract-sync/contract/').filter(r=>!r.skipped).length};if(imported||!settings.get('contract-sync/status'))settings.set('contract-sync/status',lastCheck);saveCursor(cursor);
   autoError=null;const autoProblems=[];try{await handleWithdrawals();}catch(e){autoProblems.push(e.message);}try{await autoSendDeposits();}catch(e){autoProblems.push(e.message);}try{await pushPaymentStatus();}catch(e){autoProblems.push(e.message);}if(autoProblems.length)autoError=autoProblems.join(' | ');
   return {ok:!leadError&&!autoError,imported,error:leadError||autoError};
  }catch(e){error=e.message;return {ok:false,error};}finally{try{await reconcileCrm();if(imported)await backup('nach automatischer Vertragsübernahme');}finally{running=false;}}
 }
 // Der Cursor merkt sich den neuesten gesehenen Vertrag; geschrieben wird nur, wenn er weiterrückt.
 function saveCursor(cursor){const saved=settings.get('contract-sync/cursor');if(cursor.time&&(!saved||cursor.time>saved.time||(cursor.time===saved.time&&cursor.id>saved.id)))settings.set('contract-sync/cursor',cursor);}
 // Schneller Check (alle 20 s): nur Verträge ab dem gespeicherten Cursor minus 15 Minuten
 // Sicherheitsabstand (spät eingetragene Unterschriften). Ohne neue oder geänderte Verträge wird
 // nichts in die Datenbank geschrieben. Ältere Verträge, deren Widerrufe und der CRM-Abgleich laufen
 // im vollen Abgleich (Start, stündlich, Knopf, Anstoß beim Öffnen).
 const QUICK_MARGIN=900;let quickRuns=0;
 async function quick(){
  if(!enabled()||running)return {skipped:true};
  const saved=settings.get('contract-sync/cursor');if(!saved?.time)return sync();
  running=true;let imported=0,changed=false;
  try{
   // Website-Anfragen (Leads) alle 2 Minuten; geschrieben wird nur bei neuen Anfragen.
   if(quickRuns++%6===0&&config()?.leadsEnabled){try{await syncLeads();leadError=null;}catch(e){leadError=e.message;}}
   let cursor={time:Math.max(0,saved.time-QUICK_MARGIN),id:''},newest=saved;
   for(let page=0;page<20;page++){
    const batch=await remote({afterTime:String(cursor.time),afterId:cursor.id});
    if(batch.version!==1||batch.environment!=='production'||batch.sourceId!==config().sourceId||!Array.isArray(batch.contracts)||batch.contracts.length>50)fail('Falscher Live-Vertragsbestand.');
    for(const v of batch.contracts){validate(v);if(v.acceptedAt<cursor.time||(v.acceptedAt===cursor.time&&v.id<=cursor.id))fail('Ungültige Reihenfolge der Vertragsdaten.');
     const key='contract-sync/contract/'+v.id,before=JSON.stringify(settings.get(key));
     if(await importContract(v))imported++;else if(JSON.stringify(settings.get(key))!==before)changed=true;
     cursor={time:v.acceptedAt,id:v.id};if(cursor.time>newest.time||(cursor.time===newest.time&&cursor.id>newest.id))newest=cursor;}
    if(!batch.hasMore)break;if(!batch.contracts.length)fail('Ungültige Vertragsseite.');
   }
   error=null;
   if(imported||changed){
    saveCursor(newest);
    if(imported){lastCheck={at:new Date().toISOString(),imported,total:settings.list('contract-sync/contract/').filter(r=>!r.skipped).length};settings.set('contract-sync/status',lastCheck);}
    autoError=null;const autoProblems=[];try{await handleWithdrawals();}catch(e){autoProblems.push(e.message);}try{await autoSendDeposits();}catch(e){autoProblems.push(e.message);}try{await pushPaymentStatus();}catch(e){autoProblems.push(e.message);}if(autoProblems.length)autoError=autoProblems.join(' | ');
   }else lastCheck={...(lastCheck||{}),at:new Date().toISOString(),imported:0};
   return {ok:!autoError,quick:true,imported,changed,error:autoError};
  }catch(e){error=e.message;return {ok:false,quick:true,error};}
  finally{try{if(imported||changed)await reconcileCrm();if(imported)await backup('nach automatischer Vertragsübernahme');}finally{running=false;}}
 }
 async function route(request){const p=new URL(request.url).pathname;if(environment.testing)return null;
  if(p==='/api/local/contracts/status'&&request.method==='GET')return json({enabled:enabled(),running,error:error||autoError,lastSync:lastCheck,contracts:settings.list('contract-sync/contract/').filter(r=>!r.skipped)});
  if(p==='/api/local/contracts/sync'&&request.method==='POST'){if(request.headers.get('Origin')!==origin)fail('Ungültiger Aufruf.',403);return json(await sync());}
  return null;
 }
 return {sync,quick,pushPaymentStatus:async()=>{try{await pushPaymentStatus();}catch(e){autoError=e.message;}},route,status:()=>({enabled:enabled(),leadsEnabled:enabled()&&!!config()?.leadsEnabled,running,error:error||leadError||autoError,lastSync:lastCheck?.at||null})};
}
