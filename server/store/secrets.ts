// @ts-nocheck
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, sha } from './storage.ts';
import { fail } from '../app/common.ts';
const exec=promisify(execFile);
// Values are write-only through the API. Neither logs nor portable settings contain secrets.
export function secretVault(dataRoot,scope){
  if(process.platform==='linux'){
    const dir=path.join(dataRoot,'private-credentials');
    const file=id=>path.join(dir,sha(JSON.stringify([scope,id]))+'.json');
    return {
      async get(id){
        try{return JSON.parse(fs.readFileSync(file(id),'utf8'));}
        catch(e){if(e.code==='ENOENT')return null;fail('Der lokale Zugangsspeicher ist nicht erreichbar.',503);}
      },
      async set(id,value){
        if(typeof value!=='string'||!value||value.length>8192||value.includes('\0'))fail('Ungültiger Zugang.');
        try{fs.mkdirSync(dir,{recursive:true,mode:0o700});atomicJson(file(id),value);}
        catch{fail('Der Zugang konnte nicht im lokalen Zugangsspeicher gespeichert werden.',503);}
      },
      async remove(id){try{fs.rmSync(file(id),{force:true});}catch{fail('Der Zugang konnte nicht aus dem lokalen Zugangsspeicher gelöscht werden.',503);}}
    };
  }
  const service='de.markolenberg.klarbuch.'+scope+'.'+sha(dataRoot).slice(0,16);
  return {
    async get(id){try{const r=await exec('/usr/bin/security',['find-generic-password','-s',service,'-a',id,'-w'],{maxBuffer:16384});return r.stdout.trimEnd();}catch(e){if(e.code===44)return null;fail('Der Mac-Schlüsselbund ist nicht erreichbar.',503);}},
    async set(id,value){if(typeof value!=='string'||!value||value.length>8192||value.includes('\0'))fail('Ungültiger Zugang.');try{await exec('/usr/bin/security',['add-generic-password','-U','-s',service,'-a',id,'-w',value],{maxBuffer:16384});}catch{fail('Der Zugang konnte nicht im Mac-Schlüsselbund gespeichert werden.',503);}},
    async remove(id){try{await exec('/usr/bin/security',['delete-generic-password','-s',service,'-a',id],{maxBuffer:16384});}catch(e){if(e.code!==44)fail('Der Zugang konnte nicht aus dem Mac-Schlüsselbund gelöscht werden.',503);}}
  };
}
export function settingsStore(store){return {
  get(key){const r=store.sqlite.prepare('SELECT value FROM settings WHERE key=?').get(key);return r?JSON.parse(r.value):null;},
  set(key,value){store.sqlite.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));},
  remove(key){store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(key);},
  list(prefix){return store.sqlite.prepare('SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key').all(prefix+'%').map(r=>({key:r.key,...JSON.parse(r.value)}));},
  audit(entity,id,action,value){store.sqlite.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),entity,id,action,null,JSON.stringify(value),'',new Date().toISOString());}
};}
