// @ts-nocheck
import { owner } from '../app/owner.ts';
export function validateRange(from,to){
 const valid=x=>/^20\d{2}-\d{2}-\d{2}$/.test(x||'')&&!Number.isNaN(Date.parse(x+'T12:00:00Z'))&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;
 if(!valid(from)||!valid(to)||from>to)throw Error('Bitte einen gültigen Zeitraum eingeben; „Von“ muss vor oder gleich „Bis“ liegen.');
}
export function incomeOverview({entries,invoices=[],payments=[],source={}},from,to){
 validateRange(from,to);
 const imported=new Map((source.payments||[]).map(p=>[p.entryId,p])),customers=new Map((source.customers||[]).map(c=>[c.id,c])),invoiceMap=new Map(invoices.map(i=>[i.id,i])),links=new Map(payments.map(p=>[p.entry_id,p]));
 const rows=entries.filter(e=>!e.archived&&e.type==='income'&&e.classification!=='private'&&e.date>=from&&e.date<=to).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)).map(e=>{
  const p=imported.get(e.id),c=customers.get(p?.customerId==='angelika-tip'?'angelika':p?.customerId),payment=links.get(e.id),inv=invoiceMap.get(payment?.invoice_id),d=inv?JSON.parse(inv.data):null;
  let customer=c?.customer||d?.customer||'Nicht hinterlegt',service=c?.area||d?.items?.map(x=>x.description).filter(Boolean).join('; ')||e.description,serviceDate=c?.serviceDate||d?.serviceDate||'',kind=d?.kind==='advance'?'Anzahlung':payment?.kind==='refund'?'Rückzahlung':'Zahlung',reference=p?.bookRef||inv?.number||'',method=p?.method||'Nicht hinterlegt';
  if(c?.area==='Hochzeit'){service='Hochzeitsfotografie';kind=Number(p.amount)===Number(c.contractTotal)*.25?'Anzahlung':'Restzahlung';if(p.customerId==='angelika-tip'&&/Trinkgeld/.test(e.description))kind='Trinkgeld';}
  if(p?.customerId==='necla-shooting'&&e.note.includes('Paarshooting')){service='Paarshooting';serviceDate='';}
  if(p?.customerId==='reha'&&e.note.includes('Originalrechnung Nr. 2 vom 25.07.2026')){service='Videodreh inkl. Schnitt für Social-Media-Werbung; Anfahrt';serviceDate='2026-07-24';reference+=' · Rechnung 2';}
  if(inv)reference=inv.number+(p?.bookRef?' · '+p.bookRef:'');
  return {id:e.id,date:e.date,customer,service,serviceDate,kind,method,reference,amount:e.amount};
 });
 return {from,to,rows,count:rows.length,total:rows.reduce((s,r)=>s+r.amount,0)};
}
export function overviewCsv(report){
 const date=x=>x?x.slice(8,10)+'.'+x.slice(5,7)+'.'+x.slice(0,4):'Nicht hinterlegt';
 const safe=value=>{let s=String(value??'');if(/^\s*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 const lines=[['Einnahmenübersicht',date(report.from)+' bis '+date(report.to)],['Tatsächlich erhaltene betriebliche Zahlungen; Anzahlungen enthalten. Einnahmen sind nicht gleich Gewinn.'],[],['Zahlungsdatum','Kunde','Leistung','Leistungsdatum','Zahlungsart','Zahlungsweg','Referenz','Betrag EUR'],...report.rows.map(r=>[date(r.date),r.customer,r.service,date(r.serviceDate),r.kind,r.method,r.reference,(r.amount/100).toFixed(2).replace('.',',')]),['Gesamtsumme','','','','','','',(report.total/100).toFixed(2).replace('.',',')]];
 return '\ufeff'+lines.map(row=>row.map(safe).join(';')).join('\r\n')+'\r\n';
}
export function overviewHtml(report){
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=x=>x?x.slice(8,10)+'.'+x.slice(5,7)+'.'+x.slice(0,4):'Nicht hinterlegt';
 const eur=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
 return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Einnahmenübersicht - ${owner.name}</title><style>
 @page{size:A4;margin:18mm 15mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#242424;line-height:1.45;margin:0}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px}p{margin:5px 0}.period{font-size:13px}.intro{color:#555;margin:14px 0 20px}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}th,td{padding:10px 7px;border-bottom:1px solid #dedede;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f2f2f2;font-size:9px}thead{display:table-header-group}tr{break-inside:avoid}th:nth-child(1){width:17%}th:nth-child(2){width:27%}th:nth-child(3){width:40%}th:nth-child(4){width:16%}.amount{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}small{display:block;color:#626262;font-size:9px;margin-top:3px}.total{display:flex;justify-content:space-between;gap:20px;border-top:2px solid #333;margin-top:20px;padding-top:12px;font-size:14px;font-weight:bold;break-inside:avoid}
 </style></head><body><h1>${owner.businessName}</h1><p>${owner.name}</p><h2>Einnahmenübersicht</h2><p class="period">Einnahmen vom ${date(report.from)} bis ${date(report.to)}</p><p class="intro">${report.count} Zahlung${report.count===1?'':'en'}. Aufgeführt nach Zahlungsdatum.</p><table><thead><tr><th>Zahlungseingang</th><th>Kunde</th><th>Leistung</th><th class="amount">Betrag</th></tr></thead><tbody>${report.rows.map(r=>`<tr><td>${date(r.date)}<small>${esc(r.method)}</small></td><td>${esc(r.customer)}</td><td>${esc(r.service)}<small>${esc(r.kind)}${r.serviceDate?' · Leistung am '+date(r.serviceDate):''}</small></td><td class="amount">${eur(r.amount)}</td></tr>`).join('')||'<tr><td colspan="4">Keine Einnahmen im ausgewählten Zeitraum.</td></tr>'}</tbody></table><div class="total"><span>Gesamteinnahmen</span><span>${eur(report.total)}</span></div></body></html>`;
}
