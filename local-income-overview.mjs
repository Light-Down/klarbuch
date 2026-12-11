import fs from 'node:fs';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {json,fail} from './common.mjs';import {incomeOverview,overviewCsv,overviewHtml} from './income-overview.mjs';import {stamp} from './local-storage.mjs';import {renderPdf} from './local-pdf.mjs';
const exec=promisify(execFile);
export function createIncomeOverview({root,environment,store,archiveRoot,tempRoot,exportReport}){
 let saving=false;
 const report=(from,to)=>{const record=store.sqlite.prepare("SELECT value FROM settings WHERE key='customer-import/2026-10-14'").get();try{return incomeOverview({entries:store.sqlite.prepare('SELECT * FROM entries').all(),invoices:store.sqlite.prepare('SELECT * FROM invoices').all(),payments:store.sqlite.prepare('SELECT * FROM payments').all(),source:record?JSON.parse(record.value):{}},from,to);}catch(e){fail(e.message);}};
 return {async route(request){
  const u=new URL(request.url),p=u.pathname,m=request.method;
  if(!['/income-overview.js','/income-overview.css','/api/local/income-overview','/api/local/export-save-as'].includes(p))return null;
  if(p.startsWith('/income-overview.')){if(m!=='GET')fail('Methode nicht erlaubt.',405);return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});}
  if(p==='/api/local/income-overview'){
   if(m!=='GET')fail('Methode nicht erlaubt.',405);const r=report(u.searchParams.get('from'),u.searchParams.get('to'));
   if(u.searchParams.get('format')==='csv')return new Response(overviewCsv(r),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="Einnahmen_${r.from}_${r.to}.csv"`,'Cache-Control':'no-store'}});
   if(u.searchParams.get('format')==='pdf')return new Response(await renderPdf(overviewHtml(r),tempRoot),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="Einnahmen_${r.from}_${r.to}.pdf"`,'Cache-Control':'no-store'}});
   return json(r);
  }
  if(m!=='POST'||request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
  if(saving)fail('Es ist bereits eine Speicherortauswahl geöffnet.',409);
  const d=await request.json();if(!['income','annual','month','csv'].includes(d.kind))fail('Unbekannter Export.');
  saving=true;try{
   let file;
   if(d.kind==='income'){if(d.format&&!['pdf','csv'].includes(d.format))fail('Unbekanntes Dateiformat.');const r=report(d.from,d.to),format=d.format||'pdf';const dir=path.join(archiveRoot,r.to.slice(0,4),'Jahresabschluss');fs.mkdirSync(dir,{recursive:true,mode:0o700});file=path.join(dir,`Einnahmen_${r.from}_${r.to}_${stamp()}.${format}`);fs.writeFileSync(file,format==='pdf'?await renderPdf(overviewHtml(r),tempRoot):overviewCsv(r),{flag:'wx',mode:0o600});}
   else file=(await exportReport(d.kind,String(d.period))).path;
   const bundle=path.join(tempRoot,'Klarbuch Export.app'),contents=path.join(bundle,'Contents'),binary=path.join(contents,'MacOS','SaveExport'),source=path.join(root,'mac','SaveExport.swift');
   fs.mkdirSync(path.dirname(binary),{recursive:true,mode:0o700});
   fs.writeFileSync(path.join(contents,'Info.plist'),'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>de.markolenberg.klarbuch.export</string><key>CFBundleName</key><string>Klarbuch Export</string><key>CFBundleExecutable</key><string>SaveExport</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',{mode:0o600});
   if(!fs.existsSync(binary)||fs.statSync(binary).mtimeMs<fs.statSync(source).mtimeMs)await exec('/usr/bin/swiftc',[source,'-o',binary],{timeout:60000});
   const result=JSON.parse((await exec(binary,[file],{timeout:10*60*1000})).stdout);
   return json({...result,archivePath:file});
  }finally{saving=false;}
 }};
}
