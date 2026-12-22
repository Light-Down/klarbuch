(()=>{
 // Belege mit KI einlesen: Dateien reinwerfen, Claude liest sie aus, Mark prüft und übernimmt.
 // Karten wie auf der Bankkonto-Seite: wer, was, wann, wie viel; ein kurzer Hinweis nur, wenn etwas zu tun ist; eine Hauptaktion.
 const host=document.querySelector('#receipts');if(!host)return;
 const panel=document.createElement('div');panel.className='panel rai';panel.id='receipt-ai';host.prepend(panel);
 let state=null,busy=false,poll=0,saveTimers={};const leaving=new Set(),opened=new Set();
 const api=async(path,body,isForm)=>{const r=await fetch('/api/local/receipt-ai'+path,body?{method:'POST',headers:isForm?{}:{'Content-Type':'application/json'},body:isForm?body:JSON.stringify(body)}:{});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Die KI-Belegerfassung ist gerade nicht erreichbar.');return d;};
 const eur=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format((c||0)/100);
 const money=(c,cur)=>new Intl.NumberFormat('de-DE',{style:'currency',currency:cur||'EUR'}).format((c||0)/100);
 const dateDe=d=>d?d.split('-').reverse().join('.'):'';
 const dayDe=d=>d?d.slice(8,10)+'.'+d.slice(5,7)+'.'+(d.slice(0,4)===String(new Date().getFullYear())?'':d.slice(0,4)):'';
 const open=()=>state.drafts.filter(d=>d.status!=='accepted');
 const bookable=d=>d.status==='ready'&&!d.missing.length;
 // Anbieter kurz: Rechtsform und Länderzusatz weg, Klammerzusatz (z. B. „bunny.net“) bevorzugt.
 const shortVendor=v=>{v=String(v||'').trim();const br=v.match(/\(([^)]+)\)\s*$/);if(br)return br[1];return v.replace(/,?\s*(Ireland|Europe|International|Deutschland)?,?\s*(Limited|Ltd\.?|GmbH|SE|AG|Inc\.?|d\.o\.o\.|S\.?A\.?R\.?L\.?)\.?$/i,'').replace(/,\s*$/,'').trim()||v;};
 const vkey=v=>shortVendor(v).toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,10);
 // Rechnung und Quittung zum selben Kauf: gleicher Anbieter, gleicher Betrag, gleicher Tag.
 function twins(list){const seen=new Map(),out=new Map();for(const d of list){if(d.status!=='ready'||!d.draft)continue;const e=d.extraction||{},k=[vkey(d.draft.vendor),d.draft.date,e.gross||d.draft.gross,e.currency].join('|');if(seen.has(k))out.set(d.id,seen.get(k));else seen.set(k,d);}return out;}

 function settingsForm(first){return `<form class="rai-settings" id="rai-settings">
  ${first?'<p>Klarbuch liest deine Belege mit Claude aus. Dafür brauchst du einen API-Schlüssel aus der <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>. Er bleibt nur auf diesem Gerät gespeichert. Deine Belege werden zum Auslesen an Anthropic geschickt.</p>':''}
  <div class="rai-row"><label>API-Schlüssel<input type="password" name="apiKey" autocomplete="off" placeholder="${first?'sk-ant-…':'Nur ausfüllen, um ihn zu ersetzen'}" ${first?'required':''}></label>
  <label>Modell<select name="model">${Object.entries(state.models).map(([k,v])=>`<option value="${esc(k)}" ${k===state.model?'selected':''}>${esc(v)}</option>`).join('')}</select></label></div>
  <button class="btn primary small" type="submit">Speichern</button></form>`;}

 function form(d,foreign,e){const x=d.draft,cats=[...new Set([...state.categories,x.category])];
  return `<div class="rk-form">
   <label class="rk-f-date">Datum<input type="date" data-f="date" value="${esc(x.date)}" max="${new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})}"></label>
   <label class="rk-f-gross">Brutto in €<input type="number" step="0.01" min="0" inputmode="decimal" data-f="gross" value="${x.gross?(x.gross/100).toFixed(2):''}" placeholder="0,00">${foreign?`<small>Beleg: ${money(e.gross,e.currency)}</small>`:''}</label>
   <label class="rk-f-desc">Beschreibung<input data-f="description" maxlength="150" value="${esc(x.description)}"></label>
   <label class="rk-f-cat">Kategorie<select data-f="category">${cats.map(c=>`<option ${c===x.category?'selected':''}>${esc(c)}</option>`).join('')}</select></label>
   <div class="rk-f-share"><span>Geschäftlich</span><div class="bk-seg">${[100,50,20,0].map(v=>`<button type="button" role="radio" aria-checked="${x.share===v}" data-share="${v}">${v?v+' %':'Privat'}</button>`).join('')}<label class="bk-pct"><input type="number" step="1" min="0" max="100" inputmode="numeric" data-f="share" value="${x.share}" aria-label="Anderer Anteil in Prozent"><span>%</span></label></div></div>
  </div>`;}

 function card(d,twin){
  if(d.status==='pending')return `<li class="rk-row rai-pending"><div class="rk-sum"><span class="bk-avatar" aria-hidden="true">…</span><span class="rk-who"><strong>${esc(d.fileName)}</strong><span>Wird gerade ausgelesen …</span></span></div></li>`;
  if(d.status==='error')return `<li class="rk-row is-open" data-id="${d.id}"><div class="rk-sum"><span class="bk-avatar" aria-hidden="true">!</span><span class="rk-who"><strong>${esc(d.fileName)}</strong><span>Konnte nicht gelesen werden</span></span></div><div class="rk-body"><p class="bk-note">${esc(d.error)}</p><div class="bk-actions"><button class="btn primary" data-retry="${d.id}">Nochmal versuchen</button><button class="btn ghost" data-discard="${d.id}">Verwerfen</button></div></div></li>`;
  if(d.status==='accepted')return '';
  const x=d.draft,e=d.extraction||{},foreign=e.currency&&e.currency!=='EUR',isOpen=opened.has(d.id);
  const vendor=shortVendor(x.vendor)||d.fileName,initial=(vendor.replace(/[^A-Za-zÄÖÜäöü0-9]/g,'').charAt(0)||'?').toUpperCase();
  const what=String(x.description||'').replace(new RegExp('^'+vendor.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*','i'),'')||x.description||'';
  const noAmount=!(x.gross>0);
  // Status in einem Wort, damit man beim Durchscrollen sieht, was zu tun ist.
  const status=twin?['warn','Doppelt?']:noAmount?['warn',d.fx?.length?'Betrag gefunden':'Betrag fehlt']:d.duplicates.length?['warn','Schon gebucht?']:x.share===0?['off','Privat']:['ok','Bereit'];
  let hint='';
  if(twin)hint=`<p class="bk-note">Das ist derselbe Kauf wie die ${esc(twin.extraction?.documentType||'Beleg')} vom ${dayDe(twin.draft?.date)} (${twin.draft?.gross?eur(twin.draft.gross):money(twin.extraction?.gross,twin.extraction?.currency)}). Einer reicht. <button class="linkish" data-discard-quiet="${d.id}">Diesen verwerfen</button></p>`;
  else if(noAmount&&d.fx?.length)hint=`<p class="bk-note">Passende Abbuchung auf dem Konto: ${d.fx.map(f=>`<button class="linkish" data-fx="${d.id}" data-amount="${f.amount}" data-fxdate="${esc(f.date)}">${eur(f.amount)} am ${dayDe(f.date)} übernehmen</button>`).join(' oder ')}</p>`;
  else if(noAmount&&foreign)hint=(Date.now()-Date.parse(x.date)<20*864e5)?`<p class="bk-note">Beleg in ${esc(e.currency)}. Abgebucht wird in Euro. Sobald die Abbuchung auf dem Konto ist, trägt Klarbuch den Betrag selbst ein. Du kannst ihn auch gleich eintragen.</p>`:`<p class="bk-note">Beleg in ${esc(e.currency)}. Bitte den Euro-Betrag vom Kontoauszug eintragen.</p>`;
  else if(d.duplicates.length)hint=`<p class="bk-note">${esc(d.duplicates[0].replace(/^Ähnliche Buchung vorhanden: /,'Vielleicht schon gebucht: '))}</p>`;
  const amount=noAmount?`<span class="rai-missing">${foreign?esc(money(e.gross,e.currency)):'–'}</span>`:`−${eur(d.booking.amount)}${x.share<100&&x.share>0?`<small>${x.share} % von ${eur(x.gross)}</small>`:''}`;
  const main=x.share===0?`<button class="btn primary" data-private="${d.id}">Privat ablegen</button>`:`<button class="btn primary" data-book="${d.id}" ${busy||!bookable(d)?'disabled':''}>${noAmount?'Erst Betrag eintragen':'Buchen'}</button>`;
  return `<li class="rk-row ${isOpen?'is-open':''} ${leaving.has(d.id)?'is-leaving':''}" data-id="${d.id}">
   <button type="button" class="rk-sum" data-toggle="${d.id}" aria-expanded="${isOpen}">
    <span class="bk-avatar" aria-hidden="true">${esc(initial)}</span>
    <span class="rk-who"><strong>${esc(vendor)}</strong><span>${esc(what)}</span></span>
    <span class="rk-meta"><span class="rk-chip is-${status[0]}">${status[1]}</span><span class="rk-date">${dayDe(x.date)}</span></span>
    <span class="rk-amt">${amount}</span>
    <span class="rk-chev" aria-hidden="true">›</span>
   </button>
   ${isOpen?`<div class="rk-body">${hint}${form(d,foreign,e)}
    <div class="bk-actions">${main}<a class="btn" href="/api/local/receipt-ai/${d.id}/file" target="_blank" rel="noopener">Original ansehen ↗</a>${twin?'':`<button class="btn ghost" data-discard="${d.id}">Verwerfen</button>`}</div>
    <p class="rk-src">${esc(e.documentType||'Beleg')}${x.invoiceNumber?' Nr. '+esc(x.invoiceNumber):''} · ${esc(x.vendor||'')}${d.origin?.kind==='mail'?' · aus E-Mail':d.origin?.kind==='scan'?' · gescannt':''}</p>${d.origin?.comment?`<p class="rk-src">Dein Kommentar: „${esc(d.origin.comment)}“</p>`:''}
    ${e.hints?`<details class="bk-raw"><summary>Notiz der KI</summary><p>${esc(e.hints)}</p></details>`:''}
   </div>`:''}
  </li>`;}

 // Privat abgelegt: nicht gebucht, aber aufbewahrt. Zurückholen legt den Entwurf wieder unter „Bitte ansehen“.
 function privateList(){const l=state.private||[];if(!l.length)return '';
  return `<details class="rai-more rai-private"><summary>Privat abgelegt, nicht gebucht <span class="bk-count">${l.length}</span></summary><p class="rai-muted">Belege mit 0 % geschäftlich legt Klarbuch hier ab statt sie zu buchen. Falls doch etwas fürs Geschäft dabei ist: zurückholen und buchen.</p><ul class="rk-list">${l.map(p=>{const x=p.draft||{};return `<li class="rk-row"><div class="rk-sum"><span class="bk-avatar" aria-hidden="true">${esc((shortVendor(x.vendor)||p.fileName).replace(/[^A-Za-zÄÖÜäöü0-9]/g,'').charAt(0).toUpperCase()||'?')}</span><span class="rk-who"><strong>${esc(shortVendor(x.vendor)||p.fileName)}</strong><span>${esc(p.reason||x.description||'')}</span></span><span class="rk-meta"><span class="rk-date">${dayDe(x.date)}</span></span><span class="rk-amt">${x.gross?eur(x.gross):'–'}</span></div><div class="bk-actions"><button class="btn small" data-restore="${p.id}">Zurückholen</button><a class="btn small" href="/api/local/receipt-ai/${p.id}/file" target="_blank" rel="noopener">Original ↗</a></div></li>`;}).join('')}</ul></details>`;}

 function render(){
  if(!state){panel.innerHTML='<h2>Belege einlesen</h2><p class="rai-muted">Wird geladen …</p>';return;}
  if(!state.configured){panel.innerHTML='<h2>Belege einlesen</h2>'+settingsForm(true);return;}
  const all=open(),wait=all.filter(d=>d.waiting),list=all.filter(d=>!d.waiting),tw=twins(all),ready=list.filter(d=>bookable(d)&&!tw.has(d.id)&&!d.duplicates.length),done=state.drafts.filter(d=>d.status==='accepted');
  const todo=list.filter(d=>!ready.includes(d)),ids=all.filter(d=>d.status!=='pending').map(d=>d.id),allOpen=ids.length&&ids.every(id=>opened.has(id));
  const group=(title,rows,extra='')=>rows.length?`<div class="rk-group"><div class="rk-grouphead"><h3>${title} <span class="bk-count">${rows.length}</span></h3>${extra}</div><ul class="rk-list">${rows.map(d=>card(d,tw.has(d.id)?tw.get(d.id):null)).join('')}</ul></div>`:'';
  panel.innerHTML=`<div class="rk-top"><button type="button" class="ko-btn ko-btn--primary rai-scan" data-scan><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16"/></svg>Beleg scannen</button><label class="rai-drop" id="rai-drop"><input type="file" id="rai-input" multiple accept=".pdf,.jpg,.jpeg,.png,.xml,application/pdf,image/jpeg,image/png"><strong>＋ Beleg hinzufügen</strong><span>PDF oder Foto hierher ziehen oder tippen</span></label>
    ${ids.length?`<button class="btn small" id="rai-toggle-all">${allOpen?'Alle zuklappen':'Alle aufklappen'}</button>`:''}</div>
   ${list.length?group('Bitte ansehen',todo)+group('Bereit zum Buchen',ready,ready.length>1?`<button class="btn primary small" id="rai-all-book" ${busy?'disabled':''}>Alle ${ready.length} buchen · ${eur(ready.reduce((s,d)=>s+d.booking.amount,0))}</button>`:''):'<p class="rai-muted rai-empty">Gerade liegt nichts zum Prüfen an.</p>'}
   ${wait.length?`<details class="rai-more rai-wait"${wait.some(d=>opened.has(d.id))?' open':''}><summary>${wait.length===1?'1 Beleg wartet':wait.length+' Belege warten'} auf die Abbuchung</summary><p class="rai-muted">Hier musst du nichts tun. Sobald die Abbuchung auf dem Konto ist, bucht Klarbuch einmal und hängt den Beleg an. Bei Belegen in Dollar kommt der Euro-Betrag aus der Abbuchung.</p>${group('Abgelegt',wait)}</details>`:''}
   ${privateList()}
   ${done.length?`<p class="rai-muted">Heute übernommen: ${done.length} ${done.length===1?'Beleg':'Belege'}. Du findest sie unter Buchungen.</p>`:''}
   <details class="rai-more"><summary>KI-Einstellungen</summary>${settingsForm(false)}<p class="rai-muted">Schlüssel: ${esc(state.keySource||'fehlt')}. Die Belege gehen zum Auslesen an Anthropic.</p></details>`;
 }

 async function load(){try{state=await api('');}catch(e){panel.innerHTML='<h2>Belege einlesen</h2><p class="rai-warn">'+esc(e.message)+'</p>';return;}render();schedule();}
 function schedule(){clearTimeout(poll);if(state?.drafts.some(d=>d.status==='pending'))poll=setTimeout(load,2000);}

 async function upload(files){
  if(!files.length)return;busy=true;let ok=0;
  for(const f of files){const form=new FormData();form.append('file',f);try{await api('/upload',form,true);ok++;}catch(e){toast(f.name+': '+e.message);}}
  busy=false;if(ok)toast(ok===1?'Beleg wird ausgelesen.':ok+' Belege werden ausgelesen.');await load();
 }
 async function saveNow(id,patch){
  const d=state.drafts.find(x=>x.id===id);if(!d)return;
  try{const next=await api('/'+id+'/update',{version:d.version,draft:{...d.draft,...patch}});Object.assign(d,next);}catch(e){toast(e.message);await load();return;}
  const focus=document.activeElement?.dataset?.f,pos=document.activeElement?.selectionStart;render();
  if(focus){const el=panel.querySelector(`[data-id="${id}"] [data-f="${focus}"]`);if(el){el.focus();try{if(pos!=null)el.setSelectionRange(pos,pos);}catch{}}}
 }
 function saveDraft(id){
  clearTimeout(saveTimers[id]);saveTimers[id]=setTimeout(()=>{
   const item=panel.querySelector(`.rk-row[data-id="${id}"]`);if(!item)return;
   const v=k=>item.querySelector(`[data-f="${k}"]`)?.value;
   saveNow(id,{date:v('date'),description:(v('description')||'').trim(),category:v('category'),gross:Math.round(Number(v('gross')||0)*100),share:Math.round(Number(v('share')||0))});
  },450);
 }
 async function book(ids){
  await Promise.all(Object.values(saveTimers).map(clearTimeout));
  ids.forEach(id=>{leaving.add(id);opened.delete(id);});busy=true;render();
  await new Promise(r=>setTimeout(r,220));
  try{const r=await api('/accept',{ids});toast(r.booked?(r.booked===1?'Beleg gebucht.':r.booked+' Belege gebucht.'):'Nichts gebucht.');for(const m of r.errors)toast(m);if(r.booked)try{await window.load?.();}catch{}}catch(err){toast(err.message);}
  ids.forEach(id=>leaving.delete(id));busy=false;await load();
 }
 async function discard(id,ask){
  const d=state.drafts.find(x=>x.id===id);
  if(ask&&!confirm('„'+(shortVendor(d?.draft?.vendor)||d?.fileName||'Beleg')+'“ verwerfen? Gebucht wurde noch nichts.'))return;
  leaving.add(id);render();await new Promise(r=>setTimeout(r,200));
  try{await api('/'+id+'/discard',{version:d?.version});}catch(err){toast(err.message);}
  leaving.delete(id);opened.delete(id);await load();
 }

 panel.addEventListener('submit',async e=>{if(e.target.id!=='rai-settings')return;e.preventDefault();const f=new FormData(e.target),body={model:f.get('model')};if(f.get('apiKey'))body.apiKey=f.get('apiKey');try{await api('/settings',body);toast('KI-Einstellungen gespeichert.');await load();}catch(err){toast(err.message);}});
 panel.addEventListener('change',e=>{
  if(e.target.id==='rai-input'){upload([...e.target.files]);e.target.value='';return;}
  const item=e.target.closest('.rk-row');if(item&&e.target.dataset.f)saveDraft(item.dataset.id);
 });
 panel.addEventListener('input',e=>{const item=e.target.closest('.rk-row');if(item&&e.target.dataset.f&&e.target.tagName==='INPUT'&&e.target.type!=='date')saveDraft(item.dataset.id);});
 panel.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||busy)return;
  if(b.dataset.retry){try{await api('/'+b.dataset.retry+'/retry',{});await load();}catch(err){toast(err.message);}}
  if(b.dataset.discard)discard(b.dataset.discard,true);
  if(b.dataset.discardQuiet)discard(b.dataset.discardQuiet,false);
  if(b.dataset.private){const id=b.dataset.private,d=state.drafts.find(x=>x.id===id);leaving.add(id);render();try{await api('/'+id+'/private',{version:d?.version});toast('Privat abgelegt. Unten unter „Privat abgelegt“ wiederzufinden.');}catch(err){toast(err.message);}leaving.delete(id);opened.delete(id);await load();}
  if(b.dataset.restore){try{await api('/'+b.dataset.restore+'/restore',{});toast('Zurückgeholt.');opened.add(b.dataset.restore);}catch(err){toast(err.message);}await load();}
  if(b.dataset.book)book([b.dataset.book]);
  if(b.id==='rai-all-book'){const list=open(),tw=twins(list);book(list.filter(d=>bookable(d)&&!tw.has(d.id)&&!d.duplicates.length).map(d=>d.id));}
  if(b.dataset.fx){const d=state.drafts.find(x=>x.id===b.dataset.fx);saveNow(b.dataset.fx,{gross:Number(b.dataset.amount),note:('Euro-Betrag vom Kontoumsatz am '+dateDe(b.dataset.fxdate)+(d?.draft?.note?' · '+d.draft.note:'')).slice(0,300)});}
  if(b.dataset.toggle){opened.has(b.dataset.toggle)?opened.delete(b.dataset.toggle):opened.add(b.dataset.toggle);render();}
  if(b.id==='rai-toggle-all'){const ids=open().filter(d=>d.status!=='pending').map(d=>d.id),all=ids.every(id=>opened.has(id));ids.forEach(id=>all?opened.delete(id):opened.add(id));render();}
  if(b.dataset.share){const item=b.closest('.rk-row');if(item){item.querySelector('[data-f="share"]').value=b.dataset.share;saveNow(item.dataset.id,{share:Number(b.dataset.share)});}}
 });
 for(const ev of ['dragenter','dragover'])panel.addEventListener(ev,e=>{if(e.target.closest('#rai-drop')){e.preventDefault();e.target.closest('#rai-drop').classList.add('is-over');}});
 panel.addEventListener('dragleave',e=>{e.target.closest?.('#rai-drop')?.classList.remove('is-over');});
 panel.addEventListener('drop',e=>{const z=e.target.closest('#rai-drop');if(!z)return;e.preventDefault();z.classList.remove('is-over');upload([...e.dataTransfer.files]);});

 // Aus dem Scan-Dialog: Entwurf aufgeklappt zeigen.
 window.klarbuchReceipts={open:id=>{opened.add(id);navigate('receipts');document.querySelector('#rp-tab-inbox')?.click();},reload:()=>{if(!host.classList.contains('hide'))load();}};
 const originalNavigate=navigate;navigate=p=>{originalNavigate(p);if(p==='receipts')load();else clearTimeout(poll);};
 if(!document.querySelector('#receipts').classList.contains('hide'))load();else render();
})();
