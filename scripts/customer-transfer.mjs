// No writes unless --apply-approved is explicitly passed. Default is preview.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {DatabaseSync} from 'node:sqlite';import {randomUUID} from 'node:crypto';import {pathToFileURL} from 'node:url';
import {sha,atomicJson,validateDatabase} from '../local-storage.mjs';
const marker='customer-transfer/2026-10-14/';
export function copyTransferFiles(plan,sourceDir,targetDir){
 const files=new Map();
 for(const a of plan.actions){const key=a.entry.file_key;if(!key||key.startsWith('invoice:'))continue;if(!/^receipts\/[a-zA-Z0-9-]+$/.test(key))throw Error('Ungültiger Belegschlüssel.');
  for(const suffix of ['', '.json']){const name=key.replace('/','_')+suffix,source=path.join(sourceDir,name),target=path.join(targetDir,name),bytes=fs.readFileSync(source);if(suffix)JSON.parse(bytes.toString());if(fs.existsSync(target)&&sha(fs.readFileSync(target))!==sha(bytes))throw Error('Abweichender Beleg im Ziel: '+key);files.set(target,bytes);}
 }
 const created=[];try{fs.mkdirSync(targetDir,{recursive:true,mode:0o700});for(const [target,bytes] of files)if(!fs.existsSync(target)){fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});created.push(target);}return created;}catch(e){for(const target of created)fs.rmSync(target,{force:true});throw e;}
}
export function planTransfer(main,test){
 const record=test.prepare("SELECT value FROM settings WHERE key='customer-import/2026-10-14'").get();if(!record)throw Error('Importgrundlage fehlt.');const source=JSON.parse(record.value),actions=[];
 for(const p of source.payments){
  const e=test.prepare('SELECT * FROM entries WHERE id=?').get(p.entryId);
  if(!e||e.archived||e.type!=='income'||e.amount!==p.amount||e.date!==p.date)throw Error('Testbuchung wurde geändert: '+p.bookRef+'. Erneut prüfen.');
  const done=main.prepare('SELECT value FROM settings WHERE key=?').get(marker+p.bookRef);if(done){const d=JSON.parse(done.value),saved=main.prepare('SELECT * FROM entries WHERE id=?').get(d.entryId);if(!saved||saved.archived||saved.amount!==e.amount||saved.date!==e.date)throw Error('Frühere Übernahme wurde verändert: '+p.bookRef);continue;}
  const existing=main.prepare('SELECT * FROM entries WHERE id=?').get(e.id);
  if(p.invoiceId){const inv=main.prepare('SELECT * FROM invoices WHERE id=?').get(p.invoiceId),tinv=test.prepare('SELECT * FROM invoices WHERE id=?').get(p.invoiceId);if(!inv||!tinv||inv.number!==tinv.number||inv.data!==tinv.data||inv.total!==tinv.total||inv.status==='cancelled')throw Error('Originalrechnung inzwischen verändert: '+p.invoiceNumber);
   const payments=main.prepare("SELECT * FROM payments WHERE invoice_id=? AND kind='receipt'").all(inv.id);
   if(existing){if(existing.archived||existing.type!=='income'||existing.classification!=='operating'||existing.amount!==e.amount||existing.date!==e.date||!payments.some(x=>x.entry_id===existing.id))throw Error('Vorhandene Buchung widerspricht Import: '+p.bookRef);actions.push({kind:'annotate',reference:p.bookRef,entry:e,before:existing,invoiceId:inv.id});continue;}
   const same=payments.filter(x=>x.date===e.date&&x.amount===e.amount);if(same.length===1){const before=main.prepare('SELECT * FROM entries WHERE id=?').get(same[0].entry_id);if(!before||before.archived)throw Error('Zahlungsbuchung fehlt.');actions.push({kind:'annotate',reference:p.bookRef,entry:{...e,id:before.id},before,invoiceId:inv.id});continue;}
   if(payments.length||inv.status==='paid')throw Error('Neue/andere Zahlungen zu '+inv.number+' vorhanden. Nicht automatisch zusammenführen.');
   actions.push({kind:'invoice_payment',reference:p.bookRef,entry:e,invoiceId:inv.id});
  }else{if(existing)throw Error('Buchungskennung bereits vorhanden; Übernahmebezug fehlt: '+p.bookRef);
   if(main.prepare("SELECT id FROM entries WHERE archived=0 AND type='income' AND date=? AND amount=?").get(e.date,e.amount))throw Error('Mögliche Doppelbuchung mit gleichem Datum und Betrag: '+p.bookRef);actions.push({kind:'income',reference:p.bookRef,entry:e});}
 }
 return {sourceHash:source.sourceHash,actions,reservedSequence:Math.max(11,main.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get()?.seq||0),totals:{newEntries:actions.filter(a=>a.kind!=='annotate').length,newIncome:actions.filter(a=>a.kind!=='annotate').reduce((s,a)=>s+a.entry.amount,0),annotations:actions.filter(a=>a.kind==='annotate').length}};
}
export function applyTransfer(db,plan){
 const insert=(t,row)=>{const keys=Object.keys(row);db.prepare('INSERT INTO '+t+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>row[k]));};
 const audit=(entity,id,action,before,after)=>insert('audit_events',{id:randomUUID(),entity,entity_id:id,action,before_json:before?JSON.stringify(before):null,after_json:JSON.stringify(after),reason:'Geprüfte historische Kundeneingänge; keine neue Rechnung und kein Versand.',created:new Date().toISOString()});
 db.exec('BEGIN IMMEDIATE');try{
  for(const a of plan.actions){if(db.prepare('SELECT key FROM settings WHERE key=?').get(marker+a.reference))throw Error('Übernahme inzwischen ausgeführt. Vorschau erneut laden.');
   if(a.kind==='annotate'){const live=db.prepare('SELECT * FROM entries WHERE id=?').get(a.before.id);if(JSON.stringify(live)!==JSON.stringify(a.before))throw Error('Buchung inzwischen geändert.');const note=live.note.includes('Buchungsreferenz: '+a.reference)?live.note:live.note+'\n'+a.entry.note;db.prepare('UPDATE entries SET note=?,version=version+1 WHERE id=?').run(note,live.id);audit('entry',live.id,'historical_annotation',live,{...live,note,version:live.version+1});}
   else{insert('entries',a.entry);audit('entry',a.entry.id,'historical_income',null,a.entry);
    if(a.kind==='invoice_payment'){const inv=db.prepare('SELECT * FROM invoices WHERE id=?').get(a.invoiceId);if(db.prepare('SELECT id FROM payments WHERE invoice_id=?').get(inv.id)||inv.status==='paid'||inv.status==='cancelled')throw Error('Rechnungszahlung inzwischen verändert.');
     const payment={id:randomUUID(),invoice_id:inv.id,date:a.entry.date,amount:a.entry.amount,kind:'receipt',entry_id:a.entry.id,created:new Date().toISOString()};insert('payments',payment);audit('payment',payment.id,'historical_receipt',null,payment);db.prepare('UPDATE invoices SET status=?,paid_date=?,version=version+1 WHERE id=?').run('paid',payment.date,inv.id);audit('invoice',inv.id,'historical_payment',inv,{...inv,status:'paid',paid_date:payment.date,version:inv.version+1});}
   }
   db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(marker+a.reference,JSON.stringify({sourceHash:plan.sourceHash,entryId:a.entry.id,at:new Date().toISOString()}));
  }
  const current=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get();const seq=Math.max(current?.seq||0,plan.reservedSequence);if(current)db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='invoice_sequence'").run(seq);else db.prepare('INSERT INTO sqlite_sequence (name,seq) VALUES (?,?)').run('invoice_sequence',seq);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function runTransfer({apply=false}={}){
 const base=path.join(os.homedir(),'Library','Application Support');const state=name=>{const root=path.join(base,name);return path.join(root,'states',JSON.parse(fs.readFileSync(path.join(root,'current.json'))).id);};const mainState=state('Klarbuch'),testState=state('Klarbuch-Test');
 const main=new DatabaseSync(path.join(mainState,'klarbuch.sqlite'),{readOnly:!apply}),test=new DatabaseSync(path.join(testState,'klarbuch.sqlite'),{readOnly:true});
 try{validateDatabase(main,path.join(mainState,'files'));validateDatabase(test,path.join(testState,'files'));const plan=planTransfer(main,test);
  if(apply){const out=path.resolve(import.meta.dirname,'../../Backups/Gepruefte-Uebernahme-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(out,{recursive:true,mode:0o700});main.prepare('VACUUM INTO ?').run(path.join(out,'klarbuch-vorher.sqlite'));for(const folder of ['files','issued'])fs.cpSync(path.join(mainState,folder),path.join(out,folder),{recursive:true});atomicJson(path.join(out,'plan.json'),plan);const copied=copyTransferFiles(plan,path.join(testState,'files'),path.join(mainState,'files'));try{applyTransfer(main,plan);}catch(e){for(const file of copied)fs.rmSync(file,{force:true});throw e;}validateDatabase(main,path.join(mainState,'files'));atomicJson(path.join(out,'result.json'),{done:true,totals:plan.totals});}
  return {mode:apply?'applied':'preview',sourceHash:plan.sourceHash,totals:plan.totals,nextNumber:'RE-2026-'+String(plan.reservedSequence+1).padStart(4,'0'),actions:plan.actions.map(a=>({kind:a.kind,reference:a.reference,date:a.entry.date,amount:a.entry.amount,description:a.entry.description})),notice:'Nur Importbuchungen; keine Gehaltsdaten, Testeinstellungen oder neuen Rechnungen.'};
 }finally{test.close();main.close();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){const args=process.argv.slice(2);if(args.some(x=>!['--preview','--apply-approved'].includes(x)))throw Error('Erlaubt: --preview oder --apply-approved nach ausdrücklicher Freigabe.');console.log(JSON.stringify(runTransfer({apply:args.includes('--apply-approved')}),null,2));}
