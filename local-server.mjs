// Private local application; deliberately listens only on the loopback address.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from './dist/server/index.js';
import { createStore, berlinDate } from './local-storage.mjs';
import { createServices } from './local-services.mjs';
import { resolveEnvironment, decorateEnvironment } from './local-environments.mjs';
import { requestLimit } from './local-ersatz.mjs';
import { remoteAccess } from './local-remote.mjs';
import { liveSource } from './local-live-copy.mjs';
import { createHash } from 'node:crypto';
import { owner, ownerText } from './local-owner.mjs';
import { createNeu, isNeu } from './local-neu.mjs';
import { isAsk } from './local-ask.mjs';
import { fromNewView, isPureRead, readBeside } from './local-lesen.mjs';
import { packJson } from './local-packen.mjs';
const themeVersion=()=>{try{return createHash('sha256').update(fs.readFileSync(new URL('./atelier-theme.js',import.meta.url))).digest('hex').slice(0,12);}catch{return '0';}};
process.umask(0o077);
const root=path.dirname(fileURLToPath(import.meta.url));
const configFile=path.join(root,'local-config.json');
const config=fs.existsSync(configFile)?JSON.parse(fs.readFileSync(configFile,'utf8')):{};
const profile=resolveEnvironment(root,config);
const {dataRoot,archiveRoot,driveRoot,port,origin,environment}=profile;
const remote=remoteAccess(profile);
const neu=createNeu({root,profile});
// Ersatzbetrieb: Auf dem Mac startet die Buchhaltung nur, wenn der Abgleich eine aktuelle Fuji-Kopie
// bereitgelegt hat (ersatz-bereit.json) und die Gerätekennung M gesetzt ist. Sonst wie bisher abbrechen.
let ersatz=null;
if(process.platform==='darwin'&&!environment.testing&&fs.existsSync(path.join(dataRoot,'fuji-live'))){
  const marker=path.join(dataRoot,'ersatz-bereit.json');
  if(process.env.KLARBUCH_NODE!=='M'||!fs.existsSync(marker)){
    console.error('Die Buchhaltung läuft auf dem Fuji. Bitte den Klarbuch-SSH-Tunnel prüfen.');
    process.exit(1);
  }
  ersatz=JSON.parse(fs.readFileSync(marker,'utf8'));
  console.log('Ersatzbetrieb auf dem Mac, Fuji-Stand vom '+ersatz.at);
}
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ersatzBanner=()=>ersatz?'<div role="status" style="position:sticky;top:0;z-index:9999;background:#7a2e0e;color:#fff;padding:10px 16px;font:600 14px/1.4 system-ui,sans-serif;text-align:center">Ersatzbetrieb auf dem Mac: Der Fuji ist nicht erreichbar. Stand vom '+esc(ersatz.at)+'. Neue Rechnungen bekommen M-Nummern und gehen automatisch an den Fuji, sobald er wieder da ist.</div>':'';
// Nur die Buchhaltung fragt die Bank ab. Testumgebung 1 (Port 8789) übernimmt die Umsätze lesend aus der Buchhaltung:
// mit eigenen Standard-Daten automatisch (abschaltbar mit KLARBUCH_BANK_MIRROR=0), mit eigenem KLARBUCH_DATA_DIR
// (z. B. Testumgebung auf dem Fuji) nur, wenn ausdrücklich KLARBUCH_BANK_MIRROR=1 gesetzt ist.
// Alle anderen Testumgebungen haben keinen Bankabruf.
const bankMirror=process.env.KLARBUCH_BANK_MIRROR==='1'||(!process.env.KLARBUCH_DATA_DIR&&process.env.KLARBUCH_BANK_MIRROR!=='0');
const bankSource=!environment.testing?'bank':(port===8789&&bankMirror?{mirror:profile.urls.main}:'off');
let store,services,dirty=false,closing=false,timer,lastRefresh=0,queue=Promise.resolve();
const enqueue=fn=>{const task=queue.then(fn);queue=task.catch(e=>console.error('Klarbuch:',e.message));return task;};
// Nach einer Anfrage wird nur gesichert, wenn sich der Datenstand wirklich geändert hat (nicht bei jeder Frage an die KI oder jedem Knopfdruck).
const scheduleBackup=()=>{dirty=true;clearTimeout(timer);timer=setTimeout(()=>enqueue(async()=>{try{if(services.needsBackup())await services.backup('automatisch nach Änderungen',{detach:true});dirty=false;}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}}),10000);timer.unref();};
const server=http.createServer(async(incoming,outgoing)=>{
  try {
    if(closing){outgoing.writeHead(503);outgoing.end('Klarbuch wird beendet.');return;}
    // Ausnahme: Rückkehr von der Bank (Weiterleitung über die eigene Website), nur GET und nur mit passendem state.
    const bankReturn=(incoming.method==='GET'||incoming.method==='HEAD')&&/^\/bank\/rueckkehr(\?|$)/.test(incoming.url||'');
    // Zugriff über Tailscale (nur wenn eingerichtet): wird geprüft und danach wie eine lokale Anfrage behandelt.
    const viaRemote=remote.accept(incoming.headers);
    if(viaRemote===false){outgoing.writeHead(403);outgoing.end('Die Anfrage wurde nicht akzeptiert.');return;}
    if(incoming.headers.host!==`127.0.0.1:${port}`||(incoming.headers.origin&&incoming.headers.origin!==origin)||(incoming.headers['sec-fetch-site']==='cross-site'&&!bankReturn)) {outgoing.writeHead(403);outgoing.end('Bitte die lokale Adresse 127.0.0.1 verwenden.');return;}
    const method=incoming.method||'GET',url=new URL(incoming.url,origin);
    if(!['GET','HEAD'].includes(method)&&incoming.headers.origin!==origin&&!(url.pathname==='/api/local/stripe/webhook'&&method==='POST')){outgoing.writeHead(403);outgoing.end('Die Anfrage wurde nicht akzeptiert.');return;}
    const limit=url.pathname==='/api/local/restore/preview'?512*1024*1024:requestLimit(url.pathname,15*1024*1024);
    let size=0;const chunks=[];
    for await(const chunk of incoming){size+=chunk.length;if(size>limit){outgoing.writeHead(413);outgoing.end('Anfrage zu groß.');return;}chunks.push(chunk);}
    const headers=new Headers();for(const [k,v]of Object.entries(incoming.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);
    const request=new Request(url,{method,headers,body:['GET','HEAD'].includes(method)?undefined:Buffer.concat(chunks)});
    // Feste Dateien (CSS, JS, Schriften, Bilder) warten nicht in der Schlange hinter Sicherungen, Abgleichen oder Versand:
    // Sie lesen nur Dateien. Am Handy lädt die Seite rund 50 davon, früher jede einzeln hinter der Schlange.
    // Die neue Oberfläche (/neu) besteht nur aus festen Dateien und geht denselben Weg.
    const neuView=isNeu(method,url.pathname);
    // Bewusst nur vorläufig (302, nicht gemerkt): So lässt sich die Hauptadresse jederzeit wieder umstellen.
    if(url.pathname==='/'&&['GET','HEAD'].includes(method)){outgoing.writeHead(302,{Location:'/neu/','Cache-Control':'no-store'});outgoing.end();return;}
    const staticAsset=!neuView&&['GET','HEAD'].includes(method)&&/^\/(?!api\/)[\w./-]+\.(?:css|js|woff2?|ttf|otf|png|svg|ico|webp|jpe?g)$/.test(url.pathname);
    const handle=async()=>{
      // „Jetzt aktualisieren“: ruft die Oberfläche beim Öffnen auf. Mails und Bank starten im Hintergrund, die übrigen
      // Abgleiche (Verträge, Stripe, Ablage) laufen danach einmal, höchstens alle 5 Minuten.
      if(url.pathname==='/api/local/refresh'&&method==='POST'){const out=services.refresh();if(Date.now()-lastRefresh>=5*60*1000){lastRefresh=Date.now();out.abgleich='gestartet';setTimeout(()=>enqueue(async()=>{try{await services.start();if(services.needsBackup())scheduleBackup();}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}}),0).unref();}else out.abgleich='frisch';return new Response(JSON.stringify(out),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});}
      const local=await services.route(request);if(local){if(method==='POST'&&local.ok&&url.pathname!=='/api/local/income-tax/calculate'&&!isAsk(method,url.pathname))scheduleBackup();return local;}
      // Die alte Ansicht wohnt unter /alt, die Hauptadresse öffnet die neue.
      const oldPage=url.pathname==='/alt';
      let result=await worker.fetch(oldPage?new Request(new URL('/',url),{headers}):await services.prepareRequest(request),{DB:store.DB,BUCKET:store.BUCKET});
      if(oldPage&&result.ok){let html=decorateEnvironment(await result.text(),profile);if(viaRemote)html=remote.rewrite(html);html=html.replace(/<body([^>]*)>/,m=>m+ersatzBanner()).replace('</head>','<link rel="stylesheet" href="/crm.css"><link rel="stylesheet" href="/invoice-list.css"><link rel="stylesheet" href="/invoice-editor.css"><link rel="stylesheet" href="/workspace-ui.css"><link rel="stylesheet" href="/settings.css"><link rel="stylesheet" href="/receipt-ai.css"><link rel="stylesheet" href="/bank.css"><link rel="stylesheet" href="/ai-assist.css"><link rel="stylesheet" href="/finance.css"><link rel="stylesheet" href="/night-base.css"><link rel="stylesheet" href="/light-base.css"><link rel="stylesheet" href="/night.css"><link rel="stylesheet" href="/design2.css"><link rel="stylesheet" href="/ko.css"><link rel="stylesheet" href="/overview2.css"><link rel="stylesheet" href="/bank2.css"><link rel="stylesheet" href="/invoice2.css"><link rel="stylesheet" href="/invoice-editor2.css"><link rel="stylesheet" href="/invoice-pay2.css"><link rel="stylesheet" href="/receipts2.css"><link rel="stylesheet" href="/entries2.css"><link rel="stylesheet" href="/crm2.css"><link rel="stylesheet" href="/finance2.css"><link rel="stylesheet" href="/income-tax2.css"><link rel="stylesheet" href="/reports2.css"><link rel="stylesheet" href="/settings2.css"><link rel="stylesheet" href="/ask2.css"><link rel="stylesheet" href="/nav2.css"><link rel="stylesheet" href="/dialogs2.css"><link rel="stylesheet" href="/scan2.css"><link rel="stylesheet" href="/datei-ansicht.css"><script src="/night.js"></script></head>').replace('</body>','<script src="/local.js"></script><script src="/atelier-theme.js?v='+themeVersion()+'"></script><script src="/contract-sync.js"></script>'+'<script src="/stripe-sandbox.js"></script><script src="/invoice-delivery.js"></script><script src="/historical-invoices.js"></script>'+(environment.testing?'<script src="/online-sync.js"></script>':'')+'<script src="/settings.js"></script><script src="/income-tax.js"></script><script src="/receipt-ai.js"></script><script src="/receipts-page.js"></script><script src="/bank.js"></script><script src="/ai-assist.js"></script><script src="/income-overview.js"></script><script src="/crm.js"></script><script src="/invoice-list.js"></script><script src="/invoice-editor.js"></script><script src="/workspace-ui.js"></script><script src="/finance.js"></script><script src="/night-ui.js"></script><script src="/overview2.js"></script><script src="/invoice-pay2.js"></script><script src="/entries2.js"></script><script src="/dialogs2.js"></script><script src="/ask2.js"></script><script src="/scan2.js"></script><script src="/datei-ansicht.js"></script><script src="/report2.js"></script><script src="/alte-ansicht.js"></script>'+(environment.testing?'<script src="/live-copy.js"></script>':'')+'</body>');if(environment.testing)html=html.replace('<title>Klarbuch · Dein Steuerüberblick</title>','<title>Klarbuch · '+environment.label+'</title>');return new Response(html,{headers:result.headers});}
      if(!['GET','HEAD'].includes(method)&&result.ok){scheduleBackup();try{await services.reconcile();await services.afterMutation();}catch(e){console.error('Archivierung:',e.message);}}
      return result;
    };
    // „Frag Klarbuch“ liest nur und wartet lange auf Claude: neben der Schlange, sonst stünde solange das Speichern still.
    let response=neuView?neu(url.pathname,{rewrite:viaRemote?remote.rewrite:undefined,banner:ersatzBanner(),headers:incoming.headers}):staticAsset||isAsk(method,url.pathname)?await handle():isPureRead(method,url.pathname,incoming.headers)?await readBeside({store,handle,enqueue}):await enqueue(handle);
    if(!neuView&&owner.texts.length&&response.body&&/text\/html|javascript/.test(response.headers.get('content-type')||'')){const headers=new Headers(response.headers);headers.delete('content-length');response=new Response(ownerText(await response.text()),{status:response.status,headers});}
    // Feste Dateien: Browser darf sie behalten und fragt nur kurz nach, ob sie sich geändert haben (ETag → 304, ohne Inhalt).
    if(staticAsset&&response.ok&&response.body){const bytes=Buffer.from(await response.arrayBuffer()),tag='"'+createHash('sha1').update(bytes).digest('base64url')+'"',headers=new Headers(response.headers);headers.set('ETag',tag);headers.set('Cache-Control','no-cache');headers.delete('content-length');response=incoming.headers['if-none-match']===tag?new Response(null,{status:304,headers}):new Response(bytes,{status:200,headers});}
    // Daten für die neue Oberfläche gepackt, für die alte unverändert.
    if(!neuView&&fromNewView(incoming.headers))response=await packJson(response,incoming.headers['accept-encoding']);
    // Die Belegerkennung in der neuen Ansicht ist WebAssembly. Das erlaubt nur diese, kein eval() für Skripte.
    outgoing.writeHead(response.status,{...Object.fromEntries(response.headers),'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self'"+(neuView?" 'wasm-unsafe-eval'":'')+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'"});
    if(response.body&&method!=='HEAD')await pipeline(Readable.fromWeb(response.body),outgoing);else outgoing.end();
  }catch(e){console.error('Lokaler Server:',e.status?e.message:(e?.stack||String(e)));if(!outgoing.headersSent){outgoing.writeHead(e.status||500,{'Content-Type':'application/json','Cache-Control':'no-store'});outgoing.end(JSON.stringify({error:e.status?e.message:'Lokale Funktion fehlgeschlagen. Bitte die Verbindung und Einstellungen prüfen.'}));}else outgoing.destroy();}
});
server.listen(port,'127.0.0.1',()=>{
  try {store=createStore(root,dataRoot);services=createServices({root,archiveRoot,driveRoot,store,worker,environment,origin,bankSource,liveSource:environment.testing&&(port===8789||process.env.KLARBUCH_LIVE_DATA_DIR)?liveSource():null});services.structure(berlinDate().slice(0,4));
    console.log('Klarbuch lokal: '+origin);console.log('Daten: '+dataRoot);console.log('Ablage: '+archiveRoot);
    enqueue(async()=>{await services.start();try{await services.reconcile();}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}const last=services.getStatus().lastBackup;if(!last||services.needsBackup()||new Date(last.at).toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})!==berlinDate()){try{await services.backup('beim Start');}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}}else if(services.getStatus().driveError)await services.mirror(last.path);});
  }catch(e){console.error(e.message);server.close();process.exitCode=1;}
});
// Leerlauf-Takte: Jede Minute nur der billige Änderungs-Check (und in Testumgebungen der Online-Abgleich).
// Verträge: alle 20 s ein kurzer Blick auf neue Verträge (Kunde wartet auf den Bezahl-Knopf), stündlich der volle Abgleich.
// Viertelstündlich: Stripe-Abgleich (der Stripe-Lauscher meldet Zahlungen sofort), Nachweise, Ablage nur bei Änderungen.
// Bank und Mail haben eigene Zeitpläne; der volle Abgleich läuft außerdem beim Start und beim Öffnen der Oberfläche.
const drivePoll=setInterval(()=>{if(services)enqueue(async()=>{if(environment.testing)await services.onlineSync();if(services.needsBackup())scheduleBackup();});},60000);drivePoll.unref();
const contractPoll=setInterval(()=>{if(services)enqueue(()=>services.contractQuick());},20000);contractPoll.unref();
const contractFull=setInterval(()=>{if(services)enqueue(()=>services.contractSync());},60*60*1000);contractFull.unref();
const stripePoll=setInterval(()=>{if(services)enqueue(async()=>{await services.periodic();if(services.needsBackup())scheduleBackup();});},15*60*1000);stripePoll.unref();
const periodic=setInterval(()=>{if(services)enqueue(async()=>{const last=services.getStatus().lastBackup;if(dirty||!last||services.needsBackup()||new Date(last.at).toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})!==berlinDate()){try{await services.reconcile();await services.backup('automatische Tagessicherung',{detach:true});dirty=false;}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}}else if(services.getStatus().driveError)await services.mirror(last.path);
  // Nach der Tagessicherung: Am 1. Januar entsteht das Archiv des alten Jahres, danach monatlich nur bei Änderungen.
  await services.yearArchive.tick();});},15*60*1000);periodic.unref();
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`Klarbuch läuft bereits oder der Port ${port} ist belegt.`:e.message);clearInterval(periodic);clearInterval(stripePoll);clearInterval(drivePoll);clearInterval(contractPoll);clearInterval(contractFull);services?.stop();store?.close();process.exitCode=1;});
async function shutdown(){if(closing)return;closing=true;clearTimeout(timer);clearInterval(periodic);clearInterval(stripePoll);clearInterval(drivePoll);clearInterval(contractPoll);clearInterval(contractFull);services?.stop();server.close();server.closeIdleConnections();await enqueue(async()=>{if(dirty&&services)try{await services.backup('beim Beenden');}catch(e){console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:',e?.stack||e)}try{await services?.backupIdle?.();}catch{}store?.close();});process.exit(0);}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,shutdown);
