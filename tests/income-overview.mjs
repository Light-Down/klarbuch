import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {incomeOverview,overviewCsv,overviewHtml,validateRange} from '../server/books/income-overview.ts';import {createIncomeOverview} from '../server/books/income-overview-route.ts';import {createStore} from '../server/store/storage.ts';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-overview-test-')),store=createStore(path.resolve(import.meta.dirname,'..'),path.join(temp,'data')),db=store.sqlite;
try{
 const sample=[{id:'x',date:'2026-03-01',amount:12345,description:'Paarshooting',type:'income',classification:'operating'},{id:'y',date:'2026-04-01',amount:20000,description:'Videodreh',type:'income',classification:'operating'}];
 let r=incomeOverview({entries:sample},'2026-01-01','2026-12-31');assert.equal(r.count,2);assert.equal(r.total,32345);
 assert.equal(incomeOverview({entries:sample},'2026-04-01','2026-04-01').total,20000);assert.equal(incomeOverview({entries:sample},'2027-01-01','2027-12-31').count,0);
 for(const range of [['2026-02-30','2026-03-01'],['2026-10-02','2026-10-01'],['','2026-10-01']])assert.throws(()=>validateRange(...range));
 const fixture=[{id:'a',date:'2026-01-01',amount:12345,description:'=HYPERLINK("x")',type:'income',classification:'operating'},{id:'b',date:'2026-01-01',amount:900,type:'expense'},{id:'c',date:'2026-01-01',amount:900,type:'income',classification:'private'},{id:'d',date:'2026-01-01',amount:900,type:'income',archived:1}];
 r=incomeOverview({entries:fixture},'2026-01-01','2026-01-01');assert.equal(r.total,12345);assert.equal(r.count,1);assert.match(overviewCsv(r),/"'=HYPERLINK/);assert.match(overviewCsv(r),/123,45/);assert.ok(overviewCsv(r).startsWith('\ufeff'));assert.ok(!overviewCsv(r).includes('Beleg'));
 assert.match(overviewHtml(r),/Erika Beispiel Fotografie/);assert.match(overviewHtml(r),/01\.01\.2026/);assert.match(overviewHtml(r),/123,45/);assert.match(overviewHtml({...r,rows:[{...r.rows[0],customer:'<script>x<\/script>'}]}),/&lt;script&gt;x&lt;\/script&gt;/);
 const service=createIncomeOverview({root:path.resolve(import.meta.dirname,'..'),environment:{testing:true},store:{sqlite:db}}),req=(p,opts)=>new Request('http://127.0.0.1:8789'+p,opts);
 const served=await service.route(req('/api/local/income-overview?from=2026-01-01&to=2026-12-31&format=csv'));assert.equal(served.headers.get('Content-Type'),'text/csv; charset=utf-8');assert.match(await served.text(),/Einnahme|Datum/);
 await assert.rejects(()=>service.route(req('/api/local/export-save-as',{method:'POST',headers:{Origin:'http://evil.invalid'},body:'{}'})),/akzeptiert/);
 const main=createIncomeOverview({environment:{testing:false},store:{sqlite:db}});assert.deepEqual(await(await main.route(req('/api/local/income-overview?from=2026-01-01&to=2026-12-31'))).json(),await(await service.route(req('/api/local/income-overview?from=2026-01-01&to=2026-12-31'))).json());
 console.log('PASS: Zeitraumgrenzen, Jahressummen, Zahlungswege/Leistungen, Anzahlungen/Trinkgeld, fehlendes Leistungsdatum, keine privaten/stornierten Buchungen, CSV-Formelschutz, read-only API und Umgebungs-/Origin-Schutz.');
}finally{store.close();fs.rmSync(temp,{recursive:true,force:true});}
