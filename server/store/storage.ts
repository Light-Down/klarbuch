// @ts-nocheck
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

export const tables = ['entries','invoices','payments','assets','documents','audit_events','settings','invoice_sequence'];
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const safeName = value => String(value || 'Datei').normalize('NFC').replace(/[^a-zA-Z0-9äöüÄÖÜß._-]/g, '_').slice(0,150);
export const berlinDate = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const stamp = () => berlinDate() + '_' + new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date()).replaceAll(':','') + '_' + randomUUID().slice(0,8);
export function atomicJson(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data,null,2), {flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
}
export function migrate(db, root) {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY, hash TEXT NOT NULL)');
  for (const name of fs.readdirSync(path.join(root,'drizzle')).filter(n=>n.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(root,'drizzle',name),'utf8'), hash=sha(sql);
    const applied=db.prepare('SELECT hash FROM local_migrations WHERE name=?').get(name);
    if (applied) { if(applied.hash!==hash) throw Error('Bereits angewandte Migration verändert: '+name); continue; }
    db.exec('BEGIN');
    try { db.exec(sql);db.prepare('INSERT INTO local_migrations VALUES (?,?)').run(name,hash);db.exec('COMMIT'); }
    catch(e) {db.exec('ROLLBACK');throw e;}
  }
}
export function referencedFiles(data) {
  const files=new Map();
  const collect=row=>{if(row?.file_key&&!row.file_key.startsWith('invoice:')) files.set(row.file_key,{name:row.file_name||row.name||'Beleg',date:row.date||row.created?.slice(0,10)||berlinDate(),type:row.content_type});};
  data.entries.forEach(collect); data.documents.forEach(collect);
  for(const e of data.audit_events) for(const k of ['before_json','after_json']) if(e[k]) collect(JSON.parse(e[k]));
  return files;
}
export function validateDatabase(db, filesDir) {
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('Die Datenbankprüfung ist fehlgeschlagen.');
  const data=Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]));
  const invoiceIds=new Set(data.invoices.map(x=>x.id)),entryIds=new Set(data.entries.map(x=>x.id));
  for(const row of data.invoices) {const d=JSON.parse(row.data);if(!Array.isArray(d.items)) throw Error('Ungültige Rechnungsdaten.');if(row.parent_id&&!invoiceIds.has(row.parent_id)) throw Error('Rechnungsbezug fehlt.');for(const id of d.advanceIds||[])if(!invoiceIds.has(id)) throw Error('Anzahlung fehlt.');}
  for(const row of data.entries) if(row.file_key?.startsWith('invoice:')&&!invoiceIds.has(row.file_key.slice(8))) throw Error('Rechnungsbeleg fehlt.');
  for(const p of data.payments) if(!invoiceIds.has(p.invoice_id)||!entryIds.has(p.entry_id)) throw Error('Zahlungsbezug fehlt.');
  for(const a of data.assets) if(a.entry_id&&!entryIds.has(a.entry_id)) throw Error('Anschaffungsbezug fehlt.');
  for(const s of data.settings) JSON.parse(s.value);
  for(const [key] of referencedFiles(data)) {
    if(!/^receipts\/[a-zA-Z0-9-]+$/.test(key)) throw Error('Ungültiger Belegschlüssel.');
    const file=path.join(filesDir,key.replace('/','_'));
    if(!fs.existsSync(file)||!fs.existsSync(file+'.json')) throw Error('Originalbeleg fehlt: '+key);
    JSON.parse(fs.readFileSync(file+'.json','utf8'));
  }
  if(db.prepare('SELECT COUNT(*) n FROM operation_guards').get().n) throw Error('Unvollständiger Buchungsvorgang in der Sicherung.');
  const maxNumber=Math.max(0,...data.invoices.filter(x=>!JSON.parse(x.data).historical).map(x=>Number(String(x.number?.split('-').at(-1)||'').replace(/^[A-Z]/,''))||0));
  const seq=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='invoice_sequence'").get()?.seq||0;
  if(seq<maxNumber) throw Error('Der Rechnungsnummernzähler ist unvollständig.');
  return data;
}
// Für Module, die sich die Datenbank beim Start merken: immer die gerade gültige Verbindung. Nach dem Wiederherstellen einer
// Sicherung ist das die neue, beim Lesen neben der Warteschlange (server/app/read-beside.ts) die schreibgeschützte.
export const currentDb=store=>({prepare:sql=>store.sqlite.prepare(sql),exec:sql=>store.sqlite.exec(sql)});

export function createStore(root, dataRoot) {
  fs.mkdirSync(dataRoot,{recursive:true,mode:0o700});
  const states=path.join(dataRoot,'states');fs.mkdirSync(states,{recursive:true,mode:0o700});
  const pointer=path.join(dataRoot,'current.json');
  let state, sqlite;
  function openState(id) {
    if(!/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Ungültiger lokaler Datenstand.');
    state=path.join(states,id);fs.mkdirSync(path.join(state,'files'),{recursive:true,mode:0o700});fs.mkdirSync(path.join(state,'issued'),{recursive:true,mode:0o700});
    sqlite=new DatabaseSync(path.join(state,'klarbuch.sqlite'));fs.chmodSync(path.join(state,'klarbuch.sqlite'),0o600);migrate(sqlite,root);sqlite.exec('PRAGMA journal_mode=WAL');
  }
  if(!fs.existsSync(pointer)) {
    const legacy=path.join(root,'.local-data');
    if(fs.existsSync(path.join(legacy,'klarbuch.sqlite'))) throw Error('Es gibt ältere lokale Daten in .local-data. Diese zuerst sichern und kontrolliert übernehmen; nichts wurde ersetzt.');
    const id=randomUUID();openState(id);atomicJson(pointer,{id});
  } else openState(JSON.parse(fs.readFileSync(pointer,'utf8')).id);
  // Lesen neben der Warteschlange (server/app/read-beside.ts): Innerhalb von readOnly(fn) zeigen store.sqlite und store.DB auf eine
  // eigene, schreibgeschützte Verbindung mit einem festen Stand. Überall sonst ist es wie immer die Hauptverbindung.
  const reading=new AsyncLocalStorage(),idle=[];
  const current=()=>reading.getStore()?.db||sqlite;
  const closeReaders=()=>{while(idle.length)idle.pop().close();};
  async function readOnly(fn){
    const from=state,db=idle.pop()||new DatabaseSync(path.join(from,'klarbuch.sqlite'),{readOnly:true,timeout:5000}),scope={db};
    try{db.exec('BEGIN');return await reading.run(scope,fn);}
    // scope leeren: Was nach dem Ende noch weiterläuft, bekommt wieder die Hauptverbindung und nie eine zurückgegebene.
    finally{scope.db=null;try{if(db.isTransaction)db.exec('ROLLBACK');}finally{if(sqlite.isOpen&&state===from&&idle.length<4&&!db.isTransaction)idle.push(db);else db.close();}}
  }
  const DB={prepare(sql){let values=[];const execute=()=>{const q=current().prepare(sql);if(q.columns().length)return {results:q.all(...values)};const r=q.run(...values);return {meta:{changes:Number(r.changes)}};};return {bind(...v){values=v;return this;},async first(){return current().prepare(sql).get(...values)||null;},async all(){return {results:current().prepare(sql).all(...values)};},async run(){return execute();},execute};},async batch(stmts){current().exec('BEGIN');try{const r=stmts.map(q=>q.execute());current().exec('COMMIT');return r;}catch(e){current().exec('ROLLBACK');throw e;}}};
  const filePath=key=>{if(!/^receipts\/[a-zA-Z0-9-]+$/.test(key))throw Error('Ungültiger Dateischlüssel');return path.join(state,'files',key.replace('/','_'));};
  const BUCKET={async put(key,bytes,options={}){const p=filePath(key);fs.writeFileSync(p,new Uint8Array(bytes),{flag:'wx',mode:0o600});try{fs.writeFileSync(p+'.json',JSON.stringify(options.httpMetadata||{}),{flag:'wx',mode:0o600});}catch(e){fs.rmSync(p);throw e;}},async get(key){const p=filePath(key);try{const bytes=fs.readFileSync(p),httpMetadata=JSON.parse(fs.readFileSync(p+'.json','utf8'));return {body:new Response(bytes).body,httpMetadata,size:bytes.length};}catch(e){if(e.code==='ENOENT')return null;throw e;}},async head(key){return fs.existsSync(filePath(key))?{size:fs.statSync(filePath(key)).size}:null;},async delete(key){fs.rmSync(filePath(key),{force:true});fs.rmSync(filePath(key)+'.json',{force:true});}};
  return {DB,BUCKET,dataRoot,states,get state(){return state;},get sqlite(){return current();},readOnly,filePath,
    read(){return Object.fromEntries(tables.map(t=>[t,sqlite.prepare('SELECT * FROM '+t).all()]));},
    activate(id){const oldId=path.basename(state);closeReaders();sqlite.close();try{openState(id);atomicJson(pointer,{id});}catch(e){if(sqlite?.isOpen)sqlite.close();openState(oldId);throw e;}return oldId;},
    close(){closeReaders();sqlite.close();}
  };
}
