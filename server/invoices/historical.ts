// @ts-nocheck
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {json,fail,today,validDate} from '../app/common.ts';
import {sha, currentDb} from '../store/storage.ts';
import {settingsStore} from '../store/secrets.ts';
import {validateInvoice,invoiceHtml} from './html.ts';
import {decorateInvoice} from './invoices.ts';
import {renderPdf,PDF_RENDERER_VERSION} from '../store/pdf.ts';

// An explicit historical reconstruction, never a new issuance or automatic delivery.
export function createHistorical({store,environment,tempRoot,reconcile,render=renderPdf}){
 const settings=settingsStore(store);
 async function route(request){
  const u=new URL(request.url);if(u.pathname!=='/api/local/historical-invoices')return null;
  if(request.method!=='POST'||request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
  const db=currentDb(store);
  const input=await request.json(),key=input.idempotencyKey;
  if(typeof key!=='string'||!/^[-a-zA-Z0-9]{10,80}$/.test(key))fail('Bitte das Formular neu öffnen.');
  const fingerprint=sha(JSON.stringify({...input,idempotencyKey:undefined,preview:undefined})),old=settings.get('historical/request/'+key);
  if(old){if(old.fingerprint!==fingerprint)fail('Diese Übernahme wurde bereits mit anderen Angaben gespeichert.',409);await reconcile();return json(await decorateInvoice(store.DB,db.prepare('SELECT * FROM invoices WHERE id=?').get(old.invoiceId)));}
  if((input.preview!==true&&input.confirmed!==true)||input.kleinunternehmer!==true)fail('Bitte bekannte Angaben und die damalige Kleinunternehmerregelung bestätigen.');
  const text=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max;
  if(!text(input.number,100)||/[\x00-\x1f]/.test(input.number))fail('Bitte die ursprüngliche Rechnungsnummer angeben. Bei unbekannter Nummer zuerst die Unterlagen prüfen.');
  const number=input.number.trim();if(db.prepare('SELECT id FROM invoices WHERE lower(number)=lower(?)').get(number))fail('Diese Rechnungsnummer ist bereits vorhanden. Bitte die bestehende Rechnung verwenden.',409);
  if(!text(input.reference,500)||!text(input.evidence,1500))fail('Bitte ursprünglichen Verwendungszweck und Herkunft der Angaben eintragen.');
  if(!input.data||typeof input.data!=='object'||Array.isArray(input.data))fail('Rechnungsdaten fehlen.');
  const data=structuredClone(input.data);delete data.historical;delete data.brandSnapshot;delete data.advanceBasis;delete data.advances;delete data.advanceIds;delete data.sourceAdvanceId;
  let total;try{total=validateInvoice(data,true);}catch(e){fail(e.message);}
  if(!validDate(data.date)||!validDate(data.serviceDate)||data.date>today()||data.serviceDate>today()||!validDate(input.paymentDate)||input.paymentDate>today())fail('Bitte tatsächliche Rechnungs-, Leistungs- und Zahlungsdaten bis heute angeben.');
  const profile=data.profileId&&settings.get('delivery/profile/'+data.profileId);
  if(data.profileId&&!profile)fail('Das Markenprofil ist nicht vorhanden.');
  if(profile)data.brandSnapshot={name:profile.name,color:profile.color,logo:profile.logo||'',invoiceDesign:profile.invoiceDesign||'classic'};
  let existing=null;
  if(input.entryId){existing=db.prepare('SELECT * FROM entries WHERE id=?').get(input.entryId);if(!existing||existing.archived||existing.type!=='income'||existing.classification!=='operating'||existing.turnover!==1||existing.amount!==total||existing.date!==input.paymentDate||db.prepare('SELECT id FROM payments WHERE entry_id=?').get(existing.id)||existing.file_key?.startsWith('invoice:'))fail('Die vorhandene Einnahme muss unzugeordnet sein und mit Datum und Betrag übereinstimmen.',409);}
  else if(input.newIncomeConfirmed!==true)fail('Bitte bestätigen, dass diese Einnahme noch nicht gebucht wurde.');
  else if(db.prepare("SELECT id FROM entries WHERE archived=0 AND type='income' AND amount=? AND date=?").get(total,input.paymentDate))fail('Eine Einnahme mit gleichem Datum und Betrag existiert bereits. Bitte sie prüfen und zuordnen.',409);
  const id=randomUUID(),pid=randomUUID(),at=new Date().toISOString();
  data.historical={reconstructedAt:at,originalMissing:true,reference:input.reference.trim(),evidence:input.evidence.trim(),paymentDate:input.paymentDate,entryId:existing?.id||'payment:'+pid};
  const row={id,number,data:JSON.stringify(data),total,status:'paid',paid_date:input.paymentDate,created:at,kind:'standard',parent_id:null,version:1};
  if(input.preview===true)return json({html:invoiceHtml(row),total});
  // PDF failure must leave no invoice, payment or income behind.
  const bytes=await render(invoiceHtml(row),tempRoot),identity=sha(JSON.stringify({number:row.number,kind:row.kind,total:row.total,data:row.data}));
  const file=path.join(store.state,'issued',id+'.pdf');fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const entryId=existing?.id||'payment:'+pid,payment={id:pid,invoice_id:id,date:input.paymentDate,amount:total,kind:'receipt',entry_id:entryId,created:at};
  const entry={id:entryId,date:input.paymentDate,description:'Nachgetragene Zahlung '+number+' · '+data.customer,type:'income',amount:total,category:'Dienstleistungen',note:'Verwendungszweck: '+input.reference.trim()+'\nNachweis: '+input.evidence.trim(),file_key:'invoice:'+id,file_name:number+'.pdf',created:at,classification:'operating',turnover:1,version:1,archived:0};
  db.exec('BEGIN');try{
   fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});fs.writeFileSync(file+'.json',JSON.stringify({identity,sha256:sha(bytes),rendererVersion:PDF_RENDERER_VERSION,created:at}),{flag:'wx',mode:0o600});
   db.prepare('INSERT INTO invoices (id,number,data,total,status,paid_date,created,kind,parent_id,version) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...Object.values(row));
   if(!existing)db.prepare('INSERT INTO entries (id,date,description,type,amount,category,note,file_key,file_name,created,classification,turnover,version,archived) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(entry));
   db.prepare('INSERT INTO payments (id,invoice_id,date,amount,kind,entry_id,created) VALUES (?,?,?,?,?,?,?)').run(...Object.values(payment));
   settings.audit('invoice',id,'historical_reconstruction',row);settings.audit('payment',pid,'historical_receipt',payment);if(!existing)settings.audit('entry',entryId,'historical_income',entry);
   settings.set('historical/request/'+key,{invoiceId:id,fingerprint,at});db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');fs.rmSync(file,{force:true});fs.rmSync(file+'.json',{force:true});throw e;}
  await reconcile();return json(await decorateInvoice(store.DB,row));
 }
 return {route};
}
