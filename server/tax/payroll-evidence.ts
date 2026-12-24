// @ts-nocheck
export function validatePayrollEvidence(value){
 if(!value||value.version!==1||!Array.isArray(value.main)||!Array.isArray(value.minijob)||!Array.isArray(value.files)||value.main.length>120||value.minijob.length>120||value.files.length>120||JSON.stringify(value).length>150000)throw Error('Ungültige Abrechnungsnachweise.');
 const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=999999900;
 for(const r of value.main){if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(r.period)||!['gross','taxableGross','wageTax','churchTax','soli','health','pension','unemployment','care','net','payout'].every(k=>money(r[k]))||r.taxableGross>r.gross||typeof r.file!=='string'||r.file.length>300||!Number.isInteger(r.page)||r.page<1)throw Error('Ungültige Gehaltswerte.');}
 for(const r of value.minijob){if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(r.period)||!/^20\d{2}-\d{2}-\d{2}$/.test(r.date)||!money(r.amount)||typeof r.file!=='string'||r.file.length>300)throw Error('Ungültiger Minijob-Kontonachweis.');}
 for(const f of value.files)if(typeof f.name!=='string'||f.name.length>300||!/^[a-f0-9]{64}$/.test(f.sha256))throw Error('Ungültige Quelldatei.');
 if(new Set(value.main.map(r=>r.period)).size!==value.main.length)throw Error('Doppelte Gehaltsmonate.');
 return {version:1,main:value.main,minijob:value.minijob,files:value.files};
}
