import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { json, fail } from './common.mjs';
import { sha, safeName } from './local-storage.mjs';
import { settingsStore } from './local-secrets.mjs';
import { invoiceHtml } from './invoice-server.mjs';
import { renderPdf, PDF_RENDERER_VERSION } from './local-pdf.mjs';
import {decorateInvoice} from './invoices-v2.mjs';
import {paymentStatementHtml} from './invoice-payment-statement.mjs';

// Cosmetic copies never replace the issued PDF or change invoice/accounting data.
export function createInvoicePdf({store,environment,archiveRoot,tempRoot,originalPath,reconcile,backup}){
  const settings=settingsStore(store),prefix='delivery/pdf-display/';
  const identity=row=>sha(JSON.stringify({number:row.number,kind:row.kind,total:row.total,data:row.data}));
  function rowFor(id){const row=store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);if(!row?.number)fail('Bitte eine ausgestellte Rechnung wählen.');return row;}
  async function statement(input,confirmation=false){
    const raw=rowFor(typeof input==='string'?input:input.id);
    if(raw.status==='cancelled'||raw.kind==='cancellation')fail('Für stornierte Rechnungen wird keine Zahlungsaufforderung erstellt.');
    const row=await decorateInvoice(store.DB,raw);
    const confirmedAdvances=[];
    if(confirmation){
      if(row.kind!=='final'||row.remaining!==0||row.paid_amount<=0)fail('Eine Zahlungsbestätigung ist erst nach vollständiger Zahlung der Schlussrechnung verfügbar.',409);
      const advances=JSON.parse(row.data).advances||[];
      for(const advance of advances){
        const source=rowFor(advance.id),current=await decorateInvoice(store.DB,source);
        if(source.status==='cancelled'||current.direct_paid!==advance.total)fail('Der Zahlungsstand einer verrechneten Anzahlung wurde geändert. Bitte Rechnung prüfen.',409);
        confirmedAdvances.push(...current.payments.map(payment=>({...payment,number:advance.number})));
      }
    }
    const fingerprint=sha(JSON.stringify({statementVersion:confirmation?4:2,identity:identity(raw),version:raw.version,paid:row.paid_amount,remaining:row.remaining,payments:row.payments,...(confirmation?{confirmedAdvances}:{})}));
    const name='payment_statement_'+safeName(row.id)+'_'+fingerprint.slice(0,20)+'.pdf',file=path.join(store.state,'issued',name),meta=file+'.json';let bytes;
    if(fs.existsSync(file)){
      const saved=fs.existsSync(meta)&&JSON.parse(fs.readFileSync(meta,'utf8'));bytes=fs.readFileSync(file);
      if(!saved||saved.fingerprint!==fingerprint||sha(bytes)!==saved.sha256)fail('Die gespeicherte Zahlungsübersicht konnte nicht geprüft werden.');
    }else{
      const created=new Date().toISOString();bytes=await renderPdf(paymentStatementHtml(row,created,confirmation?confirmedAdvances:null),tempRoot);
      fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});fs.writeFileSync(meta,JSON.stringify({fingerprint,sha256:sha(bytes),created,invoiceId:row.id,number:row.number,paid:row.paid_amount,remaining:row.remaining}),{flag:'wx',mode:0o600});
      const dir=path.join(archiveRoot,JSON.parse(row.data).date.slice(0,4),'Rechnungen','Zahlungsuebersichten');fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.copyFileSync(file,path.join(dir,safeName(row.number)+'_'+fingerprint.slice(0,20)+'.pdf'),fs.constants.COPYFILE_EXCL);
      await backup('nach Erstellung einer Zahlungsübersicht');
    }
    return {bytes,filename:(confirmation?'Zahlungsbestaetigung-':'Zahlungsuebersicht-')+row.number+'.pdf',fingerprint,remaining:row.remaining,sha256:sha(bytes)};
  }
  function current(row){
    const record=settings.get(prefix+row.id);if(!record)return originalPath(row);
    if(!/^[a-zA-Z0-9_-]+\.pdf$/.test(record.file)||record.identity!==identity(row))fail('Die PDF-Darstellung stimmt nicht mit der Rechnung überein.');
    const file=path.join(store.state,'issued',record.file);
    if(!fs.existsSync(file)||sha(fs.readFileSync(file))!==record.sha256||sha(fs.readFileSync(originalPath(row)))!==record.originalHash)fail('Die gespeicherte PDF-Darstellung wurde verändert oder fehlt.');
    return file;
  }
  function status(row){const source=originalPath(row),meta=fs.existsSync(source+'.json')?JSON.parse(fs.readFileSync(source+'.json','utf8')):{};const record=settings.get(prefix+row.id);return {corrected:!!record,repairAvailable:!!JSON.parse(row.data).brandSnapshot?.logo&&(record?record.rendererVersion:(meta.rendererVersion||1))<PDF_RENDERER_VERSION,url:'/invoice/'+encodeURIComponent(row.id)};}
  async function repair(row){
    await reconcile();const existing=settings.get(prefix+row.id);if(existing&&existing.rendererVersion>=PDF_RENDERER_VERSION){current(row);return status(row);}
    if(!status(row).repairAvailable)fail('Diese Rechnung benötigt keine Logo-Darstellungskorrektur.');
    await backup('vor PDF-Darstellungskorrektur');
    const bytes=await renderPdf(invoiceHtml(row),tempRoot),file=safeName(row.id)+'_logo_'+randomUUID()+'.pdf';
    const record={invoiceId:row.id,file,identity:identity(row),sha256:sha(bytes),originalHash:sha(fs.readFileSync(originalPath(row))),rendererVersion:PDF_RENDERER_VERSION,created:new Date().toISOString()};
    fs.writeFileSync(path.join(store.state,'issued',file),bytes,{flag:'wx',mode:0o600});
    fs.writeFileSync(path.join(store.state,'issued',file)+'.json',JSON.stringify(record),{flag:'wx',mode:0o600});
    store.sqlite.exec('BEGIN');try{settings.set(prefix+row.id,record);settings.audit('invoice_pdf_display',row.id,'logo_render_fix',record);store.sqlite.exec('COMMIT');}catch(e){store.sqlite.exec('ROLLBACK');throw e;}
    await reconcileCopies();await backup('nach PDF-Darstellungskorrektur');return status(row);
  }
  async function reconcileCopies(){for(const record of settings.list(prefix)){const row=rowFor(record.invoiceId),file=current(row),d=JSON.parse(row.data),dir=path.join(archiveRoot,d.date.slice(0,4),'Rechnungen','Darstellungen');fs.mkdirSync(dir,{recursive:true,mode:0o700});const dest=path.join(dir,safeName(row.number)+'_'+record.file);if(fs.existsSync(dest)){if(sha(fs.readFileSync(dest))!==record.sha256)fail('Die archivierte PDF-Darstellung wurde verändert.');}else fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);}}
  async function route(request){const url=new URL(request.url),balance=url.pathname.match(/^\/api\/local\/invoices\/([^/]+)\/(payment-statement|payment-confirmation)$/);if(balance){if(request.method!=='GET')fail('Bitte die Zahlungsübersicht über die PDF-Aktion öffnen.',405);const result=await statement(decodeURIComponent(balance[1]),balance[2]==='payment-confirmation');return new Response(result.bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+result.filename+'"','Cache-Control':'no-store'}});}const match=url.pathname.match(/^\/api\/local\/invoices\/([^/]+)\/pdf-display$/);if(!match)return null;const row=rowFor(decodeURIComponent(match[1]));if(request.method==='GET')return json(status(row));if(request.method==='POST'){if(request.headers.get('Origin')!==url.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);return json(await repair(row));}fail('Unbekannte PDF-Funktion.',404);}
  return {current,statement,route,reconcileCopies};
}
