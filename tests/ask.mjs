// Frag Klarbuch: Daten gehen kompakt mit, nur über die eigene Seite, ohne Schlüssel kein Aufruf.
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import worker from '../dist/server/index.js';import {createStore,berlinDate} from '../local-storage.mjs';import {createServices} from '../local-services.mjs';
const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-ask-')),origin='http://127.0.0.1:8789',store=createStore(root,path.join(temp,'data')),env={DB:store.DB,BUCKET:store.BUCKET};
const m=new Map(),vault={async get(id){return m.get(id)??null;},async set(id,v){m.set(id,v);}};const seen=[];
const askerFactory=({apiKey,model})=>async input=>{seen.push({apiKey,model,...input});return {answer:'Antwort '+seen.length};};
const services=createServices({root,store,worker,origin,environment:{id:'test',testing:true},archiveRoot:path.join(temp,'archive'),driveRoot:null,paymentLinkOptions:{cliEnabled:false},receiptAiOptions:{vault},askOptions:{askerFactory}});services.structure(berlinDate().slice(0,4));
const req=(body,o=origin)=>new Request(origin+'/api/local/ask',{method:'POST',headers:{...(o?{Origin:o}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)});
const call=async b=>{const r=await services.route(req(b));const v=await r.json();if(r.status!==200)throw Error(v.error);return v;};
try{
 await assert.rejects(()=>call({question:'Wer hat nicht bezahlt?'}),/Schlüssel/);
 await vault.set('anthropic','sk-ant-test');
 await assert.rejects(()=>services.route(req({question:'x'},null)),/akzeptiert/);
 await assert.rejects(()=>call({question:''}),/Frage/);
 const f=new FormData();for(const [k,v] of Object.entries({date:'2026-11-17',type:'expense',category:'Software & Abos',classification:'operating',note:'',description:'Adobe | Foto-Abo',amount:'15.46'}))f.set(k,v);
 assert.equal((await worker.fetch(new Request(origin+'/api/entries',{method:'POST',headers:{Origin:origin},body:f}),env)).status,200);
 const a=await call({question:'Was kostet Adobe?',history:[{q:'Hallo',a:'Hi'},{q:'',a:'leer'}]});assert.equal(a.answer,'Antwort 1');
 const s=seen[0];assert.equal(s.apiKey,'sk-ant-test');assert.equal(s.model,'claude-sonnet-5-5');assert.match(s.context,/2026-11-17 \| Ausgabe \| operating \| Software & Abos \| Adobe \/ Foto-Abo \| 15\.46 \| 100 % \| ohne Beleg/);
 assert.match(s.context,/^Heute: /);assert.deepEqual(s.history,[{q:'Hallo',a:'Hi'}]);
 console.log('Frag Klarbuch: ok');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
