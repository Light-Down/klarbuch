import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { json, fail } from './common.mjs';
import { invoiceHtml } from './invoice-server.mjs';
import { zipStream } from './zip-stream.mjs';
import { readZip } from './local-zip.mjs';
import { createErsatzImport } from './local-ersatz.mjs';
import { tables, sha, safeName, berlinDate, stamp, atomicJson, migrate, validateDatabase, referencedFiles } from './local-storage.mjs';
import { renderPdf, monthHtml, annualHtml, annualCsv, PDF_RENDERER_VERSION } from './local-pdf.mjs';
import { createOnlineSync } from './local-online-sync.mjs';
import { createCrm } from './local-crm.mjs';
import { createContractSync } from './local-contract-sync.mjs';
import { createInvoicePdf } from './local-invoice-pdf.mjs';
import { createStripeSandbox } from './local-stripe.mjs';
import { createPaymentLinks } from './local-payment-links.mjs';
import {createHistorical} from './local-historical.mjs';
import {createIncomeTax} from './local-income-tax.mjs';
import {createReceiptAi} from './local-receipt-ai.mjs';
import {createBank} from './local-bank.mjs';
import {createMailReceipts} from './local-mail-receipts.mjs';
import {createAsk} from './local-ask.mjs';
import {createAssist} from './local-ai-assist.mjs';
import {createAiUsage} from './local-ai-usage.mjs';
import {createAiBatch} from './local-ai-batch.mjs';
import {createStage} from './local-ai-stage.mjs';
import {createMatcher} from './local-match.mjs';
import {createFinance} from './local-finance.mjs';
import {createLiveCopy} from './local-live-copy.mjs';
import {createIncomeOverview} from './local-income-overview.mjs';
import { createDelivery } from './local-delivery.mjs';
import { settingsStore } from './local-secrets.mjs';
import { migrateStoredLogos } from './local-logo.mjs';
import { createYearArchive, cloudUpload } from './local-year-archive.mjs';

const exec=promisify(execFile);
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function walk(dir,prefix='') {
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    if(e.isSymbolicLink())throw Error('Links in Daten- und Archivordnern sind nicht erlaubt.');
    const rel=prefix+e.name;
    return e.isDirectory()?walk(path.join(dir,e.name),rel+'/'):[{name:rel,path:path.join(dir,e.name)}];
  });
}
function mkdir(dir) {fs.mkdirSync(dir,{recursive:true,mode:0o700});if(!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())throw Error('Unsicherer Ablageordner.');}
function writeNew(file,bytes) {mkdir(path.dirname(file));const temp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});try{fs.linkSync(temp,file);}finally{fs.rmSync(temp,{force:true});}}
function copyExact(source,target) {const bytes=fs.readFileSync(source);if(fs.existsSync(target)){if(sha(fs.readFileSync(target))!==sha(bytes))throw Error('Eine vorhandene Archivdatei wurde verändert: '+path.basename(target));return;}writeNew(target,bytes);}

// Aufbewahrung (Sohn-Vater-Großvater): die 5 neuesten immer, dazu jeweils die neueste aus den letzten 7 Tagen,
// 4 Kalenderwochen und 12 Monaten mit Sicherung sowie eine pro Jahr. Alles andere wird gelöscht.
// Dieselbe Regel steht für den Mac-Spiegel und den Drive-Ordner in spiegel-zum-mac.sh.
export function backupsToRemove(names,now=new Date()){const re=/^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})_[0-9a-f]+_Klarbuch(-Test)?-Sicherung\.zip$/;
 const week=n=>{const m=n.match(re),t=new Date(Date.UTC(+m[1],m[2]-1,+m[3]));t.setUTCDate(t.getUTCDate()+4-(t.getUTCDay()||7));return t.getUTCFullYear()+'-W'+Math.ceil(((t-Date.UTC(t.getUTCFullYear(),0,1))/864e5+1)/7);};
 const all=names.filter(x=>re.test(x)).sort().reverse(),keep=new Set(all.slice(0,5));
 for(const [key,limit] of [[n=>n.slice(0,10),7],[week,4],[n=>n.slice(0,7),12],[n=>n.slice(0,4),Infinity]]){const seen=new Set();for(const n of all){const k=key(n);if(seen.has(k))continue;if(seen.size>=limit)break;seen.add(k);keep.add(n);}}
 return all.filter(n=>!keep.has(n));}
export function createServices({root,archiveRoot,driveRoot,store,worker,environment={id:'main',label:'Buchhaltung',testing:false},stripeOptions={},deliveryOptions={},paymentLinkOptions={},contractSyncOptions={},receiptAiOptions={},bankOptions={},bankSource='bank',askOptions={},mailOptions={},assistOptions={},matchOptions={},financeOptions={},aiBatchOptions={},stageOptions={},liveCopyOptions={},yearArchiveOptions={},liveSource=null,origin='http://127.0.0.1:8787'}) {
  const statusFile=path.join(store.dataRoot,'status.json'),tempRoot=path.join(store.dataRoot,'work');mkdir(tempRoot);
  let status=fs.existsSync(statusFile)?readJson(statusFile):{lastBackup:null,backupError:null,archiveError:null,driveCopy:null,driveError:null};
  let preview=null;
  const settings=settingsStore(store),drivePrefix='archive/drive-pdf/';
  // Prüf-Merker: Dateien, deren Größe, Änderungszeit und Inode seit der letzten erfolgreichen Prüfsummen-Prüfung
  // gleich geblieben sind, werden nicht erneut gelesen und gehasht. Volle Prüfung einmal am Tag (erster Lauf
  // nach Datumswechsel), bei manueller Sicherung und bei „Ablage erneut prüfen“.
  const verified=new Map();let verifiedDay='',fullCheck=false;
  const sig=file=>{try{const s=fs.statSync(file);return s.size+':'+s.mtimeMs+':'+s.ino;}catch{return 'fehlt';}};
  const unchanged=(id,...files)=>!fullCheck&&verified.get(id)===files.map(sig).join('|');
  const remember=(id,...files)=>verified.set(id,files.map(sig).join('|'));
  function copyChecked(source,target){if(unchanged('copy:'+target,source,target))return;copyExact(source,target);remember('copy:'+target,source,target);}
  async function retryDrivePdfs(){
    for(const y of fs.readdirSync(archiveRoot).filter(x=>/^\d{4}$/.test(x)))for(const f of walk(path.join(archiveRoot,y,'Rechnungen'),y+'/Rechnungen/').filter(f=>f.name.endsWith('.pdf'))){
      if(unchanged('pdf:'+f.path,f.path))continue;
      const hash=sha(fs.readFileSync(f.path)),key=drivePrefix+sha(f.name),old=settings.get(key);
      if(!old)settings.set(key,{relative:f.name,sha256:hash,state:'pending',at:new Date().toISOString()});
      else if(old.sha256!==hash)throw Error('Eine archivierte PDF wurde verändert: '+f.name);
      remember('pdf:'+f.path,f.path);
    }
    let error=null,copied=0,pending=0;
    for(const r of settings.list(drivePrefix)){
      try{
        if(!/^\d{4}\/Rechnungen\/.+\.pdf$/.test(r.relative)||r.relative.split('/').some(x=>x==='..'||x==='.'||!x)||r.relative.includes('\\'))throw Error('Ungültiger PDF-Ablagepfad.');
        if(!driveRoot||!fs.existsSync(driveRoot)||!fs.statSync(driveRoot).isDirectory())throw Error('Google-Drive-Ordner ist nicht erreichbar.');
        const source=path.join(archiveRoot,r.relative),target=path.join(driveRoot,r.relative);
        if(r.state==='copied'&&unchanged('drive:'+r.key+':'+r.sha256,source,target)){copied++;continue;}
        if(sha(fs.readFileSync(source))!==r.sha256)throw Error('Die lokale PDF-Prüfsumme stimmt nicht.');
        copyExact(source,target);
        if(sha(fs.readFileSync(target))!==r.sha256)throw Error('Die Drive-Kopie stimmt nicht.');
        if(r.state!=='copied')settings.set(r.key,{relative:r.relative,sha256:r.sha256,state:'copied',at:r.at,copiedAt:new Date().toISOString()});
        remember('drive:'+r.key+':'+r.sha256,source,target);copied++;
      }catch(e){pending++;error=e.message;if(r.state!=='pending'||r.error!==e.message)settings.set(r.key,{relative:r.relative,sha256:r.sha256,state:'pending',at:r.at,error:e.message});}
    }
    const driveArchive={copied,pending,error,label:pending?'Drive-Kopie ausstehend':'Im Drive-Ordner abgelegt'};
    if(JSON.stringify(status.driveArchive)!==JSON.stringify(driveArchive)){status.driveArchive=driveArchive;save();}
  }

  const env={DB:store.DB,BUCKET:store.BUCKET};
  const save=()=>atomicJson(statusFile,status);
  const get=async endpoint=>{const r=await worker.fetch(new Request('http://127.0.0.1:8787'+endpoint),env);if(!r.ok)throw Error((await r.json()).error);return r.json();};
  // Laufzeit-Zeitstempel (letzter Mail-Abruf, letzter Bank-Termin) sind keine Änderung der Buchhaltung und lösen keine Sicherung aus.
  const VOLATILE={'mail-receipts/config':['lastRun','lastError','lastResult'],'bank/config':['lastSlot','lastFetch','lastFetchKind','fetchDay','fetchCount']};
  const steady=s=>{const drop=VOLATILE[s.key];if(!drop)return s;try{const v=JSON.parse(s.value);for(const k of drop)delete v[k];return {...s,value:JSON.stringify(v)};}catch{return s;}};
  // Fingerabdruck für „Sicherung nötig?“. Gleiches Ergebnis wie sha(JSON.stringify({data,archive})), aber der
  // Datenbankteil (inkl. ~40 MB Protokoll) wird nur neu gelesen, wenn SQLite eine Änderung meldet:
  // total_changes() zählt alle Schreibvorgänge dieser Verbindung (store.DB und store.sqlite sind dieselbe),
  // data_version ändert sich bei Schreibvorgängen anderer Verbindungen, state wechselt bei Wiederherstellung.
  // Die Ablageliste (nur Name, Größe, Änderungszeit) wird jedes Mal frisch gelesen; sie ist klein.
  let revisionCache=null,lastReconcileKey='';
  const archiveList=()=>fs.existsSync(archiveRoot)?fs.readdirSync(archiveRoot).filter(y=>/^\d{4}$/.test(y)).sort().flatMap(y=>walk(path.join(archiveRoot,y),y+'/').map(f=>{const s=fs.statSync(f.path);return [f.name,s.size,s.mtimeMs];})):[];
  const dbKey=()=>{const db=store.sqlite;return store.state+':'+db.prepare('SELECT total_changes() n').get().n+':'+db.prepare('PRAGMA data_version').get().data_version;};
  const revision=()=>{
    const key=dbKey();
    if(revisionCache?.key!==key){const data=store.read();data.settings=data.settings.filter(s=>s.key!=='delivery/stripe/sync').map(steady);revisionCache={key,hash:createHash('sha256').update('{"data":'+JSON.stringify(data)+',"archive":')};}
    return revisionCache.hash.copy().update(JSON.stringify(archiveList())+'}').digest('hex');
  };
  function structure(year) {if(!/^\d{4}$/.test(String(year)))throw Error('Ungültiges Ablagejahr.');for(const name of ['Rechnungen','Belege','Berichte','Jahresabschluss'])mkdir(path.join(archiveRoot,String(year),name));mkdir(path.join(archiveRoot,'Backups',String(year)));}
  function issuedPath(row) {return path.join(store.state,'issued',safeName(row.id)+'.pdf');}
  async function reconcile({full=false}={}) {
    const today=berlinDate();fullCheck=full||verifiedDay!==today;if(fullCheck)verified.clear();
    try {
      // Nur was die Ablage braucht: Buchungen, Dokumente, ausgestellte Rechnungen und die Protokolleinträge,
      // die überhaupt eine Belegdatei nennen (statt das ganze Protokoll zu lesen und zu parsen).
      const q=sql=>store.sqlite.prepare(sql).all();
      const data={entries:q('SELECT * FROM entries'),documents:q('SELECT * FROM documents'),invoices:q('SELECT * FROM invoices WHERE number IS NOT NULL'),audit_events:q(`SELECT before_json,after_json FROM audit_events WHERE before_json LIKE '%"file_key"%' OR after_json LIKE '%"file_key"%'`)};
      structure(today.slice(0,4));
      for(const [key,file] of referencedFiles(data)) {
        const source=store.filePath(key),year=file.date.slice(0,4);structure(year);
        copyChecked(source,path.join(archiveRoot,year,'Belege',file.date+'_'+key.slice(9)+'_'+safeName(file.name)));
      }
      for(const row of data.invoices.filter(x=>x.number)) {
        const d=JSON.parse(row.data),source=issuedPath(row),meta=source+'.json',identity=sha(JSON.stringify({number:row.number,kind:row.kind,total:row.total,data:row.data}));
        if(fs.existsSync(source)) {if(!unchanged('issued:'+row.id+':'+identity,source,meta)){if(!fs.existsSync(meta)||readJson(meta).identity!==identity||readJson(meta).sha256!==sha(fs.readFileSync(source)))throw Error('Das archivierte Rechnungsoriginal stimmt nicht: '+row.number);remember('issued:'+row.id+':'+identity,source,meta);}}
        else {const bytes=await renderPdf(invoiceHtml(row),tempRoot);writeNew(source,bytes);writeNew(meta,JSON.stringify({identity,sha256:sha(bytes),rendererVersion:PDF_RENDERER_VERSION,created:new Date().toISOString()}));}
        structure(d.date.slice(0,4));copyChecked(source,path.join(archiveRoot,d.date.slice(0,4),'Rechnungen',d.date+'_'+safeName(row.number)+(d.historical?'_Rekonstruktion_'+row.id:'')+'.pdf'));
      }
      await invoicePdf.reconcileCopies();if(status.archiveError!==null){status.archiveError=null;save();}
      await retryDrivePdfs();
      if(fullCheck)verifiedDay=today;
    } catch(e) {status.archiveError=e.message;save();verified.clear();throw e;}
    finally {fullCheck=false;}
  }
  async function mirror(file) {
    if(!driveRoot){status.driveError='Google-Drive-Ordner nicht konfiguriert.';save();return;}
    try {if(!fs.existsSync(driveRoot))throw Error('Google-Drive-Ordner ist nicht erreichbar.');mkdir(driveRoot);const dest=path.join(driveRoot,path.basename(file));copyExact(file,dest);status.driveCopy={path:dest,at:new Date().toISOString(),sha256:sha(fs.readFileSync(dest))};status.driveError=null;}
    catch(e){status.driveError=e.message;}save();
  }
  // Alte Sicherungen aufräumen; Fehler hier dürfen die Sicherung nie scheitern lassen.
  function prune(){try{const base=path.join(archiveRoot,'Backups');if(fs.existsSync(base))for(const y of fs.readdirSync(base).filter(x=>/^\d{4}$/.test(x))){const dir=path.join(base,y);for(const n of backupsToRemove(fs.readdirSync(dir)))fs.rmSync(path.join(dir,n),{force:true});}
   if(driveRoot&&fs.existsSync(driveRoot)){const z=fs.readdirSync(driveRoot).filter(n=>/_Klarbuch(-Test)?-Sicherung\.zip$/.test(n)).sort();for(const n of z.slice(0,-5))fs.rmSync(path.join(driveRoot,n),{force:true});}}
   catch(e){status.pruneError=e.message;save();}}
  // Sicherung in zwei Teilen: Der Schnappschuss (Datenexport, Datenbankkopie, Dateien einlesen) läuft dort, wo backup()
  // aufgerufen wird. Das Verpacken, Prüfen und Kopieren der ZIP (der langsame Teil) läuft mit detach:true im Hintergrund,
  // nacheinander, ohne die Anfrage-Schlange zu blockieren. So warten Klicks am Handy nicht mehr auf eine Sicherung.
  let backupWriting=Promise.resolve(),pendingBackupRevision=null;
  async function backup(reason='manuell',{detach=false}={}) {
    let snapshot;
    try {
      const year=berlinDate().slice(0,4);structure(year);
      const exportResponse=await worker.fetch(new Request('http://127.0.0.1:8787/api/backup'),env);
      if(!exportResponse.ok)throw Error((await exportResponse.json()).error||'Der Datenexport ist fehlgeschlagen.');
      const bytes=new Uint8Array(await exportResponse.arrayBuffer());
      const original=readZip(bytes);if(!original.has('daten.json'))throw Error('Der Datenexport ist fehlgeschlagen.');
      const dir=fs.mkdtempSync(path.join(tempRoot,'backup-'));snapshot=dir;
      const sqliteFile=path.join(dir,'klarbuch.sqlite');store.sqlite.prepare('VACUUM INTO ?').run(sqliteFile);
      const check=new DatabaseSync(sqliteFile);try{validateDatabase(check,path.join(store.state,'files'));}finally{check.close();}
      const files=[...original].map(([name,bytes])=>({name,open:async()=>bytes,sha256:sha(bytes),size:bytes.length}));
      const sqliteBytes=fs.readFileSync(sqliteFile);files.push({name:'lokal/klarbuch.sqlite',open:async()=>sqliteBytes,sha256:sha(sqliteBytes),size:sqliteBytes.length});
      for(const entry of [...walk(path.join(store.state,'files'),'lokal/files/'),...walk(path.join(store.state,'issued'),'lokal/issued/')]) {const bytes=fs.readFileSync(entry.path);files.push({name:entry.name,open:async()=>bytes,sha256:sha(bytes),size:bytes.length});}
      for(const y of fs.readdirSync(archiveRoot).filter(x=>/^\d{4}$/.test(x))) for(const entry of walk(path.join(archiveRoot,y),'ablage/'+y+'/')) {const bytes=fs.readFileSync(entry.path);files.push({name:entry.name,open:async()=>bytes,sha256:sha(bytes),size:bytes.length});}
      if(files.length>60000||files.reduce((n,f)=>n+f.size,0)>480*1024*1024)throw Error('Die Sicherung überschreitet 480 MB oder 60.000 Dateien. Bitte eine größere Sicherungslösung einrichten.');
      const manifest={format:'klarbuch-local',version:1,environment:environment.id,created:new Date().toISOString(),reason,files:files.map(({name,sha256,size})=>({name,sha256,size}))};
      files.push({name:'manifest.json',open:async()=>new TextEncoder().encode(JSON.stringify(manifest,null,2))});
      const target=path.join(archiveRoot,'Backups',year,stamp()+(environment.testing?'_Klarbuch-Test-Sicherung.zip':'_Klarbuch-Sicherung.zip')),tmp=target+'.tmp',rev=revision();
      fs.rmSync(snapshot,{recursive:true,force:true});snapshot=null;
      const write=async()=>{
        try {
          try {await pipeline(Readable.fromWeb(zipStream(files)),fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));readZip(fs.readFileSync(tmp));fs.linkSync(tmp,target);}
          finally {fs.rmSync(tmp,{force:true});}
          status.lastBackup={path:target,at:manifest.created,reason,revision:rev};status.backupError=null;save();await mirror(target);prune();return status.lastBackup;
        } catch(e){status.backupError=e.message;save();throw e;}
        finally {if(pendingBackupRevision===rev)pendingBackupRevision=null;}
      };
      // Auch ohne detach wartet die Sicherung auf eine noch laufende Hintergrund-Sicherung (keine zwei ZIPs gleichzeitig).
      const job=backupWriting.catch(()=>{}).then(write);backupWriting=job.catch(()=>{});
      if(!detach)return await job;
      pendingBackupRevision=rev;job.catch(e=>console.error('Klarbuch Sicherung im Hintergrund fehlgeschlagen:',e?.message||e));return {pending:true,reason};
    } catch(e){status.backupError=e.message;save();throw e;}
    finally {if(snapshot)fs.rmSync(snapshot,{recursive:true,force:true});}
  }
  async function prepareRestore(bytes) {
    const entries=readZip(bytes),data=JSON.parse(entries.get('daten.json')?.toString()||'null');
    if(data?.format!=='klarbuch-backup'||data.version!==1||tables.some(t=>!Array.isArray(data[t])))fail('Das ist keine unterstützte Klarbuch-Sicherung.');
    const manifest=entries.has('manifest.json')?JSON.parse(entries.get('manifest.json').toString()):null;
    if(manifest) {
      if(manifest.environment&&manifest.environment!==environment.id)fail('Die Sicherung gehört zu einer anderen Umgebung. Bitte dort wiederherstellen.');
      if(manifest.format!=='klarbuch-local'||manifest.version!==1||!Array.isArray(manifest.files)||new Set(manifest.files.map(f=>f.name)).size!==manifest.files.length||entries.size!==manifest.files.length+1)fail('Ungültiges Sicherungsverzeichnis.');
      for(const f of manifest.files){const b=entries.get(f.name);if(!b||b.length!==f.size||sha(b)!==f.sha256)fail('Die Sicherung wurde verändert oder ist beschädigt: '+f.name);}
    }
    const id=randomUUID(),state=path.join(store.states,id);mkdir(state);mkdir(path.join(state,'files'));mkdir(path.join(state,'issued'));
    let db;
    try {
      if(manifest) {
        if(!entries.has('lokal/klarbuch.sqlite'))fail('Die lokale Datenbank fehlt.');
        writeNew(path.join(state,'klarbuch.sqlite'),entries.get('lokal/klarbuch.sqlite'));
        for(const [name,b] of entries) if(/^lokal\/files\/receipts_[a-zA-Z0-9-]+(?:\.json)?$/.test(name)||/^lokal\/issued\/[a-zA-Z0-9_-]+\.pdf(?:\.json)?$/.test(name)) writeNew(path.join(state,name.slice(6)),b);
        db=new DatabaseSync(path.join(state,'klarbuch.sqlite'));migrate(db,root);
      } else {
        db=new DatabaseSync(path.join(state,'klarbuch.sqlite'));migrate(db,root);db.exec('BEGIN');
        try {for(const t of tables) {
          const columns=new Set(db.prepare('PRAGMA table_info('+t+')').all().map(x=>x.name));
          for(const row of data[t]) {const keys=Object.keys(row);if(!keys.length||keys.some(k=>!columns.has(k)))fail('Unbekannte Felder in '+t+'.');const stmt=db.prepare('INSERT INTO '+t+' ('+keys.map(k=>'"'+k+'"').join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')');stmt.run(...keys.map(k=>row[k]));}
        }db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
        const seen=new Set();
        if(!Array.isArray(data.files))fail('Das Belegverzeichnis fehlt.');
        for(const file of data.files) {
          if(!/^receipts\/[a-zA-Z0-9-]+$/.test(file.key)||seen.has(file.key)||typeof file.path!=='string'||!file.path.startsWith('belege/')||!entries.has(file.path))fail('Originalbeleg fehlt oder ist mehrfach zugeordnet.');
          seen.add(file.key);const name=path.join(state,'files',file.key.replace('/','_')),b=entries.get(file.path),ext=file.name?.split('.').at(-1)?.toLowerCase();
          const contentType={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',xml:'application/xml'}[ext]||'application/octet-stream';
          writeNew(name,b);writeNew(name+'.json',JSON.stringify({contentType}));
        }
      }
      const checked=validateDatabase(db,path.join(state,'files'));
      // A portable export has no PDF originals. Reuse an already archived local
      // original only when the complete issued invoice identity and hash match.
      if(!manifest) for(const row of checked.invoices.filter(x=>x.number)) {
        const source=issuedPath(row),meta=source+'.json';
        const identity=sha(JSON.stringify({number:row.number,kind:row.kind,total:row.total,data:row.data}));
        if(fs.existsSync(source)&&fs.existsSync(meta)) {
          const m=readJson(meta);
          if(m.identity===identity&&m.sha256===sha(fs.readFileSync(source))) {
            copyExact(source,path.join(state,'issued',path.basename(source)));
            copyExact(meta,path.join(state,'issued',path.basename(meta)));
            const display=checked.settings.find(x=>x.key==='delivery/pdf-display/'+row.id);
            if(display){const record=JSON.parse(display.value);if(!/^[a-zA-Z0-9_-]+\.pdf$/.test(record.file)||record.identity!==identity||record.originalHash!==m.sha256)fail('Die PDF-Darstellung passt nicht zur Rechnung.');const file=path.join(store.state,'issued',record.file);if(!fs.existsSync(file)||sha(fs.readFileSync(file))!==record.sha256)fail('Die korrigierte PDF-Darstellung fehlt. Bitte eine vollständige lokale Sicherung verwenden.');copyExact(file,path.join(state,'issued',record.file));if(fs.existsSync(file+'.json'))copyExact(file+'.json',path.join(state,'issued',record.file+'.json'));}
          }
        }
      }
      for(const t of tables) if(manifest && JSON.stringify(checked[t])!==JSON.stringify(data[t])) {
        // Native snapshot rows and portable rows must describe the same state; column order is immaterial.
        const canonical=rows=>JSON.stringify(rows.map(r=>Object.fromEntries(Object.entries(r).sort(([a],[b])=>a.localeCompare(b)))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
        if(canonical(checked[t])!==canonical(data[t]))fail('Datenexport und Datenbank widersprechen sich: '+t);
      }
      const files=manifest?[...entries].filter(([n])=>/^ablage\/\d{4}\/(Rechnungen|Belege|Berichte|Jahresabschluss)\//.test(n)):[];
      const totals=checked.entries.filter(x=>!x.archived&&x.classification!=='private').reduce((s,x)=>({...s,[x.type]:s[x.type]+x.amount}),{income:0,expense:0});
      const summary={created:data.created,entries:checked.entries.length,invoices:checked.invoices.length,payments:checked.payments.length,documents:checked.documents.length,files:referencedFiles(checked).size,income:totals.income,expense:totals.expense,native:!!manifest};
      if(preview)fs.rmSync(path.join(store.states,preview.id),{recursive:true,force:true});
      preview={id,token:randomUUID(),summary,files,revision:sha(JSON.stringify(store.read()))};return {token:preview.token,...summary};
    } catch(e){fs.rmSync(state,{recursive:true,force:true});throw e;}
    finally{db?.close();}
  }
  async function restore(token) {
    if(!preview||token!==preview.token)fail('Bitte die Sicherung zuerst prüfen.');
    if(sha(JSON.stringify(store.read()))!==preview.revision)fail('Seit der Prüfung wurden Daten geändert. Bitte die Sicherung erneut prüfen.',409);
    await backup('vor Wiederherstellung');
    const prepared=preview;const old=store.activate(prepared.id);preview=null;delivery.recover();
    atomicJson(path.join(store.dataRoot,'last-restore.json'),{at:new Date().toISOString(),previousState:old,newState:prepared.id,summary:prepared.summary});
    for(const [name,b] of prepared.files) {
      const dest=path.join(archiveRoot,name.slice(7));
      if(fs.existsSync(dest)&&sha(fs.readFileSync(dest))!==sha(b))writeNew(dest+'.wiederhergestellt-'+stamp(),b);
      else if(!fs.existsSync(dest))writeNew(dest,b);
    }
    try{await reconcile();}catch{}await backup('nach Wiederherstellung');return {ok:true,previousState:old,summary:prepared.summary};
  }
  // Baut die Datei, ohne etwas abzulegen. Der Download der neuen Ansicht (report-file) und die Ablage (exportReport) nutzen dasselbe.
  async function buildReport(kind,period) {
    if(!['month','annual','csv'].includes(kind))fail('Unbekannter Export.');
    if(kind==='month'&&!/^(20\d{2})-(0[1-9]|1[0-2])$/.test(period))fail('Ungültiger Berichtsmonat.');
    if(kind!=='month'&&(!/^20\d{2}$/.test(period)||Number(period)>Number(berlinDate().slice(0,4))+1||Number(period)<2020))fail('Ungültiges Berichtsjahr.');
    const y=period.slice(0,4),rows=(await get('/api/entries')).sort((a,b)=>a.date.localeCompare(b.date));
    let bytes,extension,folder,label;
    if(kind==='csv'){bytes=Buffer.from(annualCsv(period,rows));extension='csv';folder='Jahresabschluss';label='Jahresbuchungen';}
    else {const html=kind==='month'?monthHtml(await get('/api/month-report?month='+period)):annualHtml(period,rows,await get('/api/annual-preparation?year='+period));bytes=await renderPdf(html,tempRoot);extension='pdf';folder=kind==='month'?'Berichte':'Jahresabschluss';label=kind==='month'?'Monatsbericht':'Jahresuebersicht';}
    return {y,rows,bytes,extension,folder,label};
  }
  async function exportReport(kind,period) {
    const {y,rows,bytes,extension,folder,label}=await buildReport(kind,period);structure(y);
    const missingEntries=rows.filter(x=>x.date.startsWith(period)&&x.classification!=='private'&&!x.file_name).map(x=>({id:x.id,date:x.date,description:x.description,amount:x.amount,type:x.type,category:x.category}));const file=path.join(archiveRoot,y,folder,period+'_'+label+'_'+stamp()+'.'+extension);writeNew(file,bytes);const reconstructions=(await get('/api/invoices')).filter(x=>JSON.parse(x.data).historical&&x.payments.some(p=>p.date.startsWith(period))).map(x=>({id:x.id,number:x.number,customer:JSON.parse(x.data).customer}));return {path:file,name:path.basename(file),missing:missingEntries.length,missingEntries,reconstructions};
  }
  // Jahresarchiv zur Aufbewahrung: am 1. Januar von selbst, angestoßen vom Viertelstunden-Takt in local-server.mjs.
  const yearArchive=createYearArchive({store,archiveRoot,driveRoot,environment,reconcile,backup,buildReport,...(yearArchiveOptions||{})});
  const historical=createHistorical({store,environment,tempRoot,reconcile});
  const incomeTax=createIncomeTax({store,environment,root,worker,tempRoot});
  // KI-Verbrauch: jeder Claude-Aufruf meldet Tokens (auch Zwischenspeicher) und Kosten, angezeigt im KI-Bereich.
  const aiUsage=createAiUsage({store});const meter=(feature,model,usage,opts)=>aiUsage.record(feature,model,usage,opts);
  const receiptAi=createReceiptAi({store,worker,origin,root,reconcile,meter,...(receiptAiOptions||{})});
  // Sammelaufträge (halber Preis) für Nicht-Eiliges; abgeschickt und abgeholt alle 15 Minuten in periodic.
  const aiBatch=createAiBatch({store,apiKey:()=>receiptAi.apiKey(),meter,...(aiBatchOptions||{})});
  const stage=createStage({store,...(stageOptions||{})});
  const assist=createAssist({store,apiKey:()=>receiptAi.apiKey(),meter,prefilterStage:stage,...(assistOptions||{})});
  // Abgleich Beleg ↔ Abbuchung ↔ Buchung: läuft nach jedem Bankabruf, nach jedem neuen Beleg und nach dem Buchen von Hand.
  const matcher=createMatcher({store,receiptAi,reconcile,...(matchOptions||{})});
  receiptAi.setHooks({unmatched:()=>matcher.run(),changed:()=>matcher.schedule()});
  const bank=createBank({store,worker,origin,environment,reconcile,backup,source:bankSource,learnedRule:t=>assist.learnedRule(t),beforeSuggest:()=>matcher.run(),changed:()=>matcher.schedule(),meter,...(bankOptions||{})});
  // Finanzen (dritter Arbeitsbereich): liest die Kontoumsätze nur. Jede abgerufene Mail wird nebenbei auf Abo-Hinweise geprüft.
  const finance=createFinance({store,apiKey:()=>receiptAi.apiKey(),invoices:()=>bank.openInvoices(),meter,batch:aiBatch,...(financeOptions||{})});
  // Fragen an Klarbuch: dieselben Umsätze und dieselbe Steuerrechnung, die auch die Bildschirme zeigen.
  const ask=createAsk({store,worker,origin,receiptAi,meter,transactions:()=>finance.transactions(),incomeTax:request=>incomeTax.route(request),...(askOptions||{})});
  const liveCopy=createLiveCopy({store,environment,source:liveSource,archiveRoot,driveRoot,backup,reconcile,workDir:tempRoot,...(liveCopyOptions||{})});
  const mailReceipts=createMailReceipts({store,receiptAi,renderPdf,workDir:tempRoot,environment,prefilter:mail=>assist.mailPrefilter(mail),observe:mail=>finance.mailSignal(mail),...(mailOptions||{})});
  const incomeOverview=createIncomeOverview({root,environment,store,archiveRoot,tempRoot,exportReport});
  async function route(request) {
    const crmResult=await crm.route(request);if(crmResult)return crmResult;
    const contractResult=await contracts.route(request);if(contractResult)return contractResult;
    const u=new URL(request.url),p=u.pathname,m=request.method;
    if(m==='GET'&&['/crm.js','/crm.css','/invoice-list.js','/invoice-list.css','/invoice-editor.js','/invoice-editor.css','/workspace-ui.js','/workspace-ui.css','/settings.js','/settings.css'].includes(p)){
      return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});
    }
    if(p==='/contract-sync.js'&&m==='GET')return new Response(fs.readFileSync(path.join(root,'contract-sync.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});
    const onlineResult=await online.route(request);if(onlineResult)return onlineResult;
    const overview=await incomeOverview.route(request);if(overview)return overview;
    const tax=await incomeTax.route(request);if(tax)return tax;
    const receipts=await receiptAi.route(request);if(receipts)return receipts;
    if(m==='GET'&&(p==='/bank.js'||p==='/bank.css'))return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});
    const bankResult=await bank.route(request);if(bankResult)return bankResult;
    const mailResult=await mailReceipts.route(request);if(mailResult)return mailResult;
    const askResult=await ask.route(request);if(askResult)return askResult;
    if(m==='GET'&&(p==='/ai-assist.js'||p==='/ai-assist.css'))return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});
    const assistResult=await assist.route(request);if(assistResult)return assistResult;
    const usageResult=await aiUsage.route(request);if(usageResult)return usageResult;
    const stageResult=await stage.route(request);if(stageResult)return stageResult;
    if(m==='GET'&&p==='/live-copy.js')return new Response(fs.readFileSync(path.join(root,'live-copy.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});
    const liveCopyResult=await liveCopy.route(request);if(liveCopyResult)return liveCopyResult;
    // Designsystem 2: Logo, Schriften (Geist) und App-Symbole aus brand/. Nur Dateien, die dort wirklich liegen.
    if(m==='GET'&&/^\/brand\/(?:(?:logo|fonts)\/)?[\w.@-]+$/.test(p)){const file=path.join(root,p.slice(1)),type={svg:'image/svg+xml',png:'image/png',woff2:'font/woff2',webmanifest:'application/manifest+json'}[p.split('.').pop()];if(type&&fs.existsSync(file))return new Response(fs.readFileSync(file),{headers:{'Content-Type':type,'Cache-Control':'public, max-age=86400'}});}
    if(m==='GET'&&['/finance.js','/finance.css','/night.js','/night-ui.js','/night.css','/night-base.css','/light-base.css','/design2.css','/ko.css','/overview2.css','/overview2.js','/bank2.css','/invoice2.css','/invoice-editor2.css','/invoice-pay2.css','/invoice-pay2.js','/receipts2.css','/entries2.css','/entries2.js','/dialogs2.js','/dialogs2.css','/nav2.css','/ask2.js','/ask2.css','/scan2.js','/scan2.css','/datei-ansicht.js','/datei-ansicht.css','/settings2.css','/report2.js','/alte-ansicht.js','/reports2.css','/income-tax2.css','/finance2.css','/crm2.css'].includes(p))return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});
    const financeResult=await finance.route(request);if(financeResult)return financeResult;

    if(p==='/stripe-sandbox.js'&&m==='GET'){return new Response(fs.readFileSync(path.join(root,'stripe-sandbox.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});}
    const draftAction=p.match(/^\/api\/local\/invoices\/([^/]+)\/(delete-draft|restore-draft)$/);
    if(draftAction){
      if(m!=='POST'||request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
      const id=decodeURIComponent(draftAction[1]),row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
      if(!row)fail('Entwurf nicht gefunden.',404);
      if(row.number||row.status!=='draft'||store.sqlite.prepare('SELECT id FROM payments WHERE invoice_id=?').get(id)||settings.list('delivery/outbox/').some(x=>x.invoiceId===id))fail('Ausgestellte oder versendete Rechnungen bleiben erhalten. Bitte „Rechnung stornieren“ verwenden.',409);
      const data=JSON.parse(row.data),remove=draftAction[2]==='delete-draft',input=await request.json();
      if(!!data.draftDeletedAt===remove)return json({ok:true,id,deleted:remove});
      if(input.version!==row.version)fail('Der Entwurf wurde inzwischen verändert. Bitte neu laden.',409);
      if(remove)data.draftDeletedAt=new Date().toISOString();else delete data.draftDeletedAt;
      const after={...row,data:JSON.stringify(data),version:row.version+1};
      store.sqlite.exec('BEGIN');try{
        const change=store.sqlite.prepare('UPDATE invoices SET data=?,version=version+1 WHERE id=? AND version=? AND number IS NULL').run(after.data,id,row.version);if(change.changes!==1)fail('Entwurf inzwischen verändert.',409);
        store.sqlite.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),'invoice',id,remove?'delete_draft':'restore_draft',JSON.stringify(row),JSON.stringify(after),remove?'Unversendeten Entwurf in den Papierkorb verschoben':'Entwurf wiederhergestellt',new Date().toISOString());
        store.sqlite.exec('COMMIT');
      }catch(e){store.sqlite.exec('ROLLBACK');throw e;}
      return json({ok:true,id,deleted:remove});
    }
    const historicalResult=await historical.route(request);if(historicalResult)return historicalResult;
    const linksResult=await paymentLinks.route(request);if(linksResult)return linksResult;
    const pdfResult=await invoicePdf.route(request);if(pdfResult)return pdfResult;
    const deliveryResult=await delivery.route(request);if(deliveryResult)return deliveryResult;
    const ersatzResult=await ersatz.route(request);if(ersatzResult)return ersatzResult;
    if(p==='/historical-invoices.js'&&m==='GET')return new Response(fs.readFileSync(path.join(root,'historical-invoices.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});
    if(p==='/invoice-delivery.js'&&m==='GET'){return new Response(fs.readFileSync(path.join(root,'invoice-delivery.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});}
    if(p.startsWith('/api/local/stripe/'))return stripe.route(request);
    if(p==='/api/local/health'&&m==='GET')return json({app:'klarbuch-local',version:3,environment:environment.id});
    if(p==='/api/local/status'&&m==='GET'){const upload=cloudUpload(driveRoot);return json({...status,...upload,driveError:status.driveError||upload.driveError||null,environment,yearArchive:yearArchive.status(),automations:{paymentConfirmations:settings.list('delivery/outbox/').filter(x=>x.mode==='payment-confirmation'),feeEvidence:settings.list(environment.testing?'stripe-sandbox/evidence/':'stripe-live/evidence/')},archiveRoot,dataRoot:store.dataRoot,driveRoot,backupPolicy:'Nach Änderungen, beim Start und täglich, solange Klarbuch läuft. Bei ausgeschaltetem Mac nach dem nächsten Start.',hasData:tables.slice(0,6).some(t=>store.sqlite.prepare('SELECT COUNT(*) n FROM '+t).get().n),pdfAvailable:fs.existsSync(process.env.KLARBUCH_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')});}
    if(p==='/atelier-theme.js'&&m==='GET')return new Response(fs.readFileSync(path.join(root,'atelier-theme.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=31536000, immutable'}});
    // Bericht als Datei für die neue Ansicht: funktioniert auch am Handy. Schreibt nichts in die Ablage (das macht /api/local/export).
    if(p==='/api/local/report-file'&&m==='GET'){const kind=u.searchParams.get('kind')||'',period=u.searchParams.get('period')||'',{bytes,extension,label}=await buildReport(kind,period);return new Response(bytes,{headers:{'Content-Type':extension==='csv'?'text/csv; charset=utf-8':'application/pdf','Content-Disposition':`${u.searchParams.get('view')==='1'?'inline':'attachment'}; filename="${period}_${label}.${extension}"`,'Cache-Control':'no-store'}});}
    if(p==='/local.js'&&m==='GET')return new Response(fs.readFileSync(path.join(root,'local.js')),{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'}});
    if(p.startsWith('/api/local/')&&m==='POST') {
      if(request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
      if(p==='/api/local/backup'){try{await reconcile({full:true});}catch{}return json(await backup());}
      if(p==='/api/local/retry-archive'){await reconcile({full:true});return json({ok:true});}
      if(p==='/api/local/export'){const {kind,period}=await request.json();return json(await exportReport(kind,String(period)));}
      if(p==='/api/local/open'){const {target}=await request.json(),folder=target==='backups'?path.join(archiveRoot,'Backups'):target==='drive'?driveRoot:target==='archive'?archiveRoot:null;if(!folder)fail('Unbekannter Ablageort.');mkdir(folder);if(process.platform==='linux')return json({ok:true,path:folder});await exec('/usr/bin/open',[folder]);return json({ok:true});}
      if(p==='/api/local/restore/preview'){const f=await request.formData(),file=f.get('file');if(!file?.size||file.size>512*1024*1024)fail('Bitte eine ZIP-Sicherung bis 512 MB wählen.');return json(await prepareRestore(new Uint8Array(await file.arrayBuffer())));}
      if(p==='/api/local/restore/confirm'){const {token}=await request.json();return json(await restore(token));}
      fail('Unbekannte lokale Funktion.',404);
    }
    if(p.startsWith('/invoice/')&&m==='GET') {
      const id=decodeURIComponent(p.split('/')[2]||''),row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
      if(row?.number){await reconcile();return new Response(fs.readFileSync(invoicePdf.current(row)),{headers:{'Content-Type':'application/pdf','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(row.number+'.pdf'),'Cache-Control':'no-store'}});}
    }
    return null;
  }
  let booking=false;
  async function autoBook(payments){
    if(booking)return;const due=(payments||[]).filter(p=>p.state==='ready'&&p.transactionId&&p.chargeId&&(environment.testing?p.testing!==false:p.testing===false)&&settings.get('delivery/auto-book/'+p.invoiceId));if(!due.length)return;
    booking=true;try{const r=await stripe.autoImport(due.map(p=>({transactionId:p.transactionId,invoiceId:p.invoiceId,date:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(p.paidAt?new Date(p.paidAt):new Date())})));status.autoBookError=null;if(r.transactions)settings.audit('stripe','auto-book','import',{transactions:r.transactions,payments:r.payments});}
    catch(e){status.autoBookError='Automatische Stripe-Buchung: '+e.message;}finally{booking=false;}
  }
  const paymentLinks=createPaymentLinks({...paymentLinkOptions,environment,store,worker,origin,beforeCreate:reconcile,onPayments:async payments=>{await autoBook(payments);await delivery.confirmPayments(payments);await contracts.pushPaymentStatus();}});
  const invoicePdf=createInvoicePdf({store,environment,archiveRoot,tempRoot,originalPath:issuedPath,reconcile,backup});
  const delivery=createDelivery({...deliveryOptions,store,worker,environment,origin,archiveRoot,reconcile,pdfPath:invoicePdf.current,paymentStatement:invoicePdf.statement,backup,paymentLinks});
  const ersatz=createErsatzImport({store,backup});
  delivery.recover();
  try{const shrunk=migrateStoredLogos(store);if(shrunk.length)console.log('Klarbuch: Logos verkleinert:',JSON.stringify(shrunk));}catch(e){console.error('Logo-Verkleinerung:',e.message);}
  const stripe=createStripeSandbox({...stripeOptions,environment,store,worker,beforeImport:()=>backup(environment.testing?'vor Stripe-Sandbox-Import':'vor Stripe-Import'),afterImport:async()=>{await reconcile();await paymentLinks.syncSafe();await backup(environment.testing?'nach Stripe-Sandbox-Import':'nach Stripe-Import');}});
  const online=createOnlineSync({store,environment,origin,reconcile,backup,archiveRoot,driveRoot});
  const contracts=createContractSync({...contractSyncOptions,store,worker,environment,origin,backup,importLead:lead=>crm.importLead(lead),reconcileCrm:()=>crm.reconcileContracts(),autoDeliver:(id,o)=>delivery.autoSend(id,o),localRoute:r=>route(r),notifyOwner:(id,o)=>delivery.notifyOwner(id,o)});
  const crm=createCrm({store,origin,delivery,contracts});
  return {contractSync:contracts.sync,onlineSync:online.background,route,backup,reconcile,structure,mirror,retryDrivePdfs,prepareRequest:delivery.prepareRequest,afterMutation:async()=>{await stripe.retryEvidence();
    // Nach einer Änderung nur aktive Zahlungslinks prüfen (ggf. abschalten). Alle Links samt Zahlungseingängen prüft der
    // Viertelstunden-Abgleich und der Stripe-Lauscher; früher fragte jeder Klick Stripe für jeden alten Link ab.
    await paymentLinks.syncSafe({activeOnly:true});await contracts.pushPaymentStatus();},
    // Schneller Vertrags-Check (20 s) und Viertelstunden-Aufgaben. Bank und Mail haben eigene Zeitpläne (start()).
    contractQuick:contracts.quick,periodic:async()=>{await stripe.retryEvidence();await paymentLinks.syncSafe();await aiBatch.tick().catch(e=>console.error('KI-Sammelauftrag:',e?.status||'',e?.message||e));
      if(lastReconcileKey!==dbKey()||status.archiveError||verifiedDay!==berlinDate()){await reconcile();lastReconcileKey=dbKey();}else await retryDrivePdfs();},
    start:async()=>{bank.start();mailReceipts.start();await matcher.run();await contracts.sync();await online.background();await stripe.retryEvidence();await reconcile();await retryDrivePdfs();await paymentLinks.start();await paymentLinks.syncSafe();},stop:()=>{bank.stop();return paymentLinks.stop();},bank,mailReceipts,matcher,assist,receiptAi,ask,aiUsage,aiBatch,yearArchive,
    // Beim Öffnen der App: Mails und Bank einmal frisch ansehen (jeweils mit Mindestabstand, siehe dort).
    refresh:()=>({mail:mailReceipts.refresh()?'gestartet':'frisch oder aus',bank:bank.refresh()}),getStatus:()=>status,needsBackup(){const r=revision();return status.lastBackup?.revision!==r&&pendingBackupRevision!==r;},backupIdle:()=>backupWriting,saveError(e){status.backupError=e.message;save();}};
}
