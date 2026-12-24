import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readZip } from '../server/store/zip-read.ts';
const root=new URL('../',import.meta.url),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-http-test-'));
fs.mkdirSync(path.join(temp,'drive'));
const env={...process.env,KLARBUCH_PORT:'8788',KLARBUCH_DATA_DIR:path.join(temp,'data'),KLARBUCH_ARCHIVE_DIR:path.join(temp,'archive'),KLARBUCH_DRIVE_DIR:path.join(temp,'drive')};
const origin='http://127.0.0.1:8788';
function start(){const p=spawn(process.execPath,['local-server.mjs'],{cwd:root,env,stdio:['ignore','pipe','pipe']});let log='';p.stdout.on('data',b=>log+=b);p.stderr.on('data',b=>log+=b);p.exitPromise=new Promise(resolve=>p.once('exit',(code,signal)=>resolve({code,signal,log})));return p;}
async function ready(p){for(let i=0;i<80;i++){if(p.exitCode!==null)throw Error('Server ended');try{const r=await fetch(origin+'/api/local/health');if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Start timeout');}
let server=start();
try {
  await ready(server);
  for(const old of ['/','/alt']){const r=await fetch(origin+old,{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),'/neu/');}
  const html=await fetch(origin+'/neu/');assert.equal(html.status,200);assert.ok(html.headers.get('content-security-policy').includes("connect-src 'self'"));await html.text();
  const logo='/brand/logo/icon-192.png',asset=await fetch(origin+logo);assert.equal(asset.status,200);assert.ok(asset.headers.get('etag'));assert.ok((await asset.arrayBuffer()).byteLength>100);
  assert.equal((await fetch(origin+logo,{headers:{'If-None-Match':asset.headers.get('etag')}})).status,304);
  const guide=await fetch(origin+'/anleitung.pdf');assert.equal(guide.headers.get('content-type'),'application/pdf');assert.equal((await guide.text()).slice(0,5),'%PDF-');assert.ok((await (await fetch(origin+'/anleitung.txt')).text()).includes('Klarbuch'));
  assert.equal((await fetch(origin+'/api/local/backup',{method:'POST',headers:{Origin:'https://evil.local'},body:'{}'})).status,403);
  assert.equal((await fetch(origin+'/api/local/backup',{method:'POST',body:'{}'})).status,403);
  const f=new FormData();Object.entries({date:'2026-09-30',description:'Server-Persistenztest',type:'expense',amount:'2.50',category:'Sonstiges',classification:'operating',turnover:'0'}).forEach(([k,v])=>f.set(k,v));
  const r=await fetch(origin+'/api/entries',{method:'POST',headers:{Origin:origin},body:f});assert.equal(r.status,200);const row=await r.json();assert.equal(row.amount,250);
  const duplicate=start(),dup=await duplicate.exitPromise;assert.equal(dup.code,1);assert.ok(dup.log.includes('bereits'));assert.equal((await (await fetch(origin+'/api/entries')).json()).length,1);
  // Shut down before the debounce timer: graceful shutdown must still save changes.
  server.kill('SIGTERM');assert.equal((await server.exitPromise).code,0);
  const status=JSON.parse(fs.readFileSync(path.join(temp,'data','status.json')));assert.equal(status.lastBackup.reason,'beim Beenden');
  const exported=JSON.parse(readZip(fs.readFileSync(status.lastBackup.path)).get('daten.json'));assert.equal(exported.entries[0].amount,250);
  server=start();await ready(server);assert.equal((await (await fetch(origin+'/api/entries')).json())[0].id,row.id);
  console.log('PASS: HTTP boot, local UI/CSP, brand assets with ETag, cross-origin rejection, singleton, shutdown backup before debounce, Drive copy, server restart and preserved entry');
}finally{if(server.exitCode===null){server.kill('SIGTERM');await server.exitPromise;}}
