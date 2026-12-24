import { facturXFor } from './einvoice.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { json,fail } from './common.mjs';
import { invoiceTitle,emailTemplates,validateEmailTemplates,deliveryMode } from './invoice-workflow.mjs';
import { invoiceHtml,validateInvoice } from './invoice-server.mjs';
import {contractCopy} from './local-crm.mjs';
import { sha,safeName } from './local-storage.mjs';
import { shrinkLogo } from './local-logo.mjs';
import { MEDIA_DESIGN,MEDIA_FINAL_INTRO } from './invoice-media-design.mjs';
import { secretVault,settingsStore } from './local-secrets.mjs';
import { blockIfLiveCopy } from './local-live-copy.mjs';
import { owner } from './local-owner.mjs';
export const ARCHIVE_BCC=String(owner.archiveBcc||'').toLowerCase();
const uniqueRecipients=values=>[...new Map(values.filter(Boolean).map(a=>[a.toLowerCase(),a])).values()];
const customerRecipients=record=>uniqueRecipients([record.to,record.to2]);
export const mailRecipients=(to,to2)=>uniqueRecipients([to,to2,ARCHIVE_BCC]);
function recipientResult(record,result){const accepted=(result.accepted||[]).map(a=>String(a).toLowerCase());record.recipientStatus=customerRecipients(record).map(address=>({address,state:accepted.includes(address.toLowerCase())?'accepted':'rejected'}));const rejected=record.recipientStatus.filter(x=>x.state==='rejected');if(rejected.length)record.recipientWarning='Nicht vom Mailserver angenommen: '+rejected.map(x=>x.address).join(', ')+'. Bereits angenommene Empfänger bitte nicht erneut anschreiben.';else delete record.recipientWarning;return record.recipientStatus.some(x=>x.state==='accepted');}
function archiveResult(record,result){if(!ARCHIVE_BCC){delete record.bccStatus;delete record.archiveWarning;return;}record.bccStatus=result.accepted?.some(a=>String(a).toLowerCase()===ARCHIVE_BCC)?'accepted':'failed';if(record.bccStatus==='failed')record.archiveWarning='Die BCC-Kopie wurde vom Mailserver nicht angenommen. Die Kunden-E-Mail bitte nicht deshalb erneut senden.';else delete record.archiveWarning;}
function archiveFailure(record){if(record.bccStatus==='pending')record.bccStatus=record.state==='unknown'?'unknown':'not_sent';}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const header=(v,max=250)=>{if(typeof v!=='string'||v.length>max||/[\r\n\0]/.test(v))fail('Bitte die einzeiligen Textfelder prüfen.');return v.trim();};
const email=(v,optional=false)=>{const s=header(v||'');if(optional&&!s)return '';if(!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(s))fail('Bitte eine gültige E-Mail-Adresse angeben.');return s;};
export function validateLogo(v=''){if(!v)return '';if(typeof v!=='string'||v.length>700000||!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(v))fail('Logo: bitte PNG oder JPG bis 500 KB verwenden.');const b=Buffer.from(v.split(',')[1],'base64');if(b.length>500000||!(v.startsWith('data:image/png;')?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):b[0]===255&&b[1]===216&&b[2]===255))fail('Ungültiges Logo.');
  // Große PNG-Logos werden beim Speichern verkleinert (max. 600×300 px, Palette): Das Logo steht in jedem Entwurf und Protokolleintrag.
  return shrinkLogo(v);}
export function validateProducts(products=[]){
  if(!Array.isArray(products)||products.length>50)fail('Bitte höchstens 50 Leistungsvorlagen hinterlegen.');const ids=new Set();
  return products.map(x=>{if(!x||typeof x!=='object')fail('Ungültige Leistungsvorlage.');const p={id:x.id||randomUUID(),name:header(x.name||'',100),description:x.description||'',unit:header(x.unit||'Paket',30),price:x.price};if(typeof p.description==='string'&&!p.description.toLowerCase().includes(p.name.toLowerCase()))p.description=p.name+' · '+p.description;if(!/^[a-zA-Z0-9-]{1,80}$/.test(p.id)||ids.has(p.id)||!p.name||typeof p.description!=='string'||!p.description.trim()||p.description.length>300||!Number.isSafeInteger(p.price)||p.price<0||p.price>999999900)fail('Bitte Paketname, Beschreibung und gültigen Europreis prüfen.');ids.add(p.id);return p;});
}
function validateSmtp(input,from){const s=input||{},smtp={host:header(s.host||'').trim(),port:Number(s.port||587),user:header(s.user||from)};if((smtp.host&&!/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(smtp.host))||![465,587].includes(smtp.port)||!smtp.user)fail('SMTP: bitte Server, Login und Port 465 oder 587 angeben.');return smtp;}
/** Eigenständiges Postfach (Einstellungen → Postfächer). Mehrere Marken können darüber senden. */
export function validateMailbox(input){const box={id:input.id||randomUUID(),from:email(input.from)};if(!/^[a-zA-Z0-9-]{1,80}$/.test(box.id))fail('Ungültiges Postfach.');box.smtp=validateSmtp(input.smtp,box.from);if(!box.smtp.host)fail('Bitte den SMTP-Server angeben.');return box;}
/** Sagt verständlich, woran die Anmeldung am Mailserver gescheitert ist. Ohne Einzelheiten des Servers. */
export function smtpProblem(e){const start='SMTP-Anmeldung fehlgeschlagen. ',code=e?.code||'';
  if(code==='EAUTH')return start+'Der Mailserver hat Login oder Passwort abgelehnt.';
  if(code==='EDNS'||['ENOTFOUND','EAI_AGAIN'].includes(e?.errno)||/ENOTFOUND|EAI_AGAIN/.test(code+String(e?.message||'')))return start+'Diesen SMTP-Server gibt es nicht oder er ist nicht erreichbar. Bitte die Schreibweise prüfen.';
  if(['ETIMEDOUT','ECONNECTION','ESOCKET','ECONNREFUSED','ETLS'].includes(code))return start+'Es kam keine sichere Verbindung zum Server zustande. Bitte Server und Port prüfen.';
  return start+'Bitte Server, Login und Passwort prüfen.';}
export function validateProfile(input){const p={id:input.id||randomUUID(),name:header(input.name||''),from:email(input.from),replyTo:email(input.replyTo,true),phone:header(input.phone||'',40),color:input.color||'#315f54',logoBackground:input.logoBackground||'#ffffff',invoiceDesign:input.invoiceDesign||'classic',invoiceIntro:input.invoiceIntro||'',invoiceClosing:input.invoiceClosing||'',products:validateProducts(input.products),logo:validateLogo(input.logo),text:input.text||'Hallo,\n\nanbei erhältst du deine Rechnung. Vielen Dank für deinen Auftrag!\n\nViele Grüße'};if(!/^[a-zA-Z0-9-]{1,80}$/.test(p.id)||!p.name||!/^#[a-fA-F0-9]{6}$/.test(p.color)||!/^#[a-fA-F0-9]{6}$/.test(p.logoBackground)||typeof p.text!=='string'||p.text.length>5000||!['classic','matchmaker-v1','true-love-v1',MEDIA_DESIGN].includes(p.invoiceDesign)||[p.invoiceIntro,p.invoiceClosing].some(v=>typeof v!=='string'||v.length>1500))fail('Bitte Markenname, Farbe und Nachricht prüfen.');try{p.emailTemplates=validateEmailTemplates(input.emailTemplates,p);}catch(e){fail(e.message);}p.smtp=validateSmtp(input.smtp,p.from);return p;}
export function emailContent({row,profile,to,subject,text,link,confirmation,statement=false,testing=true}){const d=JSON.parse(row.data),amount=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(row.total/100),title=(testing?'[TEST] ':'')+subject.replace(/^\[TEST\]\s*/i,'');
  const brand=d.brandSnapshot||profile,remaining=row.remaining??row.total,credited=(d.advances||[]).reduce((n,a)=>n+a.total,0),fmt=n=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(n/100),heading=confirmation?'Zahlungsbestätigung':statement?'Zahlungsübersicht zu Rechnung':invoiceTitle(row.kind),logo=brand.logo;
  const wedding=brand.invoiceDesign==='true-love-v1',media=brand.invoiceDesign===MEDIA_DESIGN,modern=wedding||media||brand.invoiceDesign==='matchmaker-v1',ink=media?'#1b1815':modern?'#18181b':'#24332d',muted=media?'#655f59':modern?'#52525b':'#52645c',page=wedding?'#f7f5f2':media?'#faf5f0':modern?'#f4f4f5':'#f3f5f4',line=media?'#dddad6':modern?'#e4e4e7':'#e4e9e6',accent=media&&brand.color.toLowerCase()==='#f2590d'?'#b63c00':brand.color; // Markenorange ist für kleine Schrift zu hell
 
  const html=`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${page};font-family:Arial,sans-serif;color:${ink}"><table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="padding:24px 12px"><table role="presentation" style="width:100%;max-width:600px;margin:auto;border-collapse:collapse;background:#fff"><tr><td style="padding:28px;border-top:5px solid ${brand.color}">${logo?'<img src="cid:klarbuch-brand" alt="'+esc(brand.name)+'" style="max-width:'+(wedding?220:180)+'px;max-height:80px;display:block;margin-bottom:18px">':''}<p style="margin:0;font-weight:bold;font-size:18px">${esc(brand.name)}</p>${testing?`<p style="padding:10px;background:${modern?'#fef2f2':'#fff3d6'};color:${modern?'#991b1b':'#70520d'};font-size:12px">TESTUMGEBUNG · Dies ist eine Testrechnung. Stripe-Links führen ausschließlich zu Testzahlungen.</p>`:''}<h1 style="${wedding?"font-family:Georgia,Times,serif;font-weight:400;":""}font-size:25px;margin:25px 0 8px">${esc(heading)} ${esc(row.number)}</h1><p style="font-size:14px;color:${muted}">${esc(d.customer)} · ${row.kind==='final'?'Gesamtbetrag ':'Rechnungsbetrag '}${esc(amount)}${credited?' · Anzahlung '+esc(fmt(credited)):''}<br><strong>${confirmation?'Bestätigte '+(testing?'Testzahlung':'Zahlung')+': '+esc(fmt(confirmation.amount)):'Offener Betrag: '+esc(fmt(remaining))}</strong></p><p style="font-size:15px;line-height:1.7">${esc(text).replace(/\n/g,'<br>')}</p>${link?`<table role="presentation" style="margin:24px 0;border-collapse:collapse"><tr><td style="background:${accent};padding:14px 22px;border-radius:6px"><a href="${esc(link.url)}" style="color:#fff;font-weight:bold;text-decoration:none">${testing?'Testzahlung mit Stripe öffnen':'Mit Stripe bezahlen'}</a></td></tr></table><p style="font-size:12px;line-height:1.5">${media?'Alternativ können Sie':'Alternativ kannst du'} den Link kopieren:<br><a href="${esc(link.url)}" style="color:${accent};word-break:break-all">${esc(link.url)}</a></p>`:''}<p style="font-size:13px;line-height:1.6">${(statement?'Die Zahlungsübersicht ':'Die Rechnung ')+(media?'finden Sie':'findest du')+' als PDF im Anhang.'}</p><hr style="border:0;border-top:1px solid ${line};margin:25px 0"><p style="font-size:11px;color:${muted};line-height:1.6">${esc(d.sender)}<br>${esc(d.address).replace(/\n/g,'<br>')}<br>${esc(profile.replyTo||profile.from)}</p></td></tr></table></td></tr></table></body></html>`;
  return {subject:title,html,text:(testing?'TESTUMGEBUNG · Testrechnung / ausschließlich Stripe-Testzahlungen\n\n':'')+brand.name+'\n'+heading+' '+row.number+' · '+amount+(credited?'\nVerrechnete Anzahlung: '+fmt(credited):'')+(confirmation?'\nBestätigte '+(testing?'Testzahlung':'Zahlung')+': '+fmt(confirmation.amount):'\nOffener Betrag: '+fmt(remaining))+'\n\n'+text+(statement?'\n\nDie Zahlungsübersicht ist als PDF angehängt.':'\n\nDie Rechnung ist als PDF angehängt.')+(link?'\n'+(testing?'Testzahlungslink':'Zahlungslink')+': '+link.url:'')+'\n\n'+d.sender+'\n'+d.address};
}
export function createDelivery({store,worker,environment,origin,archiveRoot,reconcile,pdfPath,paymentStatement,backup,paymentLinks,vault=secretVault(store.dataRoot,'smtp'),transportFactory=options=>nodemailer.createTransport(options)}){
  const settings=settingsStore(store),prefix='delivery/profile/',outbox='delivery/outbox/';
  const getProfile=id=>settings.get(prefix+id);
  const smtpContext=p=>sha(JSON.stringify([p.from,p.smtp.host,p.smtp.port,p.smtp.user]));
  // Eine Marke sendet über ein eigenes Postfach (mailboxId) oder über den Zugang, der direkt in ihr steht.
  // Absender und Server des Postfachs stehen als Kopie in der Marke, das Passwort nur einmal beim Postfach.
  const boxes='delivery/mailbox/',getMailbox=id=>settings.get(boxes+id),asSender=box=>({...box,mailboxId:box.id});
  const accessId=p=>p.mailboxId?'mailbox-'+p.mailboxId:p.id,checkKey=p=>'delivery/profile-check/'+accessId(p);
  const smtpStatus=p=>{const check=settings.get(checkKey(p));return check?.context===smtpContext(p)?check:null;};
  const linkMailbox=(profile,box)=>{const next={...profile,mailboxId:box.id,from:box.from,smtp:box.smtp};delete next.key;settings.set(prefix+next.id,next);settings.audit('brand_profile',next.id,'save',next);return next;};
  async function mailboxes(){const profiles=settings.list(prefix);return Promise.all(settings.list(boxes).map(async({key,...box})=>({...box,passwordConfigured:!!await profileSecret(asSender(box)),smtpStatus:smtpStatus(asSender(box)),brands:profiles.filter(p=>p.mailboxId===box.id).map(p=>({id:p.id,name:p.name}))})));}
  async function verifySmtp(p){const t=await transport(p),context=smtpContext(p),at=new Date().toISOString();
    try{await t.verify();settings.set(checkKey(p),{state:'verified',context,at});return json({ok:true,message:'SMTP-Anmeldung erfolgreich. Es wurde keine E-Mail versendet.'});}
    catch(e){const error=smtpProblem(e);settings.set(checkKey(p),{state:'failed',context,at,error});fail(error,502);}finally{t.close?.();}}
  async function mailboxRoute(request,p,m){
    if(p==='/api/local/mailboxes'&&m==='GET')return json({mailboxes:await mailboxes()});
    if(p==='/api/local/mailboxes'&&m==='POST'){
      const input=await request.json(),isNew=!input.id;if(!isNew&&!getMailbox(input.id))fail('Dieses Postfach gibt es nicht mehr.',404);
      const box=validateMailbox(input),password=input.password;
      if(settings.list(boxes).some(b=>b.id!==box.id&&b.from.toLowerCase()===box.from.toLowerCase()))fail('Für diese Adresse gibt es schon ein Postfach.',409);
      if(password)await vault.set(accessId(asSender(box)),JSON.stringify({password,context:smtpContext(box)}));
      settings.set(boxes+box.id,box);settings.audit('mailbox',box.id,'save',box);
      // Marken mit diesem Postfach ziehen mit. Ein neues Postfach übernimmt Marken derselben Adresse, die noch keinen Server haben.
      for(const profile of settings.list(prefix))if(profile.mailboxId===box.id||(isNew&&!profile.mailboxId&&!profile.smtp?.host&&profile.from.toLowerCase()===box.from.toLowerCase()))linkMailbox(profile,box);
      return json({mailbox:(await mailboxes()).find(b=>b.id===box.id)});
    }
    const match=p.match(/^\/api\/local\/mailboxes\/([^/]+)(\/verify)?$/),box=match&&getMailbox(decodeURIComponent(match[1]));if(!box)fail('Dieses Postfach gibt es nicht mehr.',404);
    if(match[2]&&m==='POST')return verifySmtp(asSender(box));
    if(!match[2]&&m==='DELETE'){
      const used=settings.list(prefix).filter(p=>p.mailboxId===box.id).map(p=>p.name);if(used.length)fail('Darüber '+(used.length>1?'senden':'sendet')+' noch '+used.join(', ')+'. Bitte dort zuerst ein anderes Postfach wählen.',409);
      await vault.remove?.(accessId(asSender(box)));settings.remove(checkKey(asSender(box)));settings.remove(boxes+box.id);settings.audit('mailbox',box.id,'delete',box);return json({ok:true});
    }
    fail('Unbekannte Postfachfunktion.',404);
  }
  async function profileSecret(p){const raw=await vault.get(accessId(p));if(!raw)return null;let v;try{v=JSON.parse(raw);}catch{return null;}return v.context===smtpContext(p)?v.password:null;}
  // Schutz vor Doppelversand: Ein Versand derselben Rechnung (gleiches Dokument) läuft noch, ist unklar
  // oder ging vor weniger als 30 Minuten raus. Dann nur mit ausdrücklichem „Trotzdem erneut senden“.
  const RESEND_WINDOW=30*60000,inflight=new Set();
  function recentDelivery(invoiceId,documentKind,except){const now=Date.now(),kind=documentKind||'invoice';return settings.list(outbox).filter(r=>r.invoiceId===invoiceId&&r.id!==except&&!r.contractId&&r.mode!=='payment-confirmation'&&(r.documentKind||'invoice')===kind&&(['queued','sending','unknown'].includes(r.state)||(r.state==='sent'&&now-Date.parse(r.sentAt||r.at)<RESEND_WINDOW))).sort((a,b)=>(b.sentAt||b.at).localeCompare(a.sentAt||a.at))[0]||null;}
  const duplicateInfo=r=>r&&{state:r.state,at:r.sentAt||r.at,to:[r.to,r.to2].filter(Boolean).join(', '),subject:r.subject};
  async function profiles(){return Promise.all(settings.list(prefix).map(async p=>{const {key,...clean}=p;return {...clean,emailTemplates:emailTemplates(p),passwordConfigured:!!await profileSecret(p),smtpStatus:smtpStatus(p)};}));}
  function branding(p){return {id:p.id,name:p.name,from:p.from,replyTo:p.replyTo,...(p.phone&&{phone:p.phone}),color:p.color,logoBackground:p.logoBackground||p.color,logo:p.logo,text:p.text,invoiceDesign:p.invoiceDesign||'classic',invoiceIntro:p.invoiceIntro||'',invoiceClosing:p.invoiceClosing||''};}
  function applyBrand(data){if(data.profileId){const p=getProfile(data.profileId);if(!p)fail('Bitte ein bestehendes Markenprofil wählen.');const sender=settings.get('sender')||{};data={...data,...Object.fromEntries(['sender','address','taxId','iban','email'].map(k=>[k,sender[k]||''])),email:p.from,brandSnapshot:branding(p)};}else delete data.brandSnapshot;return data;}
  async function prepareRequest(request){const u=new URL(request.url);if(u.pathname==='/api/invoices'&&request.method==='POST'){const b=await request.json();b.data=applyBrand(b.data||{});return new Request(request.url,{method:request.method,headers:request.headers,body:JSON.stringify(b)});}const match=u.pathname.match(/^\/api\/invoices\/([^/]+)\/issue$/);if(match&&request.method==='POST'){const r=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(decodeURIComponent(match[1]));if(r&&!r.number){const data=applyBrand(JSON.parse(r.data));const updated=await call('/api/invoices',{id:r.id,data,kind:r.kind,version:r.version});if(!updated.id)fail('Der Entwurf konnte nicht vorbereitet werden.');}}return request;}
  async function call(endpoint,body){const r=await worker.fetch(new Request(origin+endpoint,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),{DB:store.DB,BUCKET:store.BUCKET});const v=await r.json();if(!r.ok)fail(v.error||'Rechnung nicht erreichbar.',r.status);return v;}
  async function invoice(id){const r=(await call('/api/invoices')).find(r=>r.id===id);if(!r?.number)fail('Bitte die Rechnung zuerst ausstellen.');if(JSON.parse(r.data).historical)fail('Die Rekonstruktions-PDF dient der Nachtragung und wird hier nicht erneut als Rechnung versendet.');if(r.status==='cancelled'||r.kind==='cancellation')fail('Stornierte Rechnungen werden nicht als Zahlungsaufforderung versendet.');return r;}
  // E-Rechnung: die versendete Rechnungs-PDF trägt die ZUGFeRD-Daten in sich (abschaltbar über e-invoice/config).
  const eInvoiceOn=()=>{try{const v=store.sqlite.prepare("SELECT value FROM settings WHERE key='e-invoice/config'").get();return v?JSON.parse(v.value).attach!==false:true;}catch{return true;}};
  const invoiceBytes=row=>{const b=fs.readFileSync(pdfPath(row));if(!eInvoiceOn()||!row.number)return b;try{return facturXFor(row,b);}catch(e){console.error('E-Rechnung nicht eingebettet',row.number,e.message);return b;}};
  async function deliveryAttachment(row,choice){
    if(![undefined,'invoice','balance','receipt','invoice-receipt'].includes(choice))fail('Bitte ein verfügbares Dokument wählen.');
    if(choice==='receipt'||choice==='invoice-receipt'){
      if(choice==='invoice-receipt'&&JSON.parse(row.data).externalImport?.paymentDiscrepancy)fail('Bitte die Zahlungsbestätigung einzeln versenden.');
      if(!paymentStatement)fail('Zahlungsbestätigung derzeit nicht verfügbar.');
      const receipt=await paymentStatement(row,true);
      if(choice==='receipt')return {...receipt,kind:choice};
      return {bytes:invoiceBytes(row),filename:row.number+'.pdf',kind:choice,fingerprint:receipt.fingerprint,extra:receipt};
    }
    const kind=choice==='balance'||JSON.parse(row.data).externalImport?.paymentDiscrepancy?'balance':'invoice';
    if(kind==='balance'){if(!paymentStatement)fail('Zahlungsübersicht derzeit nicht verfügbar.');const result=await paymentStatement(row);return {...result,kind};}
    return {bytes:invoiceBytes(row),filename:row.number+'.pdf',kind};
  }
  function contractRow(copy){
    return {number:copy.record.reference,data:JSON.stringify({date:copy.created.slice(0,10)}),remaining:0};
  }
  function messageFor(row,profile,options){
    if(options.documentKind==='contract'||options.documentKind==='receipt'){
      const prefix=environment.testing?'[TEST] ':'';
      return {subject:prefix+options.subject.replace(/^\[TEST\] /,''),text:(environment.testing?'TESTUMGEBUNG\n\n':'')+options.text,html:'<p>'+esc(options.text).replaceAll('\n','<br>')+'</p>'};
    }
    return emailContent({...options,row,profile,testing:environment.testing});
  }
  async function previewContract(id,input){
    const copy=contractCopy(store,id),profile=getProfile(input.profileId);
    if(copy.record.withdrawn)fail('Dieser Vertrag wurde widerrufen.',409);
    if(!profile||profile.invoiceDesign!=='matchmaker-v1')fail('Bitte das Matchmaker-Markenprofil wählen.');
    if(!await profileSecret(profile))fail('Bitte zuerst das SMTP-Postfach im Markenprofil verbinden.');
    const to=email(input.to),subject=header(input.subject||'Vertragskopie '+copy.record.reference),text=input.text;
    if(typeof text!=='string'||!text.trim()||text.length>5000)fail('Bitte einen Nachrichtentext bis 5.000 Zeichen angeben.');
    const row=contractRow(copy),content=messageFor(row,profile,{subject,text,documentKind:'contract'}),token=randomUUID();
    const record={id:token,contractId:id,number:row.number,profileId:profile.id,profileHash:sha(JSON.stringify(profile)),to,bcc:ARCHIVE_BCC,subject:content.subject,text,mode:'contract-copy',pdfHash:sha(copy.bytes),documentKind:'contract',attachmentName:copy.filename,state:'prepared',at:new Date().toISOString(),messageId:'<'+token+'@klarbuch.local>'};
    settings.set(outbox+token,record);
    return {token,to,bcc:ARCHIVE_BCC,from:profile.from,subject:content.subject,text:content.text,attachment:copy.filename};
  }
  async function transport(p){blockIfLiveCopy(store,environment,'Der Mailversand');if(!p.smtp.host)fail('Bitte den SMTP-Server dieses Profils ergänzen.');const password=await profileSecret(p);if(!password)fail('Bitte das SMTP-Passwort dieses Profils in Klarbuch speichern.');return transportFactory({host:p.smtp.host,port:p.smtp.port,secure:p.smtp.port===465,requireTLS:true,tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},auth:{user:p.smtp.user,pass:password},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000,dnsTimeout:10000,disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false});}
  async function preview(id,input){const row=await invoice(id),profile=getProfile(input.profileId);if(!profile)fail('Bitte ein Markenprofil wählen.');const balance=input.documentKind==='balance'||!!JSON.parse(row.data).externalImport?.paymentDiscrepancy,to=email(input.to),to2=email(input.to2,true),subject=header(input.subject||(balance?'Zahlungsübersicht zu Rechnung ':invoiceTitle(row.kind)+' ')+row.number);if(!subject)fail('Bitte einen Betreff angeben.');let mode;try{mode=deliveryMode(input);}catch(e){fail(e.message);}const text=input.text??(balance?'Hallo,\n\nim Anhang findest du die aktuelle Zahlungsübersicht zu Rechnung '+row.number+'. Erhalten / verrechnet: '+new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(row.paid_amount/100)+'. Offen: '+new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(row.remaining/100)+'.\n\nViele Grüße\n'+profile.name:emailTemplates(profile)[row.kind]?.[mode==='stripe-email'?'stripe':'pdf']??profile.text);if(typeof text!=='string'||!text.trim()||text.length>5000)fail('Bitte einen Nachrichtentext bis 5.000 Zeichen angeben.');if(!await profileSecret(profile))fail('Bitte zuerst das SMTP-Postfach im Markenprofil verbinden.');await reconcile();if(mode==='stripe-email'&&['receipt','invoice-receipt'].includes(input.documentKind))fail('Für eine Zahlungsbestätigung PDF-Versand wählen.');const link=mode==='stripe-email'?await paymentLinks.create(id):null;const attachment=await deliveryAttachment(row,input.documentKind),bytes=attachment.bytes,content=messageFor(row,profile,{to,subject,text,link,statement:attachment.kind==='balance',documentKind:attachment.kind}),token=randomUUID();
    const record={id:token,invoiceId:id,number:row.number,profileId:profile.id,profileHash:sha(JSON.stringify(profile)),to,to2,bcc:ARCHIVE_BCC,subject:content.subject,text,mode,automaticConfirmation:mode==='stripe-email'&&row.kind!=='final',includeLink:mode==='stripe-email',remaining:row.remaining,linkId:link?.linkId||null,linkUrl:link?.url||null,pdfHash:sha(bytes),documentKind:attachment.kind,documentFingerprint:attachment.fingerprint||null,attachmentName:attachment.filename,state:'prepared',at:new Date().toISOString(),messageId:'<'+token+'@klarbuch.local>'};settings.set(outbox+token,record);
    return {token,to,to2,bcc:ARCHIVE_BCC,from:profile.from,replyTo:profile.replyTo||profile.from,subject:content.subject,mode,automaticConfirmation:mode==='stripe-email'&&row.kind!=='final',remaining:row.remaining,linkUrl:link?.url||null,html:content.html.replace('cid:klarbuch-brand',JSON.parse(row.data).brandSnapshot?.logo??profile.logo??''),text:content.text,attachment:[attachment.filename,attachment.extra?.filename].filter(Boolean).join(', '),documentKind:attachment.kind,pdfHash:record.pdfHash,expiresAt:new Date(Date.now()+30*60000).toISOString(),recentDelivery:duplicateInfo(recentDelivery(id,attachment.kind,token))};
  }
  async function send(input,expected){const lockKey=settings.get(outbox+input?.token)?.invoiceId||settings.get(outbox+input?.token)?.contractId;if(lockKey&&inflight.has(lockKey))fail('Diese Rechnung wird gerade versendet. Bitte kurz warten und den Versandverlauf prüfen.',409);if(lockKey)inflight.add(lockKey);try{return await sendLocked(input,expected);}finally{if(lockKey)inflight.delete(lockKey);}}
  async function sendLocked(input,expected){if(input.confirm!==true)fail('Bitte den Versand in der Vorschau ausdrücklich bestätigen.');const record=settings.get(outbox+input.token);if(!record||(expected==='contract'?!record.contractId:expected&&record.invoiceId!==expected))fail('Bitte eine neue Versandvorschau öffnen.');if(record.state==='sent')return record;if(record.state!=='prepared')fail('Dieser Versand wurde bereits versucht. Bitte den Verlauf prüfen und bewusst eine neue Vorschau öffnen.',409);if(Date.now()-Date.parse(record.at)>30*60000)fail('Versandvorschau abgelaufen. Bitte erneut prüfen.',409);
    const copy=record.contractId?contractCopy(store,record.contractId):null;
    if(copy?.record.withdrawn)fail('Dieser Vertrag wurde widerrufen.',409);
    const row=copy?contractRow(copy):await invoice(record.invoiceId),profile=getProfile(record.profileId);
    if(!profile||sha(JSON.stringify(profile))!==record.profileHash)fail('Das Markenprofil wurde geändert. Bitte Vorschau erneuern.',409);
    if(!copy)await reconcile();
    const attachment=copy?{...copy,kind:'contract'}:await deliveryAttachment(row,record.documentKind),pdf=attachment.bytes;
    if(record.documentFingerprint&&(attachment.fingerprint!==record.documentFingerprint||row.remaining!==record.remaining))fail('Der Zahlungsstand wurde geändert. Bitte eine neue E-Mail-Vorschau öffnen.',409);
    if(sha(pdf)!==record.pdfHash)fail('Das Dokument wurde verändert.',409);
    if(record.includeLink&&record.remaining!==row.remaining)fail('Der offene Betrag wurde geändert. Bitte Vorschau erneuern.',409);
    const link=record.includeLink?await paymentLinks.create(row.id):null;
    if((link?.linkId||null)!==(record.linkId||null))fail('Der Zahlungslink wurde geändert. Bitte Vorschau erneuern.',409);
    record.bcc=ARCHIVE_BCC;record.bccStatus='pending';
    const content=messageFor(row,profile,{to:record.to,subject:record.subject,text:record.text,link,statement:attachment.kind==='balance',documentKind:record.documentKind});
    const attachments=[attachment,...(attachment.extra?[attachment.extra]:[])].map(item=>({filename:item.filename,content:item.bytes,contentType:'application/pdf'}));
    const logo=copy?null:JSON.parse(row.data).brandSnapshot?.logo??profile.logo;
    if(logo)attachments.push({filename:'logo.'+(logo.startsWith('data:image/png')?'png':'jpg'),content:Buffer.from(logo.split(',')[1],'base64'),contentType:logo.startsWith('data:image/png')?'image/png':'image/jpeg',cid:'klarbuch-brand'});
    const mime=(await nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows',disableFileAccess:true,disableUrlAccess:true}).sendMail({from:{name:profile.name,address:profile.from},to:customerRecipients(record),replyTo:profile.replyTo||profile.from,subject:content.subject,text:content.text,html:content.html,messageId:record.messageId,date:new Date(record.at),attachments})).message;
    const dir=path.join(archiveRoot,JSON.parse(row.data).date.slice(0,4),copy?'Vertraege':'Rechnungen','Versand');fs.mkdirSync(dir,{recursive:true,mode:0o700});const file=path.join(dir,safeName(row.number)+'_'+record.id+'.eml');fs.writeFileSync(file,mime,{flag:'wx',mode:0o600});record.emlPath=path.relative(archiveRoot,file);record.emlHash=sha(mime);if(record.automaticConfirmation){const confirmationPdf=path.join(dir,safeName(row.number)+'_'+record.id+'.pdf');fs.writeFileSync(confirmationPdf,pdf,{flag:'wx',mode:0o600});record.confirmationPdf=path.relative(archiveRoot,confirmationPdf);}record.state='queued';settings.set(outbox+record.id,record);
    let t;try{t=await transport(profile);await t.verify();}catch{record.state='failed';record.error='SMTP-Verbindung oder Anmeldung fehlgeschlagen. Bitte Profil prüfen.';archiveFailure(record);settings.set(outbox+record.id,record);settings.audit('delivery',record.id,'failed',record);t?.close?.();return record;}
    record.state='sending';settings.set(outbox+record.id,record);
    try{const r=await t.sendMail({envelope:{from:profile.from,to:mailRecipients(record.to,record.to2)},raw:mime});archiveResult(record,r);if(!recipientResult(record,r))throw Object.assign(Error(),{code:'EENVELOPE'});record.state='sent';record.sentAt=new Date().toISOString();record.messageId=r.messageId||record.messageId;record.statusText='Vom Mailserver angenommen';}
    catch(e){record.state=['EAUTH','EENVELOPE'].includes(e.code)||(e.responseCode>=400&&e.responseCode<=599)?'failed':'unknown';record.error=record.state==='unknown'?'Versandergebnis unklar. Bitte im Postfach prüfen; es wird nicht automatisch erneut gesendet.':'Der Mailserver hat die Nachricht abgelehnt. Bitte Profil oder Empfänger prüfen.';archiveFailure(record);}finally{t.close?.();}
    if(record.state==='sent'&&record.automaticConfirmation){settings.set('delivery/confirmation-target/'+row.id,{invoiceId:row.id,profileId:profile.id,from:profile.from,to:record.to,to2:record.to2||'',enabledAt:new Date().toISOString(),excludedCharges:paymentLinks.payments().filter(p=>p.invoiceId===row.id).map(p=>p.chargeId),pdfHash:record.pdfHash,pdfFile:record.confirmationPdf});}
    settings.set(outbox+record.id,record);settings.audit('delivery',record.id,record.state,record);
    // Keine Vollsicherung mehr im Klick: Der Versandstatus steht sofort in der Datenbank (übersteht Absturz und Neustart),
    // die Sicherung folgt automatisch wenige Sekunden später im Hintergrund (scheduleBackup / needsBackup).
    return record;
  }
  // Automatic deposit delivery after a website contract. Uses the same issue,
  // preview and send path as the manual dialog. The caller journals the token
  // before calling send(), so a crash never leads to a second e-mail.
  async function autoSend(id,{profileId,to,mode='pdf-email'}){
    const r=store.sqlite.prepare('SELECT number FROM invoices WHERE id=?').get(id);if(!r)fail('Rechnungsentwurf nicht gefunden.');
    if(!r.number){const req=await prepareRequest(new Request(origin+'/api/invoices/'+encodeURIComponent(id)+'/issue',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'}));const res=await worker.fetch(req,{DB:store.DB,BUCKET:store.BUCKET});const v=await res.json();if(!res.ok)fail(v.error||'Rechnung konnte nicht ausgestellt werden.',res.status);}
    const draft=await preview(id,{profileId,to,mode});
    // Stripe deposits sent automatically are also booked automatically once Stripe settles them.
    if(mode==='stripe-email')settings.set('delivery/auto-book/'+id,{invoiceId:id,at:new Date().toISOString()});
    return {token:draft.token,linkUrl:draft.linkUrl||null,send:()=>send({token:draft.token,confirm:true},id)};
  }
  // Short internal notice to Mark's own mailbox (e.g. a contract withdrawal).
  async function notifyOwner(profileId,{subject,text}){const p=getProfile(profileId);if(!p)fail('Markenprofil für die Benachrichtigung fehlt.');const t=await transport(p);try{const r=await t.sendMail({from:{name:'Klarbuch',address:p.from},to:p.from,subject:header(subject),text,envelope:{from:p.from,to:[p.from]}});return {accepted:(r.accepted||[]).length>0};}finally{t.close?.();}}
  async function confirmPayments(payments){
    for(const payment of payments||[]){
      if((environment.testing?payment.testing===false:payment.testing!==false)||!['ready','pending_balance','imported'].includes(payment.state)||!payment.chargeId||!payment.account)continue;
      const target=settings.get('delivery/confirmation-target/'+payment.invoiceId);
      if(target&&store.sqlite.prepare('SELECT kind FROM invoices WHERE id=?').get(payment.invoiceId)?.kind==='final')continue;
      if(!target||(target.excludedCharges||[]).includes(payment.chargeId)||(payment.paidAt&&Date.parse(payment.paidAt)<Date.parse(target.enabledAt)))continue;
      const id=sha(payment.account+':'+payment.chargeId),key=outbox+'confirmation-'+id;
      let record=settings.get(key);
      if(record&&record.state!=='pending')continue;
      if(record?.retryAt&&Date.parse(record.retryAt)>Date.now())continue;
      record ||= {id:'confirmation-'+id,invoiceId:payment.invoiceId,profileId:target.profileId,to:target.to,to2:target.to2||'',mode:'payment-confirmation',subject:(environment.testing?'[TEST] ':'')+'Zahlung bestätigt',messageId:'<confirmation-'+id+'@klarbuch.local>',state:'pending',at:new Date().toISOString(),chargeId:payment.chargeId,account:payment.account};
      record.bcc=ARCHIVE_BCC;record.bccStatus='pending';settings.set(key,record);let t;
      try{
        const row=await invoice(payment.invoiceId),profile=getProfile(target.profileId);
        if(!profile||profile.from!==target.from)throw Error('Absenderprofil fehlt oder wurde geändert.');
        const file=path.resolve(archiveRoot,target.pdfFile),relative=path.relative(archiveRoot,file);
        if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('PDF-Archivpfad ungültig.');
        const pdf=fs.readFileSync(file);if(sha(pdf)!==target.pdfHash)throw Error('Archivierter PDF-Anhang fehlt oder wurde verändert.');
        const design=JSON.parse(row.data).brandSnapshot?.invoiceDesign,wedding=design==='true-love-v1',media=design===MEDIA_DESIGN;const text=(wedding?'Hallo ihr beiden,\n\neure ':media?'Guten Tag,\n\nIhre ':'Hallo,\n\ndeine ')+(environment.testing?'Testzahlung':'Zahlung')+' über '+new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(payment.amount/100)+' für '+invoiceTitle(row.kind)+' '+row.number+' wurde von Stripe erfolgreich bestätigt. Vielen Dank!\n\n'+(wedding?'Die Rechnung findet ihr noch einmal im Anhang.\n\nLiebe Grüße\nMark\nTrue Love · Hochzeitsfotografie':media?'Die Rechnung finden Sie noch einmal im Anhang.\n\nViele Grüße\n'+(profile?.name||''):'Die Rechnung findest du noch einmal im Anhang.\n\nViele Grüße');
        const content=emailContent({row,profile,to:target.to,subject:'Zahlung bestätigt · '+row.number,text,confirmation:payment,testing:environment.testing});record.subject=content.subject;record.number=row.number;
        const attachments=[{filename:row.number+'.pdf',content:pdf,contentType:'application/pdf'}],logo=JSON.parse(row.data).brandSnapshot?.logo??profile.logo;
        if(logo)attachments.push({filename:'logo',content:Buffer.from(logo.split(',')[1],'base64'),contentType:logo.startsWith('data:image/png')?'image/png':'image/jpeg',cid:'klarbuch-brand'});
        const mime=(await nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows'}).sendMail({from:{name:profile.name,address:profile.from},to:customerRecipients(record),replyTo:profile.replyTo||profile.from,subject:content.subject,html:content.html,text:content.text,messageId:record.messageId,attachments})).message;
        t=await transport(profile);await t.verify();
        const dir=path.join(archiveRoot,JSON.parse(row.data).date.slice(0,4),'Rechnungen','Versand');fs.mkdirSync(dir,{recursive:true,mode:0o700});const fileName=path.join(dir,safeName(row.number)+'_'+record.id+'.eml');
        if(!fs.existsSync(fileName))fs.writeFileSync(fileName,mime,{flag:'wx',mode:0o600});
        const raw=fs.readFileSync(fileName);record.emlPath=path.relative(archiveRoot,fileName);record.emlHash=sha(raw);record.state='queued';settings.set(key,record);await backup('vor automatischer Zahlungsbestätigung');
        record.state='sending';settings.set(key,record);
        try{const result=await t.sendMail({envelope:{from:profile.from,to:mailRecipients(record.to,record.to2)},raw});archiveResult(record,result);if(!recipientResult(record,result))throw Object.assign(Error(),{code:'EENVELOPE'});record.state='sent';record.sentAt=new Date().toISOString();record.statusText='Vom Mailserver angenommen';delete record.error;}
        catch(e){record.state=['EAUTH','EENVELOPE'].includes(e.code)||(e.responseCode>=400&&e.responseCode<=599)?'failed':'unknown';record.error=record.state==='unknown'?'Versandergebnis unklar. Im Postfach prüfen; kein automatischer Neuversand.':'Mailserver hat die Zahlungsbestätigung abgelehnt. Bitte Postfach und Empfänger prüfen.';archiveFailure(record);}
        settings.set(key,record);settings.audit('delivery',record.id,record.state,record);await backup('nach automatischer Zahlungsbestätigung');
      }catch{if(['pending','queued'].includes(record.state)){record.state='pending';record.error='Zahlungsbestätigung ausstehend: SMTP-Profil oder archivierten PDF-Anhang prüfen. Neuer Versuch in fünf Minuten.';record.retryAt=new Date(Date.now()+300000).toISOString();settings.set(key,record);}}
      finally{t?.close?.();}
    }
  }
  async function eInvoice(id){
    const row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
    if(!row?.number||row.kind==='cancellation'||row.status==='cancelled'||JSON.parse(row.data).historical)fail('Eine E-Rechnung gibt es nur für ausgestellte, nicht stornierte Rechnungen.');
    await reconcile();let bytes;try{bytes=facturXFor(row,fs.readFileSync(pdfPath(row)));}catch(e){console.error('E-Rechnung nicht eingebettet',row.number,e.message);fail('Die E-Rechnung konnte nicht erstellt werden. Die normale PDF ist davon nicht betroffen.');}
    return new Response(bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(row.number+'-E-Rechnung.pdf'),'Cache-Control':'no-store'}});
  }
  async function route(request){const u=new URL(request.url),p=u.pathname,m=request.method,match=p.match(/^\/api\/local\/invoices\/([^/]+)\/delivery\/(preview|send|history)$/);const eMatch=m==='GET'&&p.match(/^\/api\/local\/invoices\/([^/]+)\/e-invoice$/);if(eMatch)return eInvoice(decodeURIComponent(eMatch[1]));const isMailbox=/^\/api\/local\/mailboxes(\/|$)/.test(p);if(isMailbox){if(m!=='GET'&&request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);return mailboxRoute(request,p,m);}const finalMatch=p.match(/^\/api\/local\/invoices\/([^/]+)\/final-draft$/);if(!finalMatch&&p!=='/api/local/invoice-preview'&&p!=='/api/local/invoice-profiles'&&!/^\/api\/local\/invoice-profiles\/[^/]+\/verify$/.test(p)&&!match)return null;if(m==='POST'&&request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
    if(finalMatch&&m==='POST'){
      const id=decodeURIComponent(finalMatch[1]),rows=await call('/api/invoices'),advance=rows.find(r=>r.id===id);
      if(!advance?.number||advance.kind!=='advance'||advance.status==='cancelled'||advance.direct_paid!==advance.total)fail('Bitte eine vollständig bezahlte und bestätigte Anzahlung wählen.');
      const existing=rows.find(r=>r.kind==='final'&&!JSON.parse(r.data).draftDeletedAt&&r.status!=='cancelled'&&(JSON.parse(r.data).sourceAdvanceId===id||(r.number&&(JSON.parse(r.data).advanceIds||[]).includes(id))));if(existing)return json({draft:existing});
      const ad=JSON.parse(advance.data),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),due=new Date(today+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+14);
      const profile=ad.profileId&&getProfile(ad.profileId),data={...ad,date:today,dueDate:due.toISOString().slice(0,10),advanceIds:[id],sourceAdvanceId:id,intro:ad.brandSnapshot?.invoiceDesign==='true-love-v1'?'Vielen Dank für euer Vertrauen. Hier findet ihr die Abrechnung eurer Hochzeitsbegleitung. Eure bereits bezahlte Anzahlung wird unten berücksichtigt.':ad.brandSnapshot?.invoiceDesign===MEDIA_DESIGN?MEDIA_FINAL_INTRO:'Vielen Dank für dein Vertrauen. Hier findest du die Abrechnung der vereinbarten Leistungen. Bereits bezahlte Anzahlungen werden unten berücksichtigt.',note:profile?.invoiceClosing||ad.note||''};delete data.advanceBasis;delete data.advances;
      if(!ad.advanceBasis?.items)return json({draft:null,data:{...data,items:[{description:'',quantity:1,unit:'Paket',price:0}]},needsBasis:true});
      data.items=ad.advanceBasis.items;return json({draft:await call('/api/invoices',{kind:'final',data:applyBrand(data)})});
    }
    if(p==='/api/local/invoice-preview'&&m==='POST'){
      const input=await request.json(),data=applyBrand(input.data||{}),kind=input.kind||'standard';if(!['standard','advance','final'].includes(kind))fail('Bitte eine gültige Rechnungsart wählen.');
      let total;try{total=validateInvoice(data);}catch(e){fail(e.message);}data.advances=[];
      if(kind==='final'&&Array.isArray(data.advanceIds)&&data.advanceIds.length){const rows=await call('/api/invoices');for(const id of [...new Set(data.advanceIds)]){const a=rows.find(r=>r.id===id),ad=a&&JSON.parse(a.data);if(!a?.number||a.kind!=='advance'||a.status==='cancelled'||a.direct_paid!==a.total||ad.customer!==data.customer||ad.customerAddress!==data.customerAddress)fail('Bitte die ausgewählten Anzahlungen und Empfängerdaten prüfen.');data.advances.push({number:a.number,total:a.total});}if(data.advances.reduce((sum,a)=>sum+a.total,0)>total)fail('Anzahlungen übersteigen den Rechnungsbetrag.');}
      return json({html:invoiceHtml({number:null,kind,total,data:JSON.stringify(data)}).replace(/<div class="toolbar">[\s\S]*?<\/div>/,'')});
    }
    if(p==='/api/local/invoice-profiles'&&m==='GET')return json({profiles:await profiles(),archiveBcc:ARCHIVE_BCC,sender:settings.get('sender')||{}});
    if(p==='/api/local/invoice-profiles'&&m==='POST'){
      const input=await request.json();
      if(input.reusePasswordFromProfileId!==undefined&&!environment.testing)fail('Nur in der Testumgebung verfügbar: Passwortübernahme.',403);
      if(input.reusePasswordFromProfileId!==undefined&&input.password)fail('Bitte entweder ein Passwort eingeben oder ein bestehendes Postfach als Quelle wählen.');
      if(input.reusePasswordFromProfileId!==undefined&&!input.id){const existing=settings.list(prefix).find(p=>p.from.toLowerCase()===String(input.from).trim().toLowerCase());if(existing)input.id=existing.id;}
      // Ohne Angabe (alte Ansicht) bleibt das gewählte Postfach. Leer heißt: eigener Zugang dieser Marke.
      if(input.mailboxId===undefined&&typeof input.id==='string')input.mailboxId=getProfile(input.id)?.mailboxId;
      const box=input.mailboxId?getMailbox(input.mailboxId):null;if(input.mailboxId&&!box)fail('Dieses Postfach gibt es nicht mehr.',409);
      if(box&&(input.password||input.reusePasswordFromProfileId!==undefined))fail('Diese Marke sendet über das Postfach '+box.from+'. Server und Passwort bitte unter Einstellungen → Postfächer ändern.',409);
      if(box){input.from=box.from;input.smtp=box.smtp;}
      const profile=validateProfile(input);if(box)profile.mailboxId=box.id;let password=input.password;
      if(input.reusePasswordFromProfileId!==undefined){
        if(typeof input.reusePasswordFromProfileId!=='string')fail('Ungültiges Quellprofil.');
        const source=getProfile(input.reusePasswordFromProfileId);
        if(!source||!source.smtp.host||source.smtp.host.toLowerCase()!==profile.smtp.host.toLowerCase()||source.smtp.port!==profile.smtp.port)fail('Das Quellprofil muss denselben SMTP-Server und Port verwenden.');
        password=await profileSecret(source);if(!password)fail('Das Quellprofil hat kein erreichbares SMTP-Passwort.');
      }
      if(password&&!profile.smtp.host)fail('Bitte vor dem Speichern des Passworts den SMTP-Server ergänzen.');
      if(password)await vault.set(profile.id,JSON.stringify({password,context:smtpContext(profile)}));
      settings.set(prefix+profile.id,profile);settings.audit('brand_profile',profile.id,'save',profile);return json({profile,passwordConfigured:!!await profileSecret(profile)});
    }
    if(p.endsWith('/verify')&&m==='POST'){const profile=getProfile(decodeURIComponent(p.split('/')[4]));if(!profile)fail('Profil nicht gefunden.',404);return verifySmtp(profile);}
    if(match){const id=decodeURIComponent(match[1]);if(match[2]==='history'&&m==='GET')return json({history:settings.list(outbox).filter(r=>r.invoiceId===id&&r.state!=='prepared').sort((a,b)=>b.at.localeCompare(a.at))});if(match[2]==='preview'&&m==='POST')return json(await preview(id,await request.json()));if(match[2]==='send'&&m==='POST'){const input=await request.json(),record=settings.get(outbox+input.token);if(record?.invoiceId!==id)fail('Die Vorschau gehört zu einer anderen Rechnung.',409);if(record.state==='prepared'&&input.resend!==true){const dup=recentDelivery(id,record.documentKind,record.id);if(dup)return json({error:dup.state==='sent'?'Diese Rechnung wurde am '+new Date(dup.sentAt||dup.at).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})+' schon an '+duplicateInfo(dup).to+' gesendet. Es wurde nichts erneut verschickt.':'Für diese Rechnung läuft schon ein Versand oder sein Ergebnis ist unklar. Es wurde nichts erneut verschickt. Bitte den Versandverlauf prüfen.',duplicate:duplicateInfo(dup)},409);}return json(await send(input));}}fail('Unbekannte Versandfunktion.',404);
  }
  function recover(){for(const r of settings.list(outbox))if(['queued','sending'].includes(r.state)){r.state='unknown';r.error='App wurde während des Versands beendet. Bitte im Postfach prüfen. Kein automatischer erneuter Versand.';archiveFailure(r);settings.set(r.key,r);}}
  return {route,prepareRequest,recover,profiles,confirmPayments,previewContract,send,autoSend,notifyOwner};
}
