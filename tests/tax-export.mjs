// Excel-Export der ELSTER-Hilfe und feste Regeln vom 10.12.2026 (zwei Tarife, Handy 20 %).
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {readZip} from '../server/store/zip-read.ts';import {obviousSuggestion,planSuggestion} from '../server/bank/bank.ts';import {buildTaxWorkbook,shareOf} from '../web/src/screens/taxes/excel.ts';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const b=(date,description,category,amount,note='')=>({kind:'booking',date,description,category,amount,note});
assert.deepEqual(shareOf('Abbuchung · 1.042,98 €, davon 20 % geschäftlich',20860),{gross:104298,share:20});
assert.deepEqual(shareOf('',500),{gross:500,share:100});
const sw=[b('2026-10-03','Textbot Business · Okt','Software & Abos',1400),b('2026-11-03','Textbot Business · Nov','Software & Abos',1400)];
const blob=buildTaxWorkbook({year:2026,groups:[{form:'Anlage EÜR',lead:'x',items:[{line:51,field:'Laufende EDV-Kosten',amount:2800,hint:'',details:sw},{field:'Tagespauschale',amount:3600,hint:'',details:[{kind:'calc',label:'Homeoffice-Pauschale',calc:'6 Tage × 6 €',gross:3600,share:100,amount:3600}]}]}],expenses:sw.map(e=>({...e,field:'Laufende EDV-Kosten'})),flat:[],footer:''});
const files=readZip(Buffer.from(await blob.arrayBuffer()));
const names=[...files.keys()];for(const n of ['[Content_Types].xml','xl/workbook.xml','xl/styles.xml','xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml'])assert.ok(names.includes(n),n);
const s1=Buffer.from(files.get('xl/worksheets/sheet1.xml')).toString();
assert.match(s1,/outlineLevel="3" hidden="1"/,'Einzelbuchungen eingeklappt');assert.match(s1,/collapsed="1"/);assert.match(s1,/6 Tage × 6 €/);assert.match(s1,/Zeile 51: Laufende EDV-Kosten/);assert.match(Buffer.from(files.get('xl/worksheets/sheet2.xml')).toString(),/Laufende EDV-Kosten/);assert.match(s1,/<v>28<\/v>/,'Jahressumme je Anbieter');
// Textbot: 11 € privat, 14 € geschäftlich, sonst offen lassen
const tx=(amount,party='Textbot',text='TEXTBOT SUBSCR')=>({amount,party,text});
assert.equal(obviousSuggestion(tx(-1100)).kind,'private');
const biz=obviousSuggestion(tx(-1400));assert.equal(biz.kind,'expense');assert.equal(biz.share,100);assert.equal(biz.category,'Software & Abos');
assert.equal(planSuggestion(tx(-2500)),null,'beide zusammen: nachfragen');
assert.equal(planSuggestion(tx(1400)),null);assert.equal(planSuggestion(tx(-1400,'Adobe','CC')),null);
// Handy/Internet: 20 % in Beleg- und Bank-KI
assert.match(fs.readFileSync(path.join(root,'server/receipts/receipt-ai.ts'),'utf8'),/20 für Handy-, Mobilfunk- und Internetverträge/);
assert.doesNotMatch(fs.readFileSync(path.join(root,'server/receipts/receipt-ai.ts'),'utf8'),/50 für Handy/);
console.log('tax-export: ok');
