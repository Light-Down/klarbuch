import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveEnvironment } from '../local-environments.mjs';
import { readZip } from '../local-zip.mjs';

const root=new URL('../',import.meta.url),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-environments-'));
const config={archiveRoot:path.join(temp,'archive'),driveRoot:path.join(temp,'drive')};
const main=resolveEnvironment(root.pathname,config,{}),test=resolveEnvironment(root.pathname,config,{KLARBUCH_PROFILE:'test'});
assert.notEqual(main.dataRoot,test.dataRoot);assert.notEqual(main.port,test.port);
assert.equal(test.archiveRoot,path.join(main.archiveRoot,'Testumgebung'));
assert.equal(test.driveRoot,path.join(main.driveRoot,'Testumgebung'));
assert.throws(()=>resolveEnvironment(root.pathname,config,{KLARBUCH_PROFILE:'unknown'}));
const profiles={main:{...main,port:8790,dataRoot:path.join(temp,'main-data')},test:{...test,port:8791,dataRoot:path.join(temp,'test-data')}};
for(const p of Object.values(profiles))p.origin=`http://127.0.0.1:${p.port}`;
const servers={};
function start(id) {
  const p=profiles[id],env={...process.env,KLARBUCH_PROFILE:id,KLARBUCH_PORT:String(p.port),KLARBUCH_DATA_DIR:p.dataRoot,KLARBUCH_ARCHIVE_DIR:p.archiveRoot,KLARBUCH_DRIVE_DIR:p.driveRoot};
  const child=spawn(process.execPath,['local-server.mjs'],{cwd:root,env,stdio:['ignore','pipe','pipe']});let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
  child.done=new Promise(resolve=>child.once('exit',code=>resolve({code,log})));servers[id]=child;return child;
}
async function request(id,endpoint,data) {
  const r=await fetch(profiles[id].origin+endpoint,data?{method:'POST',headers:{Origin:profiles[id].origin,'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
  assert.equal(r.status,200,await r.clone().text());return r.json();
}
async function ready(id) {
  for(let i=0;i<100;i++) {
    if(servers[id].exitCode!==null)throw Error((await servers[id].done).log);
    try {const r=await fetch(profiles[id].origin+'/api/local/health');if(r.ok){assert.equal((await r.json()).environment,id);return;}}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Start timeout: '+id);
}
async function stop(id){if(servers[id]?.exitCode===null){servers[id].kill('SIGTERM');assert.equal((await servers[id].done).code,0);}}
try {
  start('main');start('test');await Promise.all([ready('main'),ready('test')]);
  const pageAssets={};
  for(const id of ['main','test']) {
    assert.deepEqual(await request(id,'/api/entries'),[]);
    const status=await request(id,'/api/local/status');assert.equal(status.hasData,false);assert.equal(status.environment.id,id);
    const html=await (await fetch(profiles[id].origin+'/alt')).text();assert.ok(html.includes(`data-environment="${id}"`));assert.ok(html.includes('aria-label="Umgebung"'));assert.equal((html.match(/class="ico"><svg/g)||[]).length,18);
    assert.equal(html.includes('<script src="/stripe-sandbox.js">'),true);
    // Einstellungen, Leistengruppierung und Rechnungsansichten in beiden Umgebungen; Online-Abrechnung nur im Test.
    for(const asset of ['/settings.js','/settings.css','/workspace-ui.js','/workspace-ui.css','/invoice-list.js','/invoice-editor.js']){assert.ok(html.includes(asset),id+' lädt '+asset);const r=await fetch(profiles[id].origin+asset);assert.equal(r.status,200,asset);await r.arrayBuffer();}
    assert.ok(html.indexOf('/settings.js')<html.indexOf('/workspace-ui.js'));
    assert.equal(html.includes('/online-sync.js'),id==='test');
    // Gleiche Oberfläche in allen Umgebungen: nur Sandbox-Abgleich und „Echte Daten übernehmen“ gibt es allein im Test.
    for(const asset of ['/finance.js','/finance.css','/night.js','/night-ui.js','/night.css','/night-base.css','/light-base.css','/design2.css','/ko.css','/overview2.css','/overview2.js','/bank2.css','/invoice2.css','/invoice-editor2.css','/invoice-pay2.css','/invoice-pay2.js','/receipts2.css','/entries2.css','/entries2.js','/dialogs2.js','/dialogs2.css','/nav2.css','/ask2.js','/ask2.css','/scan2.js','/scan2.css','/datei-ansicht.js','/datei-ansicht.css','/settings2.css','/report2.js','/alte-ansicht.js','/reports2.css','/income-tax2.css','/finance2.css','/crm2.css','/historical-invoices.js']){assert.ok(html.includes(asset),id+' lädt '+asset);const r=await fetch(profiles[id].origin+asset);assert.equal(r.status,200,asset);await r.arrayBuffer();}
    assert.equal(html.includes('/live-copy.js'),id==='test');
    pageAssets[id]=[...html.matchAll(/(?:src|href)="(\/[^"?]+)/g)].map(x=>x[1]).filter(x=>!['/online-sync.js','/live-copy.js'].includes(x));
    assert.ok(!html.includes('${'),'keine unausgewerteten Platzhalter im HTML');
    // Neue Oberfläche: in beiden Umgebungen da, mit denselben Dateien (Browser-Prüfung: tests/neu-browser.mjs).
    const neu=await fetch(profiles[id].origin+'/neu/');assert.equal(neu.status,200,'/neu ist gebaut (npm run build) und in '+id+' erreichbar');
    pageAssets[id].push(...[...(await neu.text()).matchAll(/(?:src|href)="(\/[^"?]+)/g)].map(x=>x[1]));
    if(id==='test')assert.ok(html.includes('<span class="testbadge">Testumgebung</span>'));else assert.ok(!html.includes('class="testbadge"'));
  }
  assert.deepEqual(pageAssets.main,pageAssets.test,'Buchhaltung und Testumgebung laden dieselben Dateien');
  for(const file of ['invoice-list.js','invoice-editor.js','finance.js','night-ui.js','workspace-ui.js'])assert.ok(!/dataset\.environment\s*!==?\s*'test'/.test(fs.readFileSync(new URL(file,root),'utf8')),file+' ist nicht auf die Testumgebung beschränkt');
  // Module tragen sich in die Einstellungen ein, statt eigene Leistenknöpfe anzuhängen.
  for(const file of ['local.js','stripe-sandbox.js','online-sync.js','invoice-delivery.js','historical-invoices.js']){const source=fs.readFileSync(new URL(file,root),'utf8').split('// BEGIN KLARBUCH ATELIER THEME')[0];assert.ok(source.includes('klarbuchSettings'),file+' registriert Einstellungen');assert.ok(!/querySelectorAll\('\.nav,\.navmobile'\)/.test(source),file+' hängt keinen Leistenknopf an');}
  const settings=fs.readFileSync(new URL('settings.js',root),'utf8'),workspace=fs.readFileSync(new URL('workspace-ui.js',root),'utf8');
  assert.ok(settings.includes("'.sidebarbottom'")||settings.includes('aside .sidebarbottom'));assert.ok(settings.includes("dataset.page = 'settings'"));
  assert.ok(!workspace.includes("dataset.environment !== 'test'"),'Leistengruppierung in beiden Umgebungen');
  assert.ok(workspace.includes("['overview', 'invoices', 'entries', 'receipts']")&&workspace.includes("['report', 'month', 'taxes', '*']")&&workspace.includes("'history', 'assets']);"));
  assert.equal((await fetch(profiles.main.origin+'/api/local/stripe/status')).status,200);
  assert.equal((await fetch(profiles.main.origin+'/stripe-sandbox.js')).status,200);
  const before=await request('main','/api/local/backup',{});
  // A browser in one environment cannot mutate the other environment.
  assert.equal((await fetch(profiles.main.origin+'/api/local/backup',{method:'POST',headers:{Origin:profiles.test.origin},body:'{}'})).status,403);
  const f=new FormData();Object.entries({date:'2026-10-01',description:'Nur in der Testumgebung',type:'expense',amount:'7.25',category:'Sonstiges',classification:'operating',turnover:'0'}).forEach(([k,v])=>f.set(k,v));
  const r=await fetch(profiles.test.origin+'/api/entries',{method:'POST',headers:{Origin:profiles.test.origin},body:f});assert.equal(r.status,200);const entry=await r.json();
  assert.deepEqual(await request('main','/api/entries'),[]);
  assert.equal((await request('test','/api/entries'))[0].amount,725);
  const exported=await request('test','/api/local/export',{kind:'csv',period:'2026'});
  const testStatus=await request('test','/api/local/status');assert.equal(testStatus.environment.testing,true);
  assert.ok(fs.readdirSync(path.join(test.archiveRoot,'2026','Jahresabschluss')).includes(exported.name));
  assert.deepEqual(fs.readdirSync(path.join(main.archiveRoot,'2026','Jahresabschluss')),[]);
  fs.mkdirSync(test.driveRoot,{recursive:true}); // Connected Drive Desktop directory is present; outages must not create substitute roots.
  const testBackup=await request('test','/api/local/backup',{});
  const after=await request('main','/api/local/backup',{});assert.equal(after.revision,before.revision);
  const mainZip=readZip(fs.readFileSync(after.path)),testZip=readZip(fs.readFileSync(testBackup.path));
  assert.equal(JSON.parse(mainZip.get('manifest.json')).environment,'main');assert.equal(JSON.parse(testZip.get('manifest.json')).environment,'test');
  assert.deepEqual(JSON.parse(mainZip.get('daten.json')).entries,[]);assert.equal(JSON.parse(testZip.get('daten.json')).entries[0].id,entry.id);
  assert.ok(![...mainZip.keys()].some(x=>x.includes('Testumgebung')));
  assert.ok(fs.existsSync(path.join(main.driveRoot,path.basename(after.path))));assert.ok(fs.existsSync(path.join(test.driveRoot,path.basename(testBackup.path))));
  await stop('test');start('test');await ready('test');assert.equal((await request('test','/api/entries'))[0].id,entry.id);
  assert.deepEqual(await request('main','/api/entries'),[]);
  console.log('PASS: empty separate environments, SVG navigation, settings/workspace UI in both environments, profile identity, cross-origin isolation, test-only entries/exports, separate full backups/Drive copies, unchanged main revision and test persistence after restart');
} finally {await Promise.all([stop('main'),stop('test')]);fs.rmSync(temp,{recursive:true,force:true});}
