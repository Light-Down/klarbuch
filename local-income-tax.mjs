import { currentDb } from './local-storage.mjs';
import fs from 'node:fs';import path from 'node:path';
import {json,fail} from './common.mjs';import {defaults,validateTaxInput,calculateTax,validTaxYear,FIRST_TAX_YEAR,MONTH_FIELDS} from './income-tax-2026.mjs';
import {validatePayrollEvidence} from './payroll-evidence.mjs';import {owner} from './local-owner.mjs';import {foreignServices} from './foreign-services.mjs';
import {buildElster} from './tax-elster.mjs';import {elsterHtml} from './tax-elster-pdf.mjs';import {renderPdf} from './local-pdf.mjs';
export function createIncomeTax({store,environment,root,worker,tempRoot,render=renderPdf}){
 const berlin=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(now).slice(0,7);
 // Neues Steuerjahr ohne gespeicherte Planung: Profil (Minijob, Versicherung, Kirche, Handy/Internet) und den
 // Durchschnitt der abgerechneten Lohnmonate des Vorjahres als „Geplant“ übernehmen. So stimmt die Rücklage
 // schon im Januar ungefähr, bevor die erste Abrechnung des neuen Jahres da ist.
 function carryOver(year,prev){const d=defaults(year);if(!prev)return d;
  for(const k of ['minijobTaxation','insurance','church','sharedMonthly','sharedPercent','employmentExpenses','unionDues'])if(prev[k]!==undefined)d[k]=prev[k];
  const actual=(prev.months||[]).filter(m=>m.state==='actual');
  if(actual.length){const avg=k=>{const v=actual.map(m=>m[k]).filter(x=>x!=null);return v.length?Math.round(v.reduce((a,b)=>a+b,0)/v.length):null;};
   const template=Object.fromEntries([...MONTH_FIELDS,'taxableGross'].map(k=>[k,avg(k)]));if(template.taxableGross!==null&&template.gross!==null&&template.taxableGross>template.gross)template.taxableGross=template.gross;
   d.months=d.months.map(m=>({...m,...template,state:'planned'}));d.carriedFrom=year-1;}
  return d;}
 async function business(year){const r=await worker.fetch(new Request('http://127.0.0.1:8789/api/annual-preparation?year='+year),{DB:store.DB,BUCKET:store.BUCKET});if(!r.ok)fail('Der Geschäftsgewinn konnte nicht geladen werden.',503);return r.json();}
 async function route(request){
  const u=new URL(request.url),p=u.pathname;
  if(!['/income-tax.js','/income-tax.css','/tax-export.js','/api/local/income-tax','/api/local/income-tax/calculate','/api/local/income-tax/reserve','/api/local/income-tax/elster.pdf'].includes(p))return null;
  if(p==='/income-tax.js'||p==='/income-tax.css'||p==='/tax-export.js'){if(request.method!=='GET')fail('Methode nicht erlaubt.',405);return new Response(fs.readFileSync(path.join(root,p.slice(1))),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','Cache-Control':'no-store'}});}
  const db=currentDb(store);
  const evidence=(y=year)=>{const r=db.prepare('SELECT value FROM settings WHERE key=?').get('payroll-evidence/'+y);return r?JSON.parse(r.value):null;};
  const stored=y=>{const row=db.prepare('SELECT value FROM settings WHERE key=?').get('income-tax/'+y);return row?JSON.parse(row.value):null;};
  // Rücklage: Jahr ergibt sich aus dem Monat (Standard: aktueller Monat in Berlin), ohne festes Jahr.
  const month=p==='/api/local/income-tax/reserve'?(u.searchParams.get('month')||berlin()):null;
  if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))fail('Ungültiger Monat.');
  const year=month?Number(month.slice(0,4)):Number(u.searchParams.get('year')||berlin().slice(0,4));
  // Vorjahr vor dem ersten Steuerjahr: nur die eingelesenen Abrechnungen zur Ansicht (liegen beim Folgejahr).
  if(year===FIRST_TAX_YEAR-1&&p==='/api/local/income-tax'&&request.method==='GET')return json({payrollEvidence:evidence(FIRST_TAX_YEAR)});
  if(!validTaxYear(year))fail('Steuerrechnungen gibt es ab '+FIRST_TAX_YEAR+'.');
  const read=()=>stored(year)||carryOver(year,stored(year-1));
  const annotate=(input,result,source=evidence())=>{const missing=(source?.minijob||[]).filter(r=>r.period.startsWith(year+'-')&&!(input.months[Number(r.period.slice(5))-1].miniGross>0));if(missing.length){result.complete=false;result.warnings.push('Für '+missing.length+' belegte Minijob-Auszahlungen fehlt noch das Brutto. Diese Kontoeingänge werden noch nicht als steuerpflichtiges Einkommen mitgerechnet.');}return result;};
  // Vorschläge für „Bis Jahresende anpassen“: offene Rechnungen und Abos, die im Rest des Jahres noch kommen.
  const suggestions=(now=new Date())=>{
   const open=db.prepare("SELECT i.number,i.total,i.data,COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id=i.id),0) paid FROM invoices i WHERE i.status IN ('open','partial','overdue','issued') AND i.number IS NOT NULL").all()
    .map(r=>{let c='';try{c=JSON.parse(r.data).customer||''}catch{}return {number:r.number,customer:c,open:Math.max(0,r.total-r.paid)};}).filter(r=>r.open>0);
   const [cy,cm]=berlin(now).split('-').map(Number),month=year<cy?13:year>cy?1:cm;
   const rows=db.prepare("SELECT date,amount,description FROM entries WHERE archived=0 AND type='expense' AND date LIKE ? AND COALESCE(classification,'operating')='operating' ORDER BY date").all(year+'-%');
   const by=new Map();for(const r of rows){const k=r.description;if(!by.has(k))by.set(k,[]);by.get(k).push(r);}
   const recurring=[];for(const [description,list] of by){const months=new Set(list.map(r=>Number(r.date.slice(5,7))));if(months.size<3)continue;
    const perMonth=Math.round([...months].slice(-3).reduce((s,m)=>s+list.filter(r=>Number(r.date.slice(5,7))===m).reduce((a,r)=>a+r.amount,0),0)/Math.min(3,months.size));
    const left=[];for(let m=month;m<=12;m++)if(!months.has(m))left.push(m);if(left.length)recurring.push({description,perMonth,months:left,amount:perMonth*left.length});}
   return {openInvoices:open,income:open.reduce((s,r)=>s+r.open,0),recurring,expense:recurring.reduce((s,r)=>s+r.amount,0)};
  };
  // ELSTER-Hilfe zum selben Stand wie das Ergebnis. Nur laufende Betriebsbuchungen, wie in der Jahresvorbereitung.
  const elster=(input,result)=>{const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   const rows=db.prepare("SELECT date,type,description,category,amount,note,file_key,classification FROM entries WHERE archived=0 AND classification IN ('operating','asset') AND date LIKE ? ORDER BY date,created").all(year+'-%');
   const january=db.prepare("SELECT date,type,description,category,amount,note FROM entries WHERE archived=0 AND classification='operating' AND date BETWEEN ? AND ?").all((year+1)+'-01-01',(year+1)+'-01-10');
   return buildElster({input,result,january,entries:rows.filter(r=>r.classification==='operating'),purchases:rows.filter(r=>r.classification==='asset'&&r.type==='expense'),assets:result.business.assets||[],foreign:foreignServices(db,year),taxNotes:owner.taxNotes,today});};
  // PDF zum gespeicherten Stand.
  if(p==='/api/local/income-tax/elster.pdf'){if(request.method!=='GET')fail('Methode nicht erlaubt.',405);
   const input=validateTaxInput(read()),result=annotate(input,calculateTax(input,await business(year)));
   return new Response(await render(elsterHtml(elster(input,result)),tempRoot),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="ELSTER-Ausfuellhilfe-${year}.pdf"`,'Cache-Control':'no-store'}});}
  // Steuerrücklage laufend: Satz = zusätzliche Steuer auf die nächsten 1.000 € Gewinn (Grenzsteuersatz inkl. Soli/Kirche).
  // Bei unklarer Minijob-Versteuerung zählt das vorsichtigere Szenario. Gilt für jede neue Einnahme.
  if(p==='/api/local/income-tax/reserve'&&request.method==='GET'){
   const input=validateTaxInput(read()),biz=await business(year),base=calculateTax(input,biz),more=calculateTax({...input,plannedIncome:input.plannedIncome+100000},biz);
   const rows=base.scenarios.map(sc=>{const m=more.scenarios.find(x=>x.id===sc.id)||sc;return {id:sc.id,rate:Math.max(0,(m.withBusiness.total-sc.withBusiness.total)/100000),reserve:sc.reserve,monthlyReserve:sc.monthlyReserve,owed:sc.owed};});
   const pickRow=rows.reduce((a,b)=>b.rate>a.rate||(b.rate===a.rate&&b.reserve>a.reserve)?b:a);
   const rate=Math.ceil(pickRow.rate*100)/100;
   const pay=db.prepare("SELECT id,date,description,amount FROM entries WHERE archived=0 AND type='income' AND COALESCE(classification,'operating')='operating' AND date LIKE ? ORDER BY date DESC,created DESC").all(month+'-%').map(r=>({...r,reserve:Math.round(r.amount*rate)}));
   const income=pay.reduce((a,r)=>a+r.amount,0);
   return json({month,year,provisional:base.provisional,carried:!stored(year),rate,scenario:pickRow.id,uncertain:rows.length>1&&new Set(rows.map(r=>Math.round(r.rate*100))).size>1,monthIncome:income,monthReserve:Math.round(income*rate),payments:pay,stillOpen:pickRow.reserve,monthlyReserve:pickRow.monthlyReserve,owed:pickRow.owed,complete:base.complete});
  }
  if(p==='/api/local/income-tax'&&request.method==='GET'){const input=validateTaxInput(read()),result=annotate(input,calculateTax(input,await business(year)));return json({taxNotes:owner.taxNotes,foreignServices:foreignServices(db,year),input,result,elster:elster(input,result),payrollEvidence:evidence(),suggestions:suggestions(),carriedFrom:stored(year)?null:(read().carriedFrom||null)});}
  if(request.method!=='POST')fail('Methode nicht erlaubt.',405);
  if(request.headers.get('Origin')!==u.origin)fail('Die Anfrage wurde nicht akzeptiert.',403);
  let input,importedEvidence;try{const raw=await request.json();input=validateTaxInput(raw);if(input.year!==year)fail('Das Steuerjahr passt nicht zur Anfrage.');if(raw.payrollEvidence!==undefined){if(p.endsWith('/calculate'))fail('Nachweise nur zusammen mit einer gespeicherten Planung übernehmen.');importedEvidence=validatePayrollEvidence(raw.payrollEvidence);}}catch(e){fail(e.message);}
  const result=annotate(input,calculateTax(input,await business(year)),importedEvidence??evidence());
  if(p.endsWith('/calculate'))return json({input,result,elster:elster(input,result)});
  const old=read();delete old.carriedFrom;if(input.version!==old.version)fail('Die Steuerplanung wurde inzwischen geändert. Bitte neu laden.',409);
  input.version++;db.exec('BEGIN');try{
   db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('income-tax/'+year,JSON.stringify(input));
   db.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),'settings','income-tax/'+year,'income_tax_update',JSON.stringify(old),JSON.stringify(input),'Persönliche Jahresplanung; keine betrieblichen Buchungen.',new Date().toISOString());
   if(importedEvidence){const previous=evidence();db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('payroll-evidence/'+year,JSON.stringify(importedEvidence));db.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),'settings','payroll-evidence/'+year,'payroll_import',previous?JSON.stringify(previous):null,JSON.stringify(importedEvidence),'Gehaltsabrechnungen und Minijob-Kontoeingänge; Netto nicht als Brutto angesetzt.',new Date().toISOString());}
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return json({input,result,elster:elster(input,result),payrollEvidence:evidence()});
 }
 return {route};
}
