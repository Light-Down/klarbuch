// Excel-Export der ELSTER-Hilfe (.xlsx, ohne Fremdbibliothek): Jedes Feld lässt sich in Excel über die
// Gliederung (+/− am linken Rand) aufklappen, bis zur einzelnen Buchung. Zeigt Jahressumme, geschäftlichen
// Anteil in Prozent und den Anteil jedes Postens am Feld.
window.klarbuchTaxXlsx=(()=>{
 const enc=new TextEncoder();
 const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
 const crc32=b=>{let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
 // ZIP ohne Kompression (Methode 0). Reicht für ein paar hundert KB XML und braucht keine Bibliothek.
 function zip(files){const parts=[],central=[];let off=0;
  for(const [name,text] of files){const n=enc.encode(name),d=enc.encode(text),c=crc32(d);
   const h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint32(14,c,true);h.setUint32(18,d.length,true);h.setUint32(22,d.length,true);h.setUint16(26,n.length,true);
   const e=new DataView(new ArrayBuffer(46));e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint16(8,0x800,true);e.setUint32(16,c,true);e.setUint32(20,d.length,true);e.setUint32(24,d.length,true);e.setUint16(28,n.length,true);e.setUint32(42,off,true);
   parts.push(new Uint8Array(h.buffer),n,d);central.push(new Uint8Array(e.buffer),n);off+=30+n.length+d.length;}
  const size=central.reduce((a,b)=>a+b.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,size,true);end.setUint32(16,off,true);
  return new Blob([...parts,...central,new Uint8Array(end.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});}
 const x=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
 const col=i=>String.fromCharCode(65+i);
 // Stile: 0 normal, 1 fett, 2 Euro, 3 Euro fett, 4 Prozent, 5 Kopf (fett, grün hinterlegt), 6 Abschnitt (fett, hell), 7 Euro Abschnitt, 8 Prozent fett, 9 grau klein
 const STYLE={text:0,bold:1,eur:2,eurBold:3,pct:4,head:5,section:6,eurSection:7,pctBold:8,muted:9};
 const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="0.0\\ %"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF6B6B6B"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF315B48"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7EFEA"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="10"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="1" applyNumberFormat="1" applyFont="1"/><xf fontId="3" applyFont="1"><alignment wrapText="0"/></xf></cellXfs></styleSheet>`;
 // rows: [{cells:[value|{v,s}], level, hidden, collapsed, style}] — Zahlen werden als Zahl geschrieben, Text als Inline-Text.
 function sheet(rows,widths){let out='',r=0;const max=Math.max(0,...rows.map(z=>z.level||0));
  for(const row of rows){r++;const a=[`r="${r}"`];if(row.level)a.push(`outlineLevel="${row.level}"`);if(row.hidden)a.push('hidden="1"');if(row.collapsed)a.push('collapsed="1"');
   out+=`<row ${a.join(' ')}>`+row.cells.map((c,i)=>{if(c==null||c==='')return '';const v=typeof c==='object'?c.v:c,s=typeof c==='object'&&c.s!=null?c.s:(row.style??0);if(v==null||v==='')return '';const ref=col(i)+r;
    return typeof v==='number'&&Number.isFinite(v)?`<c r="${ref}" s="${s}"><v>${v}</v></c>`:`<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;}).join('')+'</row>';}
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><outlinePr summaryBelow="0"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"${max?` outlineLevelRow="${max}"`:''}/><cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${out}</sheetData></worksheet>`;}
 function workbook(sheets){const files=[
  ['[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
  ['_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${x(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
  ['xl/styles.xml',styles],...sheets.map((s,i)=>['xl/worksheets/sheet'+(i+1)+'.xml',sheet(s.rows,s.widths)])];
  return zip(files);}
 const eur=c=>c==null?null:Math.round(c)/100,ratio=(a,b)=>b?a/b:null,de=d=>String(d||'').split('-').reverse().join('.');
 // Gesamtbetrag und Anteil einer Buchung: Bei anteilig gebuchten Kosten steht im Hinweis „… 42,98 €, davon 20 % geschäftlich“.
 function shareOf(note,amount){const m=String(note||'').match(/([\d.]+,\d{2}) €, davon (\d{1,3}) % geschäftlich/);if(m){const gross=Math.round(Number(m[1].replace(/\./g,'').replace(',','.'))*100);return {gross,share:Number(m[2])};}return {gross:amount,share:100};}
 const vendor=d=>String(d||'Ohne Beschreibung').split(' · ')[0].trim()||'Ohne Beschreibung';
 // model: {year, groups:[{form,lead,items:[{line,field,amount,entry,hint,sum,details:[{kind:'booking',date,description,category,amount,note}|{kind:'calc',label,calc,gross,share,amount}]}]}], expenses:[booking mit field...]}
 function build(model){const H=STYLE;
  const head={cells:['Formular','Feld / Posten','Datum','Gesamtbetrag','Geschäftlich','Angesetzt','Anteil am Feld','Hinweis'],style:H.head};
  const rows=[head];
  for(const g of model.groups){rows.push({cells:[g.form,'','','','','','',g.lead],style:H.section,level:0});
   for(const it of g.items){const det=it.details||[];
    rows.push({cells:['',{v:(it.line?'Zeile '+it.line+': ':'')+it.field,s:it.sum?H.bold:H.text},'','','',{v:eur(it.amount),s:it.sum?H.eurBold:H.eur},'',{v:[it.amount==null?it.entry:'',it.hint].filter(Boolean).join('. '),s:H.muted}],level:1,collapsed:det.length>0});
    if(!det.length)continue;
    // Ebene 2: je Anbieter/Posten mit Jahressumme und Anteil am Feld, Ebene 3: die einzelnen Buchungen.
    const by=new Map();for(const d of det){const k=d.kind==='calc'?d.label:vendor(d.description);if(!by.has(k))by.set(k,[]);by.get(k).push(d);}
    const total=det.reduce((a,d)=>a+d.amount,0);
    for(const [k,list] of [...by].sort((a,b)=>b[1].reduce((s,d)=>s+d.amount,0)-a[1].reduce((s,d)=>s+d.amount,0))){
     const sum=list.reduce((a,d)=>a+d.amount,0),gross=list.reduce((a,d)=>a+(d.kind==='calc'?d.gross:shareOf(d.note,d.amount).gross),0);
     const shares=[...new Set(list.map(d=>d.kind==='calc'?d.share:shareOf(d.note,d.amount).share))];
     const calc=list.length===1&&list[0].kind==='calc'?list[0].calc:list.length+(list.length===1?' Buchung':' Buchungen')+(shares.length===1&&shares[0]<100?', je '+shares[0]+' % geschäftlich':'');
     const many=list.length>1;
     if(!many&&list[0].kind==='booking'){const d=list[0],sh=shareOf(d.note,d.amount);rows.push({cells:['','   '+d.description,de(d.date),{v:eur(sh.gross),s:H.eur},{v:sh.share/100,s:H.pct},{v:eur(d.amount),s:H.eur},{v:ratio(d.amount,total),s:H.pct},{v:[d.category,d.note].filter(Boolean).join(' · '),s:H.muted}],level:2,hidden:true});continue;}
     rows.push({cells:['','   '+k,'',{v:eur(gross),s:H.eur},shares.length===1?{v:shares[0]/100,s:H.pct}:'gemischt',{v:eur(sum),s:H.eur},{v:ratio(sum,total),s:H.pct},calc],level:2,hidden:true,collapsed:many});
     if(!many)continue;
     for(const d of list.sort((a,b)=>String(a.date).localeCompare(String(b.date)))){const s=d.kind==='calc'?{gross:d.gross,share:d.share}:shareOf(d.note,d.amount);
      rows.push({cells:['','      '+(d.kind==='calc'?d.calc:d.description),de(d.date),{v:eur(s.gross),s:H.eur},{v:s.share/100,s:H.pct},{v:eur(d.amount),s:H.eur},{v:ratio(d.amount,total),s:H.pct},{v:[d.category,d.note].filter(Boolean).join(' · '),s:H.muted}],level:3,hidden:true});}}}}
  const fieldFor=list=>[...new Set(list.map(e=>e.field).filter(Boolean))].join(' / ');
  // Blatt 2: Ausgaben nach Kategorie mit Jahressumme und Prozent aller Ausgaben.
  const ex=model.expenses,all=ex.reduce((a,e)=>a+e.amount,0),cats=new Map();for(const e of ex){const k=e.category||'Sonstiges';if(!cats.has(k))cats.set(k,[]);cats.get(k).push(e);}
  const cat=[{cells:['Kategorie','Anbieter / Posten','Buchungen','Summe im Jahr','Anteil an allen Ausgaben','ELSTER-Feld'],style:H.head}];
  for(const [k,list] of [...cats].sort((a,b)=>b[1].reduce((s,e)=>s+e.amount,0)-a[1].reduce((s,e)=>s+e.amount,0))){const sum=list.reduce((a,e)=>a+e.amount,0);
   cat.push({cells:[k,'',list.length,{v:eur(sum),s:H.eurSection},{v:ratio(sum,all),s:H.pctBold},fieldFor(list)],style:H.section,collapsed:true});
   const by=new Map();for(const e of list){const v=vendor(e.description);by.set(v,[...(by.get(v)||[]),e]);}
   for(const [v,l] of [...by].sort((a,b)=>b[1].reduce((s,e)=>s+e.amount,0)-a[1].reduce((s,e)=>s+e.amount,0))){const s=l.reduce((a,e)=>a+e.amount,0);cat.push({cells:['','   '+v,l.length,{v:eur(s),s:H.eur},{v:ratio(s,all),s:H.pct},''],level:1,hidden:true});}}
  cat.push({cells:['Alle Ausgaben','',ex.length,{v:eur(all),s:H.eurBold},{v:all?1:null,s:H.pctBold},''],style:H.bold});
  // Blatt 3: alles, was nur anteilig zählt, plus Pauschalen. Zum schnellen Durchgehen der Prozente.
  const part=[{cells:['Posten','Datum','Gesamtbetrag','Geschäftlich','Angesetzt','Rechnung'],style:H.head}];
  for(const p of model.flat)part.push({cells:[p.label,'',{v:eur(p.gross),s:H.eur},p.share==null?'':{v:p.share/100,s:H.pct},{v:eur(p.amount),s:H.eurBold},p.calc],style:H.bold});
  const mixed=ex.map(e=>({...e,...shareOf(e.note,e.amount)})).filter(e=>e.share<100),mv=new Map();for(const e of mixed){const v=vendor(e.description);mv.set(v,[...(mv.get(v)||[]),e]);}
  for(const [v,l] of mv){const g=l.reduce((a,e)=>a+e.gross,0),s=l.reduce((a,e)=>a+e.amount,0),sh=[...new Set(l.map(e=>e.share))];
   part.push({cells:[v,'',{v:eur(g),s:H.eurSection},sh.length===1?{v:sh[0]/100,s:H.pct}:'gemischt',{v:eur(s),s:H.eurSection},l.length+(l.length===1?' Buchung':' Buchungen')],style:H.section,collapsed:true});
   for(const e of l.sort((a,b)=>a.date.localeCompare(b.date)))part.push({cells:['   '+e.description,de(e.date),{v:eur(e.gross),s:H.eur},{v:e.share/100,s:H.pct},{v:eur(e.amount),s:H.eur},{v:e.note||'',s:H.muted}],level:1,hidden:true});}
  if(part.length===1)part.push({cells:['Keine anteiligen Kosten und keine Pauschalen eingetragen.']});
  part.push({cells:[]},{cells:[{v:'Gebucht ist immer nur der geschäftliche Teil. „Gesamtbetrag“ ist der Betrag laut Beleg oder Konto.',s:H.muted}]});
  rows.push({cells:[]},{cells:['',{v:'Aufklappen: in Excel auf + am linken Rand klicken oder oben links die Gliederungsstufe 2, 3 oder 4 wählen. '+model.footer,s:H.muted}]});
  return workbook([{name:'ELSTER '+model.year,rows,widths:[22,58,12,15,13,14,14,70]},{name:'Ausgaben nach Kategorie',rows:cat,widths:[26,44,11,16,22,48]},{name:'Anteile und Pauschalen',rows:part,widths:[44,12,15,13,14,60]}]);}
 return {build,shareOf};
})();
