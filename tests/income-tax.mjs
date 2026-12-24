import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {incomeTax2026,solidarity2026,hardship,calculateTax,validateTaxInput,defaults,MONTH_FIELDS} from '../server/tax/income-tax.ts';
import {createIncomeTax} from '../server/tax/income-tax-route.ts';import {createStore} from '../server/store/storage.ts';import worker from '../server/app/worker.ts';import {foreignServices} from '../server/tax/foreign-services.ts';

// Statutory 2026 formula fixtures calculated independently with decimal arithmetic.
for(const [zve,expected] of [[0,0],[12348,0],[12349,0],[17799,1034],[17800,1035],[20000,1570],[30000,4217],[40000,7209],[69878,18213],[69879,18213],[277825,105550],[277826,105551]])assert.equal(incomeTax2026(zve*100),expected*100);
assert.equal(incomeTax2026(2000099),157000);assert.equal(incomeTax2026(8000000),2246400);assert.equal(solidarity2026(2246400),25156);assert.equal(solidarity2026(2035000),0);assert.equal(solidarity2026(2035100),11);assert.equal(solidarity2026(4000000),220000);
assert.equal(hardship(41000,true),41000);assert.equal(hardship(60000,true),22000);assert.equal(hardship(82000,true),0);assert.equal(hardship(40000,false),0);
const business={preliminaryResult:300000,income:300000,operatingExpense:0,depreciation:0,pending:[],unassigned:[]};
const complete=()=>{const d=defaults();d.businessComplete=true;d.months=d.months.map(m=>({...m,state:'actual',...Object.fromEntries(MONTH_FIELDS.map(k=>[k,0])),gross:250000,pension:23250,health:20000,care:4500,unemployment:3250,miniGross:30000}));return d;};
let d=complete(),r=calculateTax(d,business,{month:10});assert.equal(r.scenarios.length,2);assert.equal(r.complete,true);assert.equal(r.scenarios[0].wages,3000000);assert.equal(r.scenarios[1].wages,3360000);assert(r.scenarios[1].withBusiness.total>r.scenarios[0].withBusiness.total);assert.equal(r.scenarios[0].retirement,279000);assert.equal(r.scenarios[0].basicHealth,230400);assert.equal(r.scenarios[0].healthDeduction,284400);
d.minijobTaxation='flat';d.months[0].miniWageTax=5000;r=calculateTax(d,business);assert.equal(r.scenarios[0].paid.incomeTax,0);assert(r.warnings.some(w=>w.includes('nicht anrechenbar')));
d=complete();d.months[0].state='planned';d.months[0].wageTax=10000;r=calculateTax(d,business);assert.equal(r.scenarios[0].paid.incomeTax,0);assert.equal(r.scenarios[0].expectedPaid.incomeTax,10000);
d.advanceIncomeTax=15000;d.savedReserve=10000;r=calculateTax(d,business);assert.equal(r.scenarios[0].paid.incomeTax,15000);assert.equal(r.scenarios[0].reserve,Math.max(0,r.scenarios[0].owed-10000));
// Homeoffice-Pauschale und anteilige Telefon-/Internetkosten senken den Gewinn; die Pauschale ist auf 1.260 € gedeckelt.
d=complete();d.homeOfficeDays=50;d.sharedMonthly=4000;d.sharedPercent=50;d.sharedMonths=6;r=calculateTax(d,business);assert.deepEqual(r.allowances,{homeOffice:30000,shared:12000,total:42000});assert.equal(r.profit,300000-42000);assert.equal(r.profitBeforeAllowances,300000);
d.homeOfficeDays=210;d.sharedMonthly=0;assert.equal(calculateTax(d,business).allowances.homeOffice,126000);d.homeOfficeDays=211;assert.throws(()=>calculateTax(d,business));d=complete();delete d.homeOfficeDays;assert.equal(calculateTax(d,business).allowances.total,0);
// Homeoffice-Tage als Liste: gleiche Tage zählen einmal, die Liste ersetzt eine kleinere Zahl, falsche Tage werden abgelehnt.
d=complete();d.homeOfficeDays=1;d.homeOfficeDates=['2026-11-03','2026-10-01','2026-10-01'];assert.equal(calculateTax(d,business).allowances.homeOffice,1200);d.homeOfficeDays=44;assert.equal(calculateTax(d,business).allowances.homeOffice,26400);assert.deepEqual(validateTaxInput(d).homeOfficeDates,['2026-10-01','2026-11-03']);
for(const bad of [['2027-01-01'],['2026-02-30'],['x'],'2026-01-01']){assert.throws(()=>validateTaxInput({...d,homeOfficeDates:bad}));}d=complete();delete d.homeOfficeDates;assert.deepEqual(validateTaxInput(d).homeOfficeDates,[]);
d=complete();d.plannedExpense=500000;r=calculateTax(d,business);assert.equal(r.profit,-200000);assert(r.scenarios[0].additionalBusinessTax<=0);
assert.equal(calculateTax(defaults(),business).complete,false);d=complete();d.months[0].gross=null;assert.equal(calculateTax(d,business).complete,false);
assert.throws(()=>calculateTax({...complete(),year:2025},business),/ab 2026/);
// Jahreswechsel: 2027 rechnet mit den Werten 2026 (Tarif 2027 noch nicht beschlossen) und sagt das.
{const d26=complete(),d27={...complete(),year:2027},a=calculateTax(d26,business,{month:12}),b=calculateTax(d27,business,{month:12});assert.equal(b.year,2027);assert.equal(b.tariffYear,2026);assert.equal(b.provisional,true);assert(b.warnings[0].includes('noch nicht beschlossen'));assert.equal(a.provisional,false);assert.deepEqual(b.scenarios.map(x=>x.owed),a.scenarios.map(x=>x.owed));
 assert.equal(calculateTax(d27,business,{now:new Date('2026-12-10T12:00:00Z')}).scenarios[0].remainingMonths,12);assert.equal(calculateTax(d26,business,{now:new Date('2027-01-05T12:00:00Z')}).scenarios[0].remainingMonths,1);}assert.throws(()=>calculateTax({...complete(),plannedIncome:-1},business),/Geldbeträge/);
d=complete();d.months[0].state='none';assert.throws(()=>calculateTax(d,business),/ohne Einkommen/);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-tax-check-')),root=path.resolve(import.meta.dirname,'..');const store=createStore(root,temp+'/data');
try{
 const service=createIncomeTax({store,environment:{testing:true},root,worker}),req=(method,input,origin='http://127.0.0.1:8789',p='/api/local/income-tax')=>new Request('http://127.0.0.1:8789'+p+'?year=2026',{method,headers:{Origin:origin,'Content-Type':'application/json'},...(input?{body:JSON.stringify(input)}:{})});
 // § 13b: ausländische Anbieter mit und ohne Beleg, private Kategorien und andere Jahre zählen nicht.
 {const db=store.sqlite,add=(id,date,description,amount,note='',category='Software & Abos')=>db.prepare("INSERT INTO entries (id,date,type,description,category,amount,classification,note,archived,created,version) VALUES (?,?,'expense',?,?,?,'operating',?,0,'x',1)").run(id,date,description,category,amount,note);
  add('f1','2026-05-01','Tailscale VPN',449);add('f2','2026-06-01','Claude Abo',1714,'21,42 €, davon 80 % geschäftlich');add('f3','2025-06-01','Adobe',1000);add('f4','2026-06-02','IONOS Domain',150);
  assert.deepEqual(foreignServices(db,2026),[{vendor:'Anthropic (Claude)',gross:2142,count:1,status:'unknown'},{vendor:'Tailscale',gross:449,count:1,status:'unknown'}]);
  // Rechnung ohne Steuer zählt als „ohne“, eine PayPal-Zahlungsbestätigung sagt nichts aus.
  const fake={prepare:q=>/FROM receipt_drafts/.test(q)?{all:()=>[{entry_id:'f1',file_name:'Beleg für Ihre Zahlung an Tailscale.pdf',extraction:'{"vat":0}'},{entry_id:'f2',file_name:'Invoice-1.pdf',extraction:'{"vat":0}'}]}:/sqlite_master/.test(q)?{get:()=>1}:db.prepare(q)};
  assert.deepEqual(foreignServices(fake,2026).map(x=>x.status),['none','unknown']);db.prepare("DELETE FROM entries WHERE id LIKE 'f_'").run();}
 let initial=await (await service.route(req('GET'))).json();assert.equal(initial.input.version,0);assert.equal(store.read().entries.length,0);
 await service.route(req('POST',complete(),undefined,'/api/local/income-tax/calculate'));assert.equal(store.read().settings.length,0);
 await assert.rejects(()=>service.route(req('POST',complete(),'http://evil.invalid')),/akzeptiert/);
 const mainService=createIncomeTax({store,environment:{testing:false},root,worker});assert.deepEqual(await(await mainService.route(req('GET'))).json(),await(await service.route(req('GET'))).json());
 let saved=await (await service.route(req('POST',complete()))).json();assert.equal(saved.input.version,1);assert.equal(store.read().entries.length,0);assert.equal(store.read().invoices.length,0);assert.equal(store.read().audit_events.length,1);
 await assert.rejects(()=>service.route(req('POST',complete())),/inzwischen/);assert.equal((await (await service.route(req('GET'))).json()).input.version,1);
 {const get=p=>service.route(new Request('http://127.0.0.1:8789'+p)).then(r=>r.json());
  const y27=await get('/api/local/income-tax?year=2027');assert.equal(y27.input.year,2027);assert.equal(y27.input.version,0);assert.equal(y27.carriedFrom,2026);assert.equal(y27.input.months[0].state,'planned');assert.equal(y27.input.months[0].gross,250000);assert.equal(y27.result.provisional,true);
  const jan=await get('/api/local/income-tax/reserve?month=2027-01');assert.equal(jan.month,'2027-01');assert.equal(jan.year,2027);assert.equal(jan.carried,true);assert(jan.rate>0);
  const dec=await get('/api/local/income-tax/reserve?month=2026-12');assert.equal(dec.year,2026);assert.equal(dec.carried,false);
  await assert.rejects(()=>service.route(new Request('http://127.0.0.1:8789/api/local/income-tax/reserve?month=2025-12')),/ab 2026/);
  await assert.rejects(()=>service.route(new Request('http://127.0.0.1:8789/api/local/income-tax/reserve?month=2027-13')),/Ungültiger Monat/);
  const s27=await (await service.route(new Request('http://127.0.0.1:8789/api/local/income-tax?year=2027',{method:'POST',headers:{Origin:'http://127.0.0.1:8789','Content-Type':'application/json'},body:JSON.stringify(y27.input)}))).json();assert.equal(s27.input.version,1);
  await assert.rejects(()=>service.route(new Request('http://127.0.0.1:8789/api/local/income-tax?year=2027',{method:'POST',headers:{Origin:'http://127.0.0.1:8789','Content-Type':'application/json'},body:JSON.stringify({...complete(),version:1})})),/Steuerjahr passt nicht/);
  assert.equal((await get('/api/local/income-tax?year=2027')).carriedFrom,null);
  store.sqlite.prepare("DELETE FROM settings WHERE key='income-tax/2027'").run();store.sqlite.prepare("DELETE FROM audit_events WHERE entity_id='income-tax/2027'").run();}
 store.close();const restarted=createStore(root,temp+'/data');assert.equal(JSON.parse(restarted.sqlite.prepare("SELECT value FROM settings WHERE key='income-tax/2026'").get().value).version,1);restarted.close();
 console.log('PASS: 2026 tariff fixtures/boundaries, Soli, hardship, insurance limits, income/minijob scenarios, actual vs planned credits, losses, missing values, validation, conflict/origin/main guards, non-mutating preview, audited persistence/restart.');
}finally{try{store.close();}catch{}fs.rmSync(temp,{recursive:true,force:true});}
