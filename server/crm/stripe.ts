// @ts-nocheck
import { renderPdf } from '../store/pdf.ts';
import { secretVault, settingsStore } from '../store/secrets.ts';
// Stripe is a read-only data source here. This module cannot make Stripe payments.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { json, fail, validDate, today } from '../app/common.ts';
import { sha, atomicJson } from '../store/storage.ts';
const API_VERSION='2026-09-30.endive';
const dateOf=seconds=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(seconds*1000));
const clean=value=>String(value||'').replace(/[\u0000-\u001f]/g,' ').trim();
export function validateTestKey(key) {
  if(typeof key==='string'&&key.startsWith('rkcs_test_'))fail('Bitte die vorläufige Stripe-Sandbox zuerst deinem Konto zuordnen und danach einen eingeschränkten Sandbox-Schlüssel verwenden.');
  if(typeof key!=='string'||! /^(rk|sk)_test_[A-Za-z0-9]{16,}$/.test(key))fail('Nur ein Stripe-Sandbox-Schlüssel ist erlaubt. Live-Schlüssel werden nicht verwendet.');
  return key;
}
export function validateStripeKey(key,testing=true){if(testing)return validateTestKey(key);if(typeof key!=='string'||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key))fail('Für die Buchhaltung ist ausschließlich ein eingeschränkter Stripe-Live-Schlüssel (rk_live_) erlaubt.');return key;}
export function keychainCredentials(dataRoot,testing=true) {
  const mode=testing?'sandbox':'live',file=path.join(dataRoot,'stripe-'+mode+'.json'),vault=secretVault(dataRoot,'stripe-'+mode);
  return {
    async get(){if(!fs.existsSync(file))return null;const meta=JSON.parse(fs.readFileSync(file));try{const key=await vault.get(mode);return {...meta,key:validateStripeKey(key?.trim(),testing)};}catch{fail('Der gespeicherte Stripe-Schlüssel ist nicht erreichbar. Bitte erneut verbinden.',503);}},
    async set(value){validateStripeKey(value.key,testing);await vault.set(mode,value.key);const {key,...meta}=value;atomicJson(file,meta);}
  };
}
export class StripeClient {
  constructor(key,fetchImpl=fetch,testing=true){this.key=validateStripeKey(key,testing);this.fetchImpl=fetchImpl;this.testing=testing;}
  async get(endpoint,params={}) {
    if(!['/v1/account','/v1/balance','/v1/balance_transactions'].includes(endpoint))fail('Dieser Stripe-Aufruf ist nicht freigegeben.');
    const url=new URL(endpoint,'https://api.stripe.com');for(const [k,v]of Object.entries(params))url.searchParams.set(k,String(v));
    let r;try{r=await this.fetchImpl(url,{method:'GET',headers:{Authorization:'Bearer '+this.key,'Stripe-Version':API_VERSION},redirect:'error',signal:AbortSignal.timeout(20000)});}catch{fail('Stripe ist nicht erreichbar. Bitte die Verbindung prüfen.',502);}
    if(!r.ok)fail(r.status===401?'Der Stripe-Schlüssel ist ungültig oder abgelaufen.':r.status===403?'Dem Stripe-Schlüssel fehlen Leserechte für Konto, Guthaben oder Guthabentransaktionen.':r.status===429?'Stripe begrenzt gerade die Anfragen. Bitte später erneut versuchen.':'Stripe konnte die Transaktionsdaten nicht liefern.',r.status===429?429:502);
    const value=await r.json();if(value.livemode!==undefined&&value.livemode!==!this.testing)fail(this.testing?'Live-Daten wurden abgelehnt.':'Sandbox-Daten wurden abgelehnt.',403);return value;
  }
  async verify(){const balance=await this.get('/v1/balance');if(balance.livemode!==!this.testing)fail(this.testing?'Live-Daten: Stripe hat den Sandbox-Modus nicht bestätigt.':'Stripe hat den Live-Modus nicht bestätigt.',403);const account=await this.get('/v1/account');if(!/^acct_[A-Za-z0-9]+$/.test(account.id||''))fail('Das Stripe-Konto konnte nicht geprüft werden.');return account.id;}
  async list(from,to) {
    const result=[];let cursor;
    for(let page=0;page<20;page++) {
      const values=await this.get('/v1/balance_transactions',{'limit':100,'expand[]':'data.source','created[gte]':Math.floor(Date.parse(from+'T00:00:00Z')/1000)-86400,'created[lt]':Math.floor(Date.parse(to+'T00:00:00Z')/1000)+172800,...(cursor?{starting_after:cursor}:{})});
      if(values.object!=='list'||!Array.isArray(values.data)||typeof values.has_more!=='boolean')fail('Stripe hat ein unerwartetes Datenformat geliefert.');
      result.push(...values.data);if(!values.has_more)return result;
      const next=values.data.at(-1)?.id;if(!next||next===cursor)fail('Die Stripe-Seiten konnten nicht vollständig gelesen werden.');cursor=next;
    }
    fail('Mehr als 2.000 Stripe-Transaktionen. Bitte einen kleineren Zeitraum wählen.');
  }
}
export function normalizeTransaction(tx,testing=true) {
  if(tx?.object!=='balance_transaction'||!/^txn_[A-Za-z0-9]+$/.test(tx.id||''))fail('Ungültige Stripe-Transaktion.');
  if(!Number.isSafeInteger(tx.created)||tx.created<0)fail('Ungültiges Stripe-Datum.');
  if(typeof tx.currency!=='string'||! /^[a-z]{3}$/.test(tx.currency))fail('Ungültige Stripe-Währung.');
  const source=tx.source&&typeof tx.source==='object'?tx.source:null;
  if((tx.livemode!==undefined&&tx.livemode!==!testing)||(source?.livemode!==undefined&&source.livemode!==!testing))fail(testing?'Live-Transaktionen wurden abgelehnt.':'Sandbox-Transaktionen wurden abgelehnt.',403);
  const amount=tx.amount,fee=tx.fee,net=tx.net,date=dateOf(tx.created);
  if(![amount,fee,net].every(Number.isSafeInteger)||amount-fee!==net||Math.abs(amount)>999999900||Math.abs(fee)>999999900)fail('Ungültige Stripe-Beträge.');
  let kind='unsupported',error='Dieser Vorgang wird noch nicht automatisch gebucht.';
  if(['charge','payment'].includes(tx.type)&&amount>0&&source?.object==='charge'&&source.livemode===!testing&&source.paid===true&&source.status==='succeeded') {kind='receipt';error=null;}
  if(['refund','payment_refund'].includes(tx.type)&&amount<0&&source?.object==='refund'&&source.livemode===!testing&&source.status==='succeeded') {kind='refund';error=null;}
  if(tx.type==='stripe_fee'&&amount!==0){kind='fee';error=null;}
  if(['payout','payout_cancel','payout_failure'].includes(tx.type)){kind='payout';error='Auszahlung / Umbuchung: wird nicht nochmals als Einnahme oder Ausgabe gebucht.';}
  if(tx.currency!=='eur')error='Nur EUR wird unterstützt. Keine automatische Währungsumrechnung.';
  if(!validDate(date)||date>today())error='Zahlungsdatum liegt außerhalb des unterstützten Zeitraums.';
  const metadata=source?.metadata||{};
  return {id:tx.id,sourceId:source?.id||typeof tx.source==='string'&&tx.source||null,refundOf:source?.object==='refund'?(typeof source.charge==='string'?source.charge:source.charge?.id):null,date,kind,currency:tx.currency,amount,fee,net,description:clean(tx.description||source?.description||(!testing?({receipt:'Stripe-Zahlung',refund:'Stripe-Rückzahlung',fee:'Stripe-Gebühr',payout:'Stripe-Auszahlung'}[kind]):null)||({receipt:'Stripe-Testzahlung',refund:'Stripe-Testrückzahlung',fee:'Stripe-Testgebühr',payout:'Stripe-Testauszahlung'}[kind])||tx.type).slice(0,150),invoiceHint:clean(metadata.klarbuch_invoice_id||metadata.invoice_id||metadata.invoice_number).slice(0,100),error,importable:!error,fingerprint:sha(JSON.stringify({id:tx.id,sourceId:source?.id||tx.source,date,kind,currency:tx.currency,amount,fee,net}))};
}
export function createStripeSandbox({environment,store,worker,credentials=keychainCredentials(store.dataRoot,environment.testing),fetchImpl=fetch,beforeImport=async()=>{},afterImport=async()=>{}}) {
  let preview=null;
  const revision=()=>{const data=store.read();data.settings=data.settings.filter(s=>!s.key.startsWith('delivery/payment/')&&!s.key.startsWith('delivery/stripe/event/')&&s.key!=='delivery/stripe/sync'&&s.key!=='online/status');return sha(JSON.stringify(data));};
  const modePrefix=environment.testing?'stripe-sandbox/':'stripe-live/';
  const normalize=tx=>normalizeTransaction(tx,environment.testing);
  const prefix=account=>modePrefix+'import/'+account+'/';
  const journals=account=>new Map(store.read().settings.filter(s=>s.key.startsWith(prefix(account))).map(s=>[s.key.slice(prefix(account).length),JSON.parse(s.value)]));
  async function connection(){const c=await credentials.get();if(!c)fail('Bitte zuerst das Stripe-Konto verbinden.');const client=new StripeClient(c.key,fetchImpl,environment.testing),account=await client.verify();if(account!==c.account)fail('Der Schlüssel gehört zu einem anderen Stripe-Konto. Bitte neu verbinden.',409);return {c,client,account};}
  async function invoiceRows(){const r=await worker.fetch(new Request('http://127.0.0.1/api/invoices'),{DB:store.DB,BUCKET:store.BUCKET});if(!r.ok)fail('Rechnungen konnten nicht gelesen werden.');return (await r.json()).filter(x=>x.number&&x.kind!=='cancellation').map(x=>({id:x.id,number:x.number,customer:JSON.parse(x.data).customer,remaining:x.remaining,directPaid:x.direct_paid,status:x.status}));}
  async function prepare({from,to}) {
    if(!validDate(from)||!validDate(to)||from>to||to>today()||(Date.parse(to)-Date.parse(from))>366*86400000)fail('Bitte einen Zeitraum bis heute mit höchstens 366 Tagen wählen.');
    const {account,client,c}=await connection(),all=await client.list(from,to),known=journals(account),invoices=await invoiceRows();
    const rows=all.map(normalize).filter(x=>x.date>=from&&x.date<=to).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    if(new Set(rows.map(r=>r.id)).size!==rows.length)fail('Stripe hat doppelte Transaktionskennungen geliefert.');
    for(const row of rows) {
      const online=store.read().settings.filter(s=>s.key.startsWith('online/object/payment/')).map(s=>JSON.parse(s.value)).find(p=>p.account===account&&((p.transactionId&&p.transactionId===row.id)||(p.refundId?p.refundId===row.sourceId:p.chargeId===row.sourceId)));
      const old=known.get(row.id);row.alreadyImported=!!old||!!online;if(online){row.importable=false;row.error='Bereits über die zentrale Online-Abrechnung übernommen.';}
      if(old){row.importable=false;row.error=old.fingerprint===row.fingerprint?'Bereits übernommen.':'Bereits übernommen, aber Stripe-Daten wurden verändert. Bitte manuell prüfen.';}
      const original=row.refundOf?[...known.values()].find(x=>x.sourceId===row.refundOf&&x.kind==='receipt'):null;
      const matches=invoices.filter(i=>[i.id,i.number].includes(row.invoiceHint)||i.id===original?.invoiceId);row.invoiceId=matches.length===1?matches[0].id:null;
    }
    const token=randomUUID();preview={token,account,rows,revision:revision(),created:Date.now(),from,to};
    return {token,account,name:c.name||(environment.testing?'Stripe-Sandbox':'Stripe-Live'),from,to,rows,invoices};
  }
  async function confirm({token,items}) {
    if(!preview||token!==preview.token||Date.now()-preview.created>30*60000)fail('Bitte die Stripe-Daten erneut in der Vorschau laden.',409);
    if(revision()!==preview.revision)fail('Seit der Vorschau wurden Daten geändert. Bitte erneut laden.',409);
    if(!Array.isArray(items)||!items.length||items.length>50||new Set(items.map(i=>i.id)).size!==items.length)fail('Bitte 1 bis 50 unterschiedliche Transaktionen auswählen.');
    const {account}=await connection();if(account!==preview.account)fail('Die Stripe-Verbindung wurde verändert.',409);
    const selection=items.map(item=>{const row=preview.rows.find(r=>r.id===item.id);if(!row?.importable||row.alreadyImported)fail('Diese Transaktion kann nicht übernommen werden.',409);if(item.invoiceId!==null&&item.invoiceId!==undefined&&typeof item.invoiceId!=='string')fail('Ungültige Rechnungszuordnung.');if(item.invoiceId&& !['receipt','refund'].includes(row.kind))fail('Für Gebühren keine Rechnung auswählen.');return {...row,invoiceId:item.invoiceId||null};}).sort((a,b)=>({receipt:0,refund:1,fee:2}[a.kind])-({receipt:0,refund:1,fee:2}[b.kind])||a.date.localeCompare(b.date));
    await beforeImport();
    if(revision()!==preview.revision)fail('Seit der Vorschau wurden Daten geändert. Bitte erneut laden.',409);
    const sqlite=store.sqlite,env={DB:{...store.DB,async batch(stmts){sqlite.exec('SAVEPOINT stripe_worker');try{const r=stmts.map(s=>s.execute());sqlite.exec('RELEASE stripe_worker');return r;}catch(e){sqlite.exec('ROLLBACK TO stripe_worker; RELEASE stripe_worker');throw e;}}},BUCKET:store.BUCKET};
    async function workerCall(endpoint,body,isForm=false) {const r=await worker.fetch(new Request('http://127.0.0.1'+endpoint,{method:'POST',headers:{Origin:'http://127.0.0.1',...(isForm?{}:{'Content-Type':'application/json'})},body:isForm?body:JSON.stringify(body)}),env);const value=await r.json();if(!r.ok)fail(value.error||'Die Stripe-Buchung ist fehlgeschlagen.');return value;}
    async function entry(row,amount,type,category,turnover,description) {const form=new FormData();for(const [k,v]of Object.entries({date:row.date,amount:(amount/100).toFixed(2),type,category,turnover,classification:'operating',description:description.slice(0,150),note:(environment.testing?'Stripe-Sandbox ':'Stripe ')+account+' · '+row.id+' · '+(row.sourceId||'')}))form.set(k,String(v));return (await workerCall('/api/entries',form,true)).id;}
    let entryCount=0,paymentCount=0;
    sqlite.exec('BEGIN');
    try {
      for(const row of selection) {
        const key=prefix(account)+row.id;if(sqlite.prepare('SELECT key FROM settings WHERE key=?').get(key))fail('Diese Stripe-Transaktion wurde inzwischen übernommen.',409);
        const entryIds=[];let paymentId=null;
        if(['receipt','refund'].includes(row.kind)) {
          if(row.invoiceId) {paymentId='stripe-'+sha(account+':'+row.id).slice(0,50);await workerCall('/api/invoices/'+encodeURIComponent(row.invoiceId)+(row.kind==='refund'?'/refund':'/pay'),{date:row.date,amount:Math.abs(row.amount),idempotencyKey:paymentId});entryIds.push('payment:'+paymentId);paymentCount++;}
          else entryIds.push(await entry(row,Math.abs(row.amount),row.kind==='receipt'?'income':'expense',row.kind==='receipt'?'Dienstleistungen':'Rückzahlungen',1,row.description));
        }else if(row.kind==='fee')entryIds.push(await entry(row,Math.abs(row.amount),row.amount<0?'expense':'income','Zahlungsgebühren',0,row.description));
        if(row.fee!==0)entryIds.push(await entry(row,Math.abs(row.fee),row.fee>0?'expense':'income','Zahlungsgebühren',0,row.fee>0?'Stripe-Gebühr · '+row.description:'Stripe-Gebührengutschrift · '+row.description));
        entryCount+=entryIds.length;
        const value={transaction:row,account,fingerprint:row.fingerprint,sourceId:row.sourceId,kind:row.kind,invoiceId:row.invoiceId,paymentId,entryIds,at:new Date().toISOString()};
        sqlite.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(key,JSON.stringify(value));
      }
      sqlite.exec('COMMIT');preview=null;
    }catch(e){sqlite.exec('ROLLBACK');throw e;}
    let backupWarning=null;try{await retryEvidence();await afterImport();}catch{backupWarning='Buchungen wurden gespeichert. Die anschließende Sicherung ist fehlgeschlagen; bitte unter Ablage & Sicherung erneut sichern.';}
    return {ok:true,transactions:selection.length,entries:entryCount,payments:paymentCount,backupWarning};
  }
  async function retryEvidence(){
    const settings=settingsStore(store),journals=settings.list(modePrefix+'import/');let remote;
    for(const journal of journals){
      const fees=(journal.entryIds||[]).filter(id=>!id.startsWith('payment:')).map(id=>store.sqlite.prepare('SELECT * FROM entries WHERE id=?').get(id)).filter(e=>e&&e.category==='Zahlungsgebühren'&&!e.file_key);
      if(!fees.length)continue;
      const evidenceKey=modePrefix+'evidence/'+sha(journal.key),old=settings.get(evidenceKey);
      if(old?.retryAt&&Date.parse(old.retryAt)>Date.now())continue;
      try{
        const account=journal.key.split('/')[2],id=journal.key.split('/')[3];let tx=journal.transaction;
        if(!tx){remote ||= await connection();if(remote.account!==account)throw Error();const rows=await remote.client.list(fees[0].date,fees[0].date);tx=rows.map(normalize).find(r=>r.id===id);}
        if(!tx?.importable||tx.fingerprint!==journal.fingerprint||tx.id!==id||tx.currency!=='eur'||![tx.amount,tx.fee,tx.net].every(Number.isSafeInteger)||tx.amount-tx.fee!==tx.net||sha(JSON.stringify({id:tx.id,sourceId:tx.sourceId,date:tx.date,kind:tx.kind,currency:tx.currency,amount:tx.amount,fee:tx.fee,net:tx.net}))!==journal.fingerprint)throw Error();
        for(const entry of fees){
          const expected=(tx.kind==='fee'?Math.abs(tx.amount):Math.abs(tx.fee));if(entry.amount!==expected||entry.date!==tx.date||entry.type!==(tx.kind==='fee'?(tx.amount<0?'expense':'income'):(tx.fee>0?'expense':'income')))throw Error();
          const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),eur=n=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(n/100);
          const html=`<!doctype html><html lang="de"><head><meta charset="utf-8"><style>@page{size:A4;margin:22mm}body{font:12px Arial;color:#18181b;line-height:1.6}h1{font-size:25px}td{padding:8px;border-bottom:1px solid #ddd}table{width:100%;border-collapse:collapse}.test{border-left:4px solid #dc2626;padding:12px;background:#fef2f2}</style></head><body><p>KLARBUCH${environment.testing?' · TESTUMGEBUNG':''}</p><h1>Stripe-Gebührennachweis</h1><p class="test">${environment.testing?'Automatisch aus bestätigten Stripe-Sandbox-Daten erstellt. Kein Originalbeleg und keine Steuerrechnung von Stripe. Ausschließlich für die Testbuchhaltung.':'Automatisch aus bestätigten Stripe-Live-Transaktionsdaten erstellt. Ergänzender Transaktionsnachweis; kein Originalbeleg und keine Steuerrechnung von Stripe. Die Gebührenrechnung von Stripe bitte zusätzlich aufbewahren.'}</p><table>${[['Datum',tx.date],[environment.testing?'Sandbox-Konto':'Stripe-Konto',account],['Stripe-Transaktion',id],['Zahlung / Quelle',tx.sourceId],['Bruttobetrag',eur(tx.amount)],['Gebühr',eur(tx.fee)],['Nettobetrag',eur(tx.net)],['Zugeordnete Buchung',entry.description],['Buchungsbetrag',eur(entry.amount)],['Buchungs-ID',entry.id],['Daten-Prüfsumme',tx.fingerprint]].map(([k,v])=>`<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table><p>Erstellt am ${esc(new Date().toISOString())}. Die vorhandene Gebührenbuchung wurde um diesen Nachweis ergänzt; es wurde keine neue Ausgabe gebucht.</p></body></html>`;
          const key='receipts/'+sha(journal.key+':'+entry.id),name=(environment.testing?'Stripe-Testgebuehr_':'Stripe-Gebuehrennachweis_')+id+'.pdf';let bytes;
          const existing=await store.BUCKET.get(key);if(existing)bytes=Buffer.from(await new Response(existing.body).arrayBuffer());else{const work=path.join(store.dataRoot,'fee-pdf');fs.mkdirSync(work,{recursive:true,mode:0o700});bytes=await renderPdf(html,work);await store.BUCKET.put(key,bytes,{httpMetadata:{contentType:'application/pdf'}});}
          const db=store.sqlite;db.exec('BEGIN');try{const result=db.prepare('UPDATE entries SET file_key=?,file_name=?,version=version+1 WHERE id=? AND version=? AND file_key IS NULL').run(key,name,entry.id,entry.version);if(result.changes!==1)throw Error();const after=db.prepare('SELECT * FROM entries WHERE id=?').get(entry.id);db.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),'entry',entry.id,'attach_stripe_evidence',JSON.stringify(entry),JSON.stringify(after),environment.testing?'Gebührennachweis aus bestätigter Sandbox-Transaktion':'Ergänzender Gebührennachweis aus bestätigter Live-Transaktion',new Date().toISOString());db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
          settings.set(evidenceKey,{state:'attached',entryId:entry.id,fileKey:key,sha256:sha(bytes),transaction:tx,at:new Date().toISOString()});
        }
      }catch{settings.set(evidenceKey,{state:'pending',error:'Stripe-Gebührennachweis ausstehend. Sandbox-Verbindung, Transaktionsdaten und PDF-Erstellung prüfen.',retryAt:new Date(Date.now()+300000).toISOString()});}
    }
  }
  async function route(request) {
    const u=new URL(request.url),p=u.pathname;
    if(!p.startsWith('/api/local/stripe/'))return null;
    if(request.method==='POST'&&request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
    if(p==='/api/local/stripe/status'&&request.method==='GET') {const c=await credentials.get(),pendingFile=path.join(store.dataRoot,'stripe-sandbox-pending.json');let pending=null;if(!c&&fs.existsSync(pendingFile)){const v=JSON.parse(fs.readFileSync(pendingFile));if(typeof v.claimUrl==='string'&&/^https:\/\/dashboard\.stripe\.com\/onboard_sandbox\/[A-Za-z0-9_/-]+$/.test(v.claimUrl))pending={account:v.account,expires:v.expires,claimUrl:v.claimUrl};}return json({configured:!!c,account:c?.account||null,name:c?.name||null,expires:c?.expires||null,pending:environment.testing?pending:null,testing:environment.testing});}
    if(request.method!=='POST')fail('Unbekannte Stripe-Funktion.',404);
    if(p==='/api/local/stripe/connect') {const {key}=await request.json();const client=new StripeClient(key,fetchImpl,environment.testing),account=await client.verify();await credentials.set({key,account,name:environment.testing?'Stripe-Sandbox':'Stripe-Live',connected:new Date().toISOString()});preview=null;return json({ok:true,account});}
    if(p==='/api/local/stripe/preview')return json(await prepare(await request.json()));
    if(p==='/api/local/stripe/confirm')return json(await confirm(await request.json()));
    fail('Unbekannte Stripe-Funktion.',404);
  }
  // Automatic booking of verified payments of automatically sent deposit invoices.
  // Same preview/confirm path as the manual import; only receipts whose invoice
  // matches the expected invoice are taken, everything else stays manual.
  async function autoImport(expected){
    if(!expected.length)return {transactions:0};
    const end=today(),from=expected.map(e=>validDate(e.date)&&e.date<=end?e.date:end).sort()[0];
    const p=await prepare({from,to:end}),items=[];
    for(const e of expected){const row=p.rows.find(r=>r.id===e.transactionId);if(row&&row.importable&&!row.alreadyImported&&row.kind==='receipt'&&row.invoiceId===e.invoiceId&&!items.some(i=>i.id===row.id))items.push({id:row.id,invoiceId:e.invoiceId});}
    if(!items.length)return {transactions:0};
    return confirm({token:p.token,items});
  }
  return {route,retryEvidence,autoImport};
}
