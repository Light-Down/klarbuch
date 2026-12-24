// Zugriff über Tailscale: nur mit KLARBUCH_REMOTE_URLS, nur *.ts.net, sonst unverändert nur 127.0.0.1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { remoteAccess } from '../server/app/remote.ts';
const root=new URL('../',import.meta.url),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-remote-test-'));
const port=8796,remoteHost='fuji.beispiel.ts.net:8443',remoteOrigin='https://'+remoteHost;
const base={...process.env,KLARBUCH_PROFILE:'test',KLARBUCH_PORT:String(port),KLARBUCH_DATA_DIR:path.join(temp,'data'),KLARBUCH_ARCHIVE_DIR:path.join(temp,'archive'),KLARBUCH_DRIVE_DIR:'',KLARBUCH_BANK_MIRROR:'0'};
delete base.KLARBUCH_REMOTE_URLS;delete base.KLARBUCH_REMOTE_LOGINS;
function start(extra={}){const p=spawn(process.execPath,['local-server.mjs'],{cwd:root,env:{...base,...extra},stdio:['ignore','pipe','pipe']});let log='';p.stdout.on('data',b=>log+=b);p.stderr.on('data',b=>log+=b);p.exitPromise=new Promise(resolve=>p.once('exit',code=>resolve({code,log})));return p;}
const call=(pathname,{method='GET',headers={},body}={})=>new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port,path:pathname,method,headers},res=>{let text='';res.on('data',b=>text+=b);res.on('end',()=>resolve({status:res.statusCode,text}));});r.on('error',reject);r.end(body);});
async function ready(p){for(let i=0;i<100;i++){if(p.exitCode!==null)throw Error('Server ended: '+(await p.exitPromise).log);try{if((await call('/api/local/health',{headers:{Host:'127.0.0.1:'+port}})).status===200)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Start timeout');}
async function stop(p){p.kill('SIGTERM');await p.exitPromise;}
const profile={environment:{testing:true},port:8789,origin:'http://127.0.0.1:8789',urls:{main:'http://127.0.0.1:8787',test:'http://127.0.0.1:8789',test2:'http://127.0.0.1:8794'}};
try {
  // Konfiguration: nur https unter .ts.net
  const L={KLARBUCH_REMOTE_LOGINS:'mark@example.com'};
  for(const bad of ['{"test":"https://klarbuch.example.com"}','{"test":"http://fuji.beispiel.ts.net"}','{"test":"https://fuji.beispiel.ts.net/pfad"}','{"sonst":"https://fuji.beispiel.ts.net"}','kein json'])assert.throws(()=>remoteAccess(profile,{...L,KLARBUCH_REMOTE_URLS:bad}));
  assert.equal(remoteAccess(profile,{}).enabled,false);
  assert.equal(remoteAccess(profile,{KLARBUCH_REMOTE_URLS:'{"main":"https://fuji.beispiel.ts.net"}'}).enabled,false,'fremde Umgebung: aus, auch ohne Kontoliste');
  // Kontoliste ist Pflicht, sobald die eigene Umgebung eine Adresse hat
  assert.throws(()=>remoteAccess(profile,{KLARBUCH_REMOTE_URLS:'{"test":"'+remoteOrigin+'"}'}),/KLARBUCH_REMOTE_LOGINS/);
  assert.throws(()=>remoteAccess(profile,{KLARBUCH_REMOTE_URLS:'{"test":"'+remoteOrigin+'"}',KLARBUCH_REMOTE_LOGINS:' , '}),/KLARBUCH_REMOTE_LOGINS/);
  const ra=remoteAccess(profile,{...L,KLARBUCH_REMOTE_URLS:'{"test":"'+remoteOrigin+'","main":"https://fuji.beispiel.ts.net"}'});
  assert.equal(ra.rewrite('<a href="http://127.0.0.1:8787">x</a><a href="http://127.0.0.1:8789">y</a><a href="http://127.0.0.1:8794">z</a>'),'<a href="https://fuji.beispiel.ts.net">x</a><a href="'+remoteOrigin+'">y</a><a href="http://127.0.0.1:8794">z</a>');
  // Funnel (Anfrage aus dem Internet) wird immer abgelehnt, auch mit passendem Konto
  assert.equal(ra.accept({host:remoteHost,'tailscale-user-login':'mark@example.com'}),true);
  assert.equal(ra.accept({host:remoteHost,'tailscale-user-login':'mark@example.com','tailscale-funnel-request':'?1'}),false);
  assert.equal(ra.accept({host:remoteHost,'tailscale-user-login':'mark@example.com','tailscale-funnel-request':''}),false);
  assert.equal(ra.accept({host:remoteHost}),false);
  assert.equal(ra.accept({host:'127.0.0.1:8789'}),null);

  // Ohne Einrichtung: fremder Host wird wie bisher abgelehnt
  let server=start();await ready(server);
  assert.equal((await call('/',{headers:{Host:remoteHost}})).status,403);
  await stop(server);

  // Adresse ohne Kontoliste: Server startet nicht
  server=start({KLARBUCH_REMOTE_URLS:JSON.stringify({test:remoteOrigin})});
  const failed=await server.exitPromise;assert.notEqual(failed.code,0);assert.ok(failed.log.includes('KLARBUCH_REMOTE_LOGINS'));

  // Mit Einrichtung: nur das eingetragene Tailscale-Konto, nie über Funnel
  const me={'Tailscale-User-Login':'Mark@example.com'};
  server=start({KLARBUCH_REMOTE_URLS:JSON.stringify({test:remoteOrigin}),...L});await ready(server);
  assert.equal((await call('/',{headers:{Host:remoteHost}})).status,403,'ohne Konto');
  assert.equal((await call('/',{headers:{Host:remoteHost,'Tailscale-User-Login':'jemand@example.com'}})).status,403,'fremdes Konto');
  assert.equal((await call('/',{headers:{Host:remoteHost,...me,'Tailscale-Funnel-Request':'?1'}})).status,403,'Funnel');
  const page=await call('/neu/',{headers:{Host:remoteHost,...me}});assert.equal(page.status,200);
  assert.ok(page.text.includes(remoteOrigin)&&!page.text.includes('http://127.0.0.1:'+port),'Umgebungslink zeigt auf die Tailscale-Adresse');
  const localPage=await call('/neu/',{headers:{Host:'127.0.0.1:'+port}});assert.equal(localPage.status,200);assert.ok(!localPage.text.includes(remoteOrigin));
  assert.equal((await call('/',{headers:{Host:'fremd.beispiel.ts.net:8443',...me}})).status,403);
  assert.equal((await call('/',{headers:{Host:remoteHost,...me,Origin:'https://evil.example'}})).status,403);
  assert.equal((await call('/api/entries',{headers:{Host:remoteHost,...me}})).status,200);
  const form='date=2026-12-10&description=Remote-Test&type=expense&amount=1.00&category=Sonstiges&classification=operating&turnover=0';
  const post=h=>call('/api/entries',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(form),...h},body:form});
  assert.equal((await post({Host:remoteHost,...me})).status,403,'Schreiben ohne Origin bleibt verboten');
  assert.equal((await post({Host:remoteHost,...me,Origin:'http://127.0.0.1:'+port})).status,403,'lokale Origin über die Tailscale-Adresse wird abgelehnt');
  assert.equal((await post({Host:remoteHost,Origin:remoteOrigin})).status,403,'Schreiben ohne Konto');
  assert.equal((await post({Host:remoteHost,...me,Origin:remoteOrigin})).status,200);
  await stop(server);
  console.log('remote-access: OK');
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
