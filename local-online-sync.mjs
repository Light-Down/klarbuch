import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sha,safeName,atomicJson} from './local-storage.mjs';
import {secretVault,settingsStore} from './local-secrets.mjs';
import {json,fail} from './common.mjs';
import {isLiveCopy} from './local-live-copy.mjs';
import {decorateInvoice} from './invoices-v2.mjs';
import {validateInvoice} from './invoice-server.mjs';

// Test-only rollout. No configuration or remote access is used by the main environment.
export function createOnlineSync({store,environment,origin,reconcile,backup,fetchImpl=fetch,configOverride=null,tokenOverride=null,archiveRoot=null,driveRoot=null}){
 const settings=settingsStore(store),vault=secretVault(store.dataRoot,'online-sync'),file=path.join(store.dataRoot,'online-sync.json');let running=false,lastError=null;
 const enabled=()=>environment.testing&&(!!configOverride||fs.existsSync(file))&&!isLiveCopy(store,environment);
 const config=()=>configOverride||(fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null);
 function validateConfig(c){const u=new URL(c.url);if(!((u.protocol==='https:'&&u.hostname==='matchmaker-frankfurt.de')||(u.protocol==='http:'&&u.hostname==='127.0.0.1'))||u.username||u.password||u.pathname!=='/'||u.search||u.hash)fail('Bitte eine unterstützte Serveradresse verwenden.');if(c.environment!=='test')fail('Nur die Online-Testumgebung ist freigegeben.');return {...c,url:u.origin};}
 async function remote(endpoint,body){const c=validateConfig(config());const token=tokenOverride||await vault.get('test');if(!token)fail('Online-Zugang fehlt im Mac-Schlüsselbund.',503);let r;try{r=await fetchImpl(c.url+'/vertrag/billing-api/'+endpoint,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000),redirect:'error'});}catch{fail('Online-Abgleich derzeit nicht möglich. Deine lokalen Daten bleiben erhalten.',503);}let data;try{data=await r.json();}catch{fail('Ungültige Antwort des Online-Dienstes.',503);}if(!r.ok)fail(data.error||'Online-Auftrag fehlgeschlagen.',r.status);return data;}
 function writeOriginal(target,bytes){if(fs.existsSync(target)){if(sha(fs.readFileSync(target))!==sha(bytes))fail('Ein gespeichertes Original widerspricht dem Online-Dokument.',409);return;}fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});const temp=target+'.'+randomUUID()+'.tmp';fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});try{fs.linkSync(temp,target);}finally{fs.rmSync(temp,{force:true});}}
 async function download(meta){if(!meta||!/^[A-Za-z0-9-]{5,150}$/.test(meta.id)||!/^[a-f0-9]{64}$/.test(meta.sha256))fail('Ungültige Dokumentenangaben.');const d=await remote('document?id='+encodeURIComponent(meta.id));const bytes=Buffer.from(d.base64||'','base64');if(bytes.length>12000000||bytes.length<5||bytes.subarray(0,5).toString()!=='%PDF-'||sha(bytes)!==meta.sha256||d.sha256!==meta.sha256)fail('Die Original-PDF konnte nicht geprüft werden.',409);return bytes;}
 function insert(table,row){const keys=Object.keys(row);store.sqlite.prepare('INSERT INTO '+table+' ('+keys.map(x=>'"'+x+'"').join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>row[k]));}
 function saveInvoice(v){const r=v.row;if(!r||r.id!==v.id||!/^RE-\d{4}-\d+$|^ST-\d{4}-\d+$/.test(r.number)||!['standard','advance','final','cancellation'].includes(r.kind))fail('Ungültige Online-Rechnung.');const old=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(r.id);if(old){if(old.number&&(old.number!==r.number||old.data!==r.data||old.total!==r.total||old.kind!==r.kind))fail('Ausgestellte Rechnung widerspricht dem lokalen Original.',409);if(old.number)store.sqlite.prepare('UPDATE invoices SET status=?,paid_date=?,version=? WHERE id=?').run(r.status,r.paid_date,r.version,r.id);else store.sqlite.prepare('UPDATE invoices SET number=?,data=?,total=?,status=?,paid_date=?,kind=?,parent_id=?,version=? WHERE id=?').run(r.number,r.data,r.total,r.status,r.paid_date,r.kind,r.parent_id,r.version,r.id);}else insert('invoices',r);
  const seq=Number(r.number.split('-').at(-1));const oldSeq=store.sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get();if(oldSeq)store.sqlite.prepare("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='invoice_sequence'").run(seq);else store.sqlite.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)').run('invoice_sequence',seq);
  settings.set('online/invoice/'+r.id,{id:r.id,document:v.document,contractId:v.contractId,customerId:v.customerId});
 }
 function savePayment(p){
  const old=store.sqlite.prepare('SELECT * FROM payments WHERE id=?').get(p.id);const inv=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(p.invoiceId);if(!inv)fail('Zahlung ohne zugehörige Rechnung.',409);if(!Number.isSafeInteger(p.amount)||p.amount<=0||!['receipt','refund'].includes(p.kind))fail('Ungültige Zahlung.');
  // One shared source identity also covers a payment imported through the old Stripe flow.
  const journals=settings.list((environment.testing?'stripe-sandbox/':'stripe-live/')+'import/');const legacy=journals.find(j=>j.account===p.account&&((p.transactionId&&j.transaction?.id===p.transactionId)||(p.refundId?j.sourceId===p.refundId:j.sourceId===p.chargeId)));
  if(legacy&&!old){settings.set('online/conflict/'+p.id,{id:p.id,invoiceId:p.invoiceId,reason:'Diese Stripe-Zahlung wurde bereits über den bisherigen Import erfasst. Bitte Zuordnung prüfen.'});return;}
  if(old){if(old.invoice_id!==p.invoiceId||old.amount!==p.amount||old.kind!==p.kind||old.date!==p.date)fail('Zahlungskennung bereits anders verwendet.',409);}else{
   const at=p.confirmedAt||new Date().toISOString(),entryId='payment:'+p.id;
   insert('payments',{id:p.id,invoice_id:p.invoiceId,date:p.date,amount:p.amount,kind:p.kind,entry_id:entryId,created:at});
   insert('entries',{id:entryId,date:p.date,description:(p.kind==='refund'?'Rückzahlung ':'Zahlung ')+inv.number+' · '+JSON.parse(inv.data).customer,type:p.kind==='refund'?'expense':'income',amount:p.amount,category:p.kind==='refund'?'Rückzahlungen':'Dienstleistungen',note:'Online bestätigt · '+(p.chargeId||p.reference||p.id),file_key:'invoice:'+p.invoiceId,file_name:inv.number+'.pdf',created:at,classification:'operating',turnover:1,version:1,archived:0});
  }
  if(Number.isSafeInteger(p.fee)&&p.fee!==0){const id='online-fee-'+p.id,exists=store.sqlite.prepare('SELECT * FROM entries WHERE id=?').get(id);if(exists){if(exists.amount!==Math.abs(p.fee))fail('Stripe-Gebühr wurde nachträglich verändert. Bitte prüfen.',409);}else insert('entries',{id,date:p.date,description:(p.fee>0?'Stripe-Gebühr · ':'Stripe-Gebührengutschrift · ')+inv.number,type:p.fee>0?'expense':'income',amount:Math.abs(p.fee),category:'Zahlungsgebühren',note:'Stripe-Abrechnung · '+(p.transactionId||p.chargeId||p.id)+' · Ergänzender Transaktionsnachweis; keine Stripe-Steuerrechnung.',file_key:null,file_name:null,created:new Date().toISOString(),classification:'operating',turnover:0,version:1,archived:0});}
 }
 function cleanupDeletion(v){
  const hashes=new Set(v.hashes||[]);
  for(const file of v.displayFiles||[])if(/^[A-Za-z0-9_-]+\.pdf$/.test(file)){fs.rmSync(path.join(store.state,'issued',file),{force:true});fs.rmSync(path.join(store.state,'issued',file+'.json'),{force:true});}
  for(const id of v.invoiceIds||[])for(const suffix of ['.pdf','.pdf.json'])fs.rmSync(path.join(store.state,'issued',safeName(id)+suffix),{force:true});
  for(const id of v.documentIds||[]){const file=store.filePath('receipts/online-'+sha(id).slice(0,40));fs.rmSync(file,{force:true});fs.rmSync(file+'.json',{force:true});}
  // Only remove exact PDF copies, never an unrelated report or a ZIP backup.
  const walk=dir=>{if(!dir||!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.isSymbolicLink()||e.name==='Backups')continue;const file=path.join(dir,e.name);if(e.isDirectory())walk(file);else if(e.name.toLowerCase().endsWith('.pdf')&&hashes.has(sha(fs.readFileSync(file))))fs.rmSync(file);}};
  for(const root of [archiveRoot,driveRoot])if(root&&fs.existsSync(root))for(const year of fs.readdirSync(root).filter(y=>/^\d{4}$/.test(y)))for(const section of ['Rechnungen','Belege'])walk(path.join(root,year,section));
  for(const row of settings.list('archive/drive-pdf/'))if(hashes.has(row.sha256))store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(row.key);
  store.sqlite.prepare('DELETE FROM settings WHERE key=?').run('online/pending-delete/'+v.id);settings.set('online/deletion-applied/'+v.id,{id:v.id,applied:true});
 }
 function eraseOnline(v){
  if(v.sandbox!==true||!Array.isArray(v.objectIds)||!Array.isArray(v.invoiceIds)||!Array.isArray(v.documentIds))fail('Ungültiger Sandbox-Löschauftrag.',409);
  const ids=new Set([...(v.objectIds||[]),...(v.paymentIds||[]),...(v.invoiceIds||[]),...(v.customerIds||[])]),hashes=[],displayFiles=[];
  for(const id of v.invoiceIds){const file=path.join(store.state,'issued',safeName(id)+'.pdf');if(fs.existsSync(file))hashes.push(sha(fs.readFileSync(file)));}
  for(const id of v.documentIds){const file=store.filePath('receipts/online-'+sha(id).slice(0,40));if(fs.existsSync(file))hashes.push(sha(fs.readFileSync(file)));store.sqlite.prepare('DELETE FROM documents WHERE file_key=?').run('receipts/online-'+sha(id).slice(0,40));}
  for(const id of v.invoiceIds){for(const payment of store.sqlite.prepare('SELECT * FROM payments WHERE invoice_id=?').all(id)){ids.add(payment.id);ids.add(payment.entry_id);store.sqlite.prepare('DELETE FROM entries WHERE id IN (?,?)').run(payment.entry_id,'online-fee-'+payment.id);}store.sqlite.prepare('DELETE FROM payments WHERE invoice_id=?').run(id);store.sqlite.prepare('DELETE FROM invoices WHERE id=?').run(id);}
  for(const id of v.paymentIds||[])store.sqlite.prepare('DELETE FROM entries WHERE id IN (?,?)').run('payment:'+id,'online-fee-'+id);
  for(const row of settings.list(''))if(!row.key.startsWith('online/pending-delete/')&&(ids.has(row.id)||ids.has(row.invoiceId)||[...ids].some(id=>row.key.endsWith('/'+id)))){
   if(row.key.startsWith('delivery/pdf-display/')&&/^[A-Za-z0-9_-]+\.pdf$/.test(row.file||'')){displayFiles.push(row.file);const file=path.join(store.state,'issued',row.file);if(fs.existsSync(file))hashes.push(sha(fs.readFileSync(file)));}
   store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(row.key);
  }
  for(const id of ids)store.sqlite.prepare('DELETE FROM audit_events WHERE entity_id=?').run(id);
  settings.set('online/pending-delete/'+v.id,{...v,hashes,displayFiles});
 }
 async function sync(){if(!enabled()||running)return {skipped:true};running=true;try{for(const v of settings.list('online/object/deletion/'))if(!settings.get('online/deletion-applied/'+v.id)){store.sqlite.exec('BEGIN');try{eraseOnline(v);store.sqlite.exec('COMMIT');}catch(e){store.sqlite.exec('ROLLBACK');throw e;}}for(const v of settings.list('online/pending-delete/'))cleanupDeletion(v);const status=await remote('status'),c=config();if(status.environment!=='test'||status.version!==1||status.ledgerId!==c.ledgerId)fail('Falscher Online-Datenbestand.',409);let cursor=settings.get('online/cursor')||{ledgerId:status.ledgerId,position:0};if(cursor.ledgerId!==status.ledgerId||cursor.position>status.revision)fail('Online-Datenbestand wurde zurückgesetzt. Bitte vor weiterer Ausstellung prüfen.',409);let count=0;
   for(let page=0;page<200;page++){const batch=await remote('changes?after='+cursor.position);if(batch.ledgerId!==status.ledgerId||batch.environment!=='test'||!Array.isArray(batch.changes))fail('Ungültiger Abgleich.');if(!batch.changes.length)break;
    for(const change of batch.changes){if(change.revision!==cursor.position+1)fail('Lücke im Änderungsverlauf. Bitte erneut abgleichen.',409);const v=change.data;let bytes=null;if(['contract','invoice','fee_evidence'].includes(change.kind)&&v.document){bytes=await download(v.document);
      if(change.kind==='invoice'){const target=path.join(store.state,'issued',safeName(v.id)+'.pdf');writeOriginal(target,bytes);const row=v.row,meta={identity:sha(JSON.stringify({number:row.number,kind:row.kind,total:row.total,data:row.data})),sha256:sha(bytes),rendererVersion:3,source:'neon-test',created:row.created};if(fs.existsSync(target+'.json')){const old=JSON.parse(fs.readFileSync(target+'.json'));if(old.sha256!==meta.sha256||old.identity!==meta.identity)fail('Rechnungsoriginal widerspricht Metadaten.',409);}else atomicJson(target+'.json',meta);}
      else{const key='receipts/online-'+sha(v.document.id).slice(0,40),target=store.filePath(key);writeOriginal(target,bytes);if(!fs.existsSync(target+'.json'))atomicJson(target+'.json',{contentType:'application/pdf'});}
     }
     store.sqlite.exec('BEGIN');try{
      if(change.kind==='deletion')eraseOnline(v);
      if(change.kind==='invoice')saveInvoice(v);if(change.kind==='payment')savePayment(v);
      if(['contract','fee_evidence'].includes(change.kind)&&v.document){const id=(change.kind==='contract'?'online-contract-':'online-fee-document-')+sha(v.id).slice(0,40);if(!store.sqlite.prepare('SELECT id FROM documents WHERE id=?').get(id))insert('documents',{id,name:v.document.name,kind:change.kind==='contract'?'contract':'receipt',file_key:'receipts/online-'+sha(v.document.id).slice(0,40),content_type:'application/pdf',created:change.kind==='contract'?new Date(v.acceptedAt*1000).toISOString():new Date().toISOString()});}
      if(change.kind==='fee_evidence'){const key='receipts/online-'+sha(v.document.id).slice(0,40);store.sqlite.prepare('UPDATE entries SET file_key=?,file_name=? WHERE id=?').run(key,v.document.name,'online-fee-'+v.paymentId);}
      settings.set('online/object/'+change.kind+'/'+change.id,v);cursor={ledgerId:status.ledgerId,position:change.revision};settings.set('online/cursor',cursor);settings.audit('online_sync',change.id,'apply_'+change.kind,{revision:change.revision,kind:change.kind});store.sqlite.exec('COMMIT');if(change.kind==='deletion')cleanupDeletion(settings.get('online/pending-delete/'+v.id));count++;
     }catch(e){if(store.sqlite.isTransaction)store.sqlite.exec('ROLLBACK');throw e;}
    }
   }
   // Repair copies omitted by an older importer without reissuing an invoice.
   for(const evidence of [...settings.list('online/object/contract/'),...settings.list('online/object/fee_evidence/')]){
    if(!evidence.document)continue;const contract=evidence.key.startsWith('online/object/contract/'),key='receipts/online-'+sha(evidence.document.id).slice(0,40),file=store.filePath(key),id=(contract?'online-contract-':'online-fee-document-')+sha(evidence.id).slice(0,40);
    if(!fs.existsSync(file)){const bytes=await download(evidence.document);writeOriginal(file,bytes);if(!fs.existsSync(file+'.json'))atomicJson(file+'.json',{contentType:'application/pdf'});count++;}
    if(!store.sqlite.prepare('SELECT id FROM documents WHERE id=?').get(id)){insert('documents',{id,name:evidence.document.name,kind:contract?'contract':'receipt',file_key:key,content_type:'application/pdf',created:contract?new Date(evidence.acceptedAt*1000).toISOString():new Date().toISOString()});count++;}
    if(!contract){const result=store.sqlite.prepare('UPDATE entries SET file_key=?,file_name=? WHERE id=? AND (file_key IS NULL OR file_key<>?)').run(key,evidence.document.name,'online-fee-'+evidence.paymentId,key);if(result.changes)count++;}
   }
   const seq=store.sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get();if(seq)store.sqlite.prepare("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='invoice_sequence'").run(status.sequence);else store.sqlite.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)').run('invoice_sequence',status.sequence);
   {const next={at:new Date().toISOString(),ledgerId:status.ledgerId,sequence:status.sequence,position:cursor.position,pending:status.revision>cursor.position},prev=settings.get('online/status');lastStatus=next;if(count||!prev||['ledgerId','sequence','position','pending'].some(k=>prev[k]!==next[k]))settings.set('online/status',next);}lastError=null;if(count){await reconcile();await backup('nach Online-Abgleich');}return {ok:true,changes:count,position:cursor.position,sequence:status.sequence};
  }catch(e){lastError=e.message;throw e;}finally{running=false;}}
 // Letzter Abgleich nur im Speicher, solange sich am Stand nichts ändert (sonst wäre jede Minute eine Datenänderung).
 let lastStatus=null;
 async function background(){if(enabled())try{await sync();}catch{}}
 async function route(request){const u=new URL(request.url),p=u.pathname,m=request.method;if(!environment.testing)return null;
  if(p==='/online-sync.css'&&m==='GET')return new Response(fs.readFileSync(new URL('./online-sync.css',import.meta.url)),{headers:{'Content-Type':'text/css; charset=utf-8'}});
  if(p==='/online-sync.js'&&m==='GET')return new Response(fs.readFileSync(new URL('./online-sync.js',import.meta.url)),{headers:{'Content-Type':'text/javascript; charset=utf-8'}});
  if(p==='/api/local/online/status'&&m==='GET')return json({enabled:enabled(),environment:'test',lastSync:lastStatus||settings.get('online/status'),error:lastError,objects:settings.list('online/object/').map(v=>v.document?{...v,localDocumentId:(v.key.startsWith('online/object/contract/')?'online-contract-':'online-fee-document-')+sha(v.id).slice(0,40)}:v),conflicts:settings.list('online/conflict/')});
  if(p.startsWith('/api/local/online/')&&m==='POST'){if(request.headers.get('Origin')!==origin)fail('Die Anfrage wurde nicht akzeptiert.',403);const body=await request.json();if(p.endsWith('/connect')){const c=validateConfig(body);if(typeof body.token!=='string'||body.token.length<32)fail('Online-Zugang fehlt.');await vault.set('test',body.token);atomicJson(file,{url:c.url,environment:'test',ledgerId:c.ledgerId});return json(await sync());}if(p.endsWith('/sync'))return json(await sync());if(p.endsWith('/bank')){if(body.confirmed!==true)fail('Bitte den tatsächlichen Bankeingang bestätigen.');const r=await remote('bank',body);await sync();return json(r);}return null;}
  if(!enabled())return null;
  if(p==='/api/entries'&&m==='POST'){const f=await request.clone().formData();if(String(f.get('id')||'').startsWith('online-fee-'))fail('Diese Gebührenbuchung stammt aus dem Online-Abgleich und wird zentral nachvollzogen.',409);}
  if(p.startsWith('/api/entries/')&&!['GET','HEAD'].includes(m)&&decodeURIComponent(p).includes('online-fee-'))fail('Online-Gebühren dürfen nicht lokal verändert werden.',409);
  const match=p.match(/^\/api\/invoices\/([^/]+)\/(issue|cancel|pay|refund)$/);if(!match||m!=='POST')return null;if(request.headers.get('Origin')!==origin)fail('Die Anfrage wurde nicht akzeptiert.',403);const id=decodeURIComponent(match[1]),action=match[2],row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);if(!row)fail('Rechnung nicht gefunden.',404);
  if(action==='issue'){if(row.number){await sync();return json(await decorateInvoice(store.DB,store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id)));}const data=JSON.parse(row.data);validateInvoice(data,true);await backup('vor zentraler Rechnungsausstellung');await remote('issue',{operationId:'desktop-issue-'+id+'-v'+row.version,id,kind:row.kind,data});await sync();return json(await decorateInvoice(store.DB,store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id)));}
  const linked=settings.get('online/invoice/'+id);if(!linked)fail('Diese bestehende Rechnung ist noch nicht zentral übernommen. Bitte den geprüften Bestandsimport verwenden.',409);
  const body=await request.json();if(action==='refund')fail('Erstattungen werden von Stripe bestätigt oder gesondert geprüft; keine lokale Doppelbuchung.',409);
  if(action==='cancel'){const cancelled=await remote('cancel',{operationId:'desktop-cancel-'+id,id,date:body.date,reason:body.reason});await sync();return json({original:await decorateInvoice(store.DB,store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id)),cancellation:cancelled.row});}
  if(action==='pay')fail('Online-Rechnung: Bitte den geprüften Bankeingang über „Online-Abrechnung“ zuordnen.',409);return null;
 }
 return {enabled,sync,background,route};
}
