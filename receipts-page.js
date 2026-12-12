(()=>{
 // Belegseite mit Tabs: Einlesen (KI), Belegsammlung mit verständlichen Namen, fehlende Belege, Verträge und Dokumente.
 const host=document.querySelector('#receipts');if(!host)return;
 const old=[...host.children].find(x=>x.classList.contains('panel')&&x.id!=='receipt-ai');
 const ai=document.querySelector('#receipt-ai');
 const upload=document.querySelector('#adddocument');
 const TABS=[['inbox','Einlesen'],['library','Belegsammlung'],['missing','Fehlt noch'],['documents','Verträge & Dokumente']];
 const remember={get(){try{return localStorage.getItem('klarbuch.receiptsTab')}catch{return null}},set(v){try{localStorage.setItem('klarbuch.receiptsTab',v)}catch{}}};
 let tab=remember.get()||'inbox',data=null,filter='all',query='',editing=null,poll=0;
 const eur=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format((c||0)/100);
 const dateDe=d=>d?d.split('-').reverse().join('.'):'';
 const monthName=d=>new Date(d+'T12:00:00').toLocaleDateString('de-DE',{month:'long',year:'numeric'});
 const currentYear=()=>{try{return String(year())}catch{return ''}};

 const bar=document.createElement('div');bar.className='rp-tabs';bar.setAttribute('role','tablist');bar.setAttribute('aria-label','Bereiche der Belegseite');
 const panes={};
 for(const [k,label] of TABS){
  const b=document.createElement('button');b.type='button';b.className='rp-tab';b.id='rp-tab-'+k;b.dataset.tab=k;b.setAttribute('role','tab');b.setAttribute('aria-controls','rp-pane-'+k);
  b.innerHTML=`<span>${label}</span><span class="rp-count" data-count="${k}"></span>`;bar.append(b);
  const p=document.createElement('div');p.className='rp-pane';p.id='rp-pane-'+k;p.setAttribute('role','tabpanel');p.setAttribute('aria-labelledby',b.id);panes[k]=p;
 }
 host.prepend(bar,...Object.values(panes));
 if(ai)panes.inbox.append(ai);
 const mailBox=document.createElement('div');mailBox.className='panel rp-panel';mailBox.id='rp-mail';panes.inbox.append(mailBox);
 if(old)old.classList.add('hide');
 panes.library.innerHTML='<div class="panel rp-panel" id="rp-library"></div>';
 panes.missing.innerHTML='<div class="panel rp-panel" id="rp-missing"></div>';
 panes.documents.innerHTML='<div class="panel rp-panel" id="rp-documents"></div>';

 function show(k){
  tab=TABS.some(([x])=>x===k)?k:'inbox';remember.set(tab);
  bar.querySelectorAll('.rp-tab').forEach(b=>{const on=b.dataset.tab===tab;b.setAttribute('aria-selected',on);b.tabIndex=on?0:-1;});
  for(const [k2,p] of Object.entries(panes))p.hidden=k2!==tab;
 }
 bar.addEventListener('click',e=>{const b=e.target.closest('.rp-tab');if(b)show(b.dataset.tab);});
 bar.addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
  const keys=TABS.map(([k])=>k),i=keys.indexOf(tab);
  const next=e.key==='Home'?0:e.key==='End'?keys.length-1:(i+(e.key==='ArrowRight'?1:-1)+keys.length)%keys.length;
  show(keys[next]);bar.querySelector('#rp-tab-'+keys[next]).focus();
 });

 function counts(){
  const set=(k,n)=>{const el=bar.querySelector(`[data-count="${k}"]`);if(el)el.textContent=n?String(n):'';};
  const open=document.querySelectorAll('#receipt-ai .rai-item:not(.is-accepted)').length;
  set('inbox',open);
  if(data){set('library',data.receipts.length);set('missing',data.missing.length);set('documents',data.documents.length);}
  bar.querySelector('[data-count="missing"]')?.classList.toggle('is-alert',!!data?.missing.length);
 }

 const origin=i=>i.origin==='ki'?'<span class="rp-origin">von KI benannt</span>':i.origin==='hand'?'<span class="rp-origin">von dir benannt</span>':'';
 function row(i,withAmount){
  if(editing===i.source+'/'+i.id)return `<li class="rp-row is-editing"><form class="rp-rename" data-rp-rename="${i.source}/${esc(i.id)}">
   <label>Name<input name="title" maxlength="80" value="${esc(i.title)}" required></label>
   <label>Worum geht es<input name="party" maxlength="120" value="${esc(i.party)}" placeholder="z. B. Handyvertrag, Kunde, Abo"></label>
   <label>Art<input name="kind" maxlength="40" value="${esc(i.kind)}"></label>
   <span class="rp-actions"><button class="btn primary small" type="submit">Speichern</button><button class="btn small" type="button" data-rp-cancel>Abbrechen</button>${i.origin==='hand'?'<button class="btn small" type="button" data-rp-reset>Automatischen Namen nehmen</button>':''}</span>
   <p class="rp-file">Datei: ${esc(i.fileName)}</p></form></li>`;
  const sub=[i.kind,i.party,dateDe(i.date)].filter(Boolean).map(esc).join(' · ');
  const amount=withAmount&&i.amount!=null?`<span class="rp-amount ${i.type==='income'?'is-in':''}">${i.type==='income'?'+ ':'− '}${eur(i.amount)}</span>`:'';
  return `<li class="rp-row${i.clear?'':' is-unclear'}">
   <div class="rp-main"><a class="rp-title" href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a><span class="rp-sub">${sub}</span>${origin(i)}</div>
   ${amount}
   <span class="rp-actions"><button class="btn small" data-rp-edit="${i.source}/${esc(i.id)}">Umbenennen</button>${data.configured&&i.readable&&(i.origin!=='regel'||!i.clear)?`<button class="btn small" data-rp-ai="${i.source}/${esc(i.id)}">Von KI benennen</button>`:''}</span>
  </li>`;
 }

 const thumb='<span class="ko-docitem__thumb" aria-hidden="true"><i></i><i></i><i class="s"></i><i></i><i class="s"></i><i class="t"></i></span>';
 function tile(i,withAmount,n){
  if(editing===i.source+'/'+i.id)return `<div class="rp2-editwrap">${row(i,withAmount).replace(/^<li[^>]*>|<\/li>$/g,'')}</div>`;
  const amount=withAmount&&i.amount!=null?`<span class="num ${i.type==='income'?'num--pos':''}">${i.type==='income'?'+ ':'− '}${eur(i.amount)}</span>`:'';
  const ai=data.configured&&i.readable&&(i.origin!=='regel'||!i.clear);
  return `<div class="ko-docitem rp2-tile${i.clear?'':' is-unclear'}" style="animation-delay:${Math.min(n,16)*30}ms">
   <a class="rp2-open" href="${esc(i.url)}" target="_blank" rel="noopener" aria-label="${esc(i.title)} öffnen">${thumb}</a>
   <a class="ko-docitem__name rp2-name" href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>
   <span class="ko-docitem__meta"><span>${esc([i.party&&i.party!==i.title?i.party:'',dateDe(i.date)].filter(Boolean).join(' · '))}</span>${amount}</span>
   ${i.clear?'':'<span class="ko-badge ko-badge--review rp2-flag">Name unklar</span>'}
   <span class="rp2-acts"><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-rp-edit="${i.source}/${esc(i.id)}">Umbenennen</button>${ai?`<button type="button" class="ko-btn ko-btn--ghost ko-btn--sm rp2-ai" data-rp-ai="${i.source}/${esc(i.id)}">Von KI benennen</button>`:''}</span>
  </div>`;
 }
 function tiles(list,withAmount){return `<div class="ko-docs rp2-docs">${list.map((i,n)=>tile(i,withAmount,n)).join('')}</div>`;}
 function grouped(items,withAmount){
  const groups=new Map();
  for(const i of items){const k=(i.date||'').slice(0,7);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i);}
  return [...groups].map(([k,list])=>`<section class="rp-group"><h3 class="ko-day">${k?monthName(k+'-01'):'Ohne Datum'} <span class="ko-count">${list.length}</span></h3>${tiles(list,withAmount)}</section>`).join('');
 }

 function renderLibrary(){
  const el=document.querySelector('#rp-library');
  const q=query.trim().toLowerCase();
  const items=data.receipts.filter(i=>(filter==='all'||i.type===filter)&&(!q||[i.title,i.party,i.kind,i.category,i.fileName].join(' ').toLowerCase().includes(q)));
  const unclear=data.receipts.filter(i=>!i.clear).length;
  el.innerHTML=`<div class="rp-head"><div><h2>Belegsammlung ${esc(currentYear())}</h2><p class="rp-lead">Alle Belege nach Monat. Du siehst einen lesbaren Namen, die Originaldatei bleibt unverändert. Ausgaben stehen unter dem Anbieter, Einnahmen unter dem Kunden mit Rechnungsnummer.</p></div></div>
   <div class="rp-tools"><div class="rp-seg" role="group" aria-label="Filter">${[['all','Alle'],['expense','Bezahlte Rechnungen'],['income','Eingegangene Zahlungen']].map(([k,l])=>`<button type="button" data-rp-filter="${k}" aria-pressed="${filter===k}">${l}</button>`).join('')}</div>
   <label class="rp-search"><span class="sr-only">Belege durchsuchen</span><input type="search" placeholder="Suchen: Name, Kunde, Kategorie" value="${esc(query)}" data-rp-search></label></div>
   ${data.naming?`<p class="rp-note">Die KI benennt gerade ${data.naming} Beleg${data.naming===1?'':'e'} …</p>`:''}
   ${unclear&&!data.configured?`<p class="rp-note">${unclear} Beleg${unclear===1?'':'e'} ohne klaren Namen. Mit deinem API-Schlüssel unter „Einlesen“ benennt die KI sie automatisch.</p>`:''}
   ${items.length?grouped(items,true):`<p class="rp-empty">${data.receipts.length?'Nichts gefunden.':'Noch keine Belege in diesem Jahr.'}</p>`}`;
 }

 function renderMissing(){
  const el=document.querySelector('#rp-missing');
  el.innerHTML=`<div class="rp-head"><div><h2>Fehlt noch ${esc(currentYear())}</h2><p class="rp-lead">Diese Buchungen haben noch keinen Beleg. Fürs Finanzamt sollte zu jeder geschäftlichen Buchung einer da sein.</p></div></div>
   ${data.missing.length?`<div class="ko-docs rp2-docs">${data.missing.map((m,n)=>`<button type="button" class="ko-docitem rp2-tile rp2-missing" data-rp-attach="${esc(m.id)}" style="animation-delay:${Math.min(n,16)*30}ms"><span class="ko-docitem__thumb ko-docitem__thumb--missing" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg></span><span class="ko-docitem__name">${esc(m.title)}</span><span class="ko-docitem__meta"><span>${esc([m.category,dateDe(m.date)].filter(Boolean).join(' · '))}</span><span class="num ${m.type==='income'?'num--pos':''}">${m.type==='income'?'+ ':'\u2212 '}${eur(m.amount)}</span></span><span class="rp2-hint">Beleg anhängen</span></button>`).join('')}</div>`:'<p class="rp-empty">Alles da. Zu jeder Buchung gibt es einen Beleg.</p>'}`;
 }

 function renderDocuments(){
  const el=document.querySelector('#rp-documents');
  const contracts=data.documents.filter(d=>/^Vertrag/.test(d.kind)),other=data.documents.filter(d=>!/^Vertrag/.test(d.kind));
  el.innerHTML=`<div class="rp-head"><div><h2>Verträge &amp; Dokumente</h2><p class="rp-lead">Unterschriebene Verträge von der Website und weitere Originale, die zu keiner einzelnen Buchung gehören.</p></div><span data-rp-upload></span></div>
   <section class="rp-group"><h3>Verträge</h3>${contracts.length?tiles(contracts,false):'<p class="rp-empty">Noch keine Verträge.</p>'}</section>
   <section class="rp-group"><h3>Weitere Dokumente</h3>${other.length?tiles(other,false):'<p class="rp-empty">Hier landen Kontoauszüge, E-Rechnungen und andere Originale.</p>'}</section>`;
  if(upload){upload.textContent='Dokument hochladen';el.querySelector('[data-rp-upload]').append(upload);}
 }

 function render(){if(!data)return;renderLibrary();renderMissing();renderDocuments();counts();}

 async function load(){
  try{
   const r=await fetch('/api/local/receipts/library?year='+encodeURIComponent(currentYear()));
   if(!r.ok)throw new Error('Die Belege konnten nicht geladen werden.');
   data=await r.json();render();
   clearTimeout(poll);if(data.naming&&page==='receipts')poll=setTimeout(load,3000);
  }catch(e){toast?.(e.message)}
 }
 async function post(path,body){
  const r=await fetch('/api/local/receipts/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
  const out=await r.json().catch(()=>({}));if(!r.ok)throw new Error(out.error||'Das hat nicht geklappt.');return out;
 }

 host.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t||!host.contains(t))return;
  if(t.dataset.rpFilter){filter=t.dataset.rpFilter;renderLibrary();return;}
  if(t.dataset.rpEdit){editing=t.dataset.rpEdit;render();host.querySelector('.rp-rename input')?.focus();return;}
  if(t.hasAttribute('data-rp-cancel')){editing=null;render();return;}
  if(t.hasAttribute('data-rp-reset')){const key=t.closest('form').dataset.rpRename;try{await post(key.split('/')[0]+'/'+encodeURIComponent(key.split('/').slice(1).join('/'))+'/name',{title:''});editing=null;await load();}catch(err){toast?.(err.message)}return;}
  if(t.dataset.rpAi){const [src,...rest]=t.dataset.rpAi.split('/');t.disabled=true;t.textContent='KI liest …';try{await post(src+'/'+encodeURIComponent(rest.join('/'))+'/ai-name');await load();toast?.('Neu benannt.')}catch(err){toast?.(err.message);t.disabled=false;t.textContent='Von KI benennen'}return;}
  if(t.dataset.rpAttach){if(typeof openForm==='function')openForm(t.dataset.rpAttach);return;}
 });
 host.addEventListener('input',e=>{if(e.target.matches('[data-rp-search]')){query=e.target.value;const pos=e.target.selectionStart;renderLibrary();const s=host.querySelector('[data-rp-search]');s.focus();s.setSelectionRange(pos,pos);}});
 host.addEventListener('submit',async e=>{
  const f=e.target.closest('.rp-rename');if(!f)return;e.preventDefault();
  const [src,...rest]=f.dataset.rpRename.split('/'),fd=new FormData(f);
  try{await post(src+'/'+encodeURIComponent(rest.join('/'))+'/name',{title:fd.get('title'),party:fd.get('party'),kind:fd.get('kind')});editing=null;await load();toast?.('Name gespeichert.')}catch(err){toast?.(err.message)}
 });
 new MutationObserver(counts).observe(ai||host,{childList:true,subtree:true});

 // Belege per E-Mail: Gmail-Label abholen. Das App-Passwort geht nur hin, nie zurück.
 let mail=null;
 const when=iso=>iso?new Date(iso).toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
 function renderMail(){if(!mail){mailBox.innerHTML='';return;}const m=mail,ready=m.user&&m.passwordStored;
  mailBox.innerHTML=`<div class="paneltitle"><h2>Belege aus Gmail</h2>${ready?`<label class="rp-switch"><input type="checkbox" data-rp-mail-on ${m.enabled?'checked':''}> Abholen ${m.enabled?'an':'aus'}</label>`:''}</div>
   ${ready?`<p class="rai-muted">Klarbuch schaut alle ${m.everyMinutes} Minuten ins Label <strong>${esc(m.folder)}</strong>${m.inbox?' und in den Posteingang':''} von ${esc(m.user)}. Passt ein Beleg eindeutig zu einer Buchung, hängt er dort direkt dran. Alles andere landet oben zum Prüfen, Rückfragen stehen unter KI.</p>
    <label class="rp-switch"><input type="checkbox" data-rp-mail-inbox ${m.inbox?'checked':''}> Auch den ganzen Posteingang durchsuchen (ohne Label; erst ein einfacher Filter nach Rechnung, Beleg, Invoice …, dann kurz von der KI geprüft)</label>
    ${m.inbox&&m.inboxResult?`<p class="rai-muted">Posteingang zuletzt: ${m.inboxResult.checked} Mails angesehen, ${m.inboxResult.imported} Belege eingelesen${m.inboxResult.aiSkipped?', '+m.inboxResult.aiSkipped+' von der KI aussortiert':''}${m.inboxResult.postponed?' · KI-Tageslimit erreicht, der Rest kommt morgen dran':''}.</p>`:''}
    <p class="rai-muted">${m.running?'Wird gerade abgeholt …':m.lastRun?'Zuletzt '+when(m.lastRun)+(m.lastResult?': '+m.lastResult.mails+' neue E-Mails, '+m.lastResult.imported+' Belege'+(m.lastResult.skipped?', '+m.lastResult.skipped+' aussortiert (kein Beleg)':''):''):'Noch nicht abgeholt.'}</p>${m.lastResult?.skippedList?.length?`<details class="rai-muted"><summary>Aussortiert, weil kein Beleg</summary><ul>${m.lastResult.skippedList.map(x=>`<li>${esc(x.subject||'(ohne Betreff)')} · ${esc(x.from)}${x.reason?' · '+esc(x.reason):''}</li>`).join('')}</ul><p>Falls doch ein Beleg dabei war: Mail als PDF speichern und oben hochladen.</p></details>`:''}
    ${m.lastError?`<p class="rai-warn">${esc(m.lastError)}</p>`:''}
    <div class="rp-mail-actions"><button class="btn" type="button" data-rp-mail-run ${m.enabled&&!m.running?'':'disabled'}>Jetzt abholen</button><button class="btn" type="button" data-rp-mail-edit>Einstellungen ändern</button></div>`:''}
   <form class="rp-mail-form ${ready?'hide':''}" data-rp-mail-form>
    ${ready?'':`<ol class="rp-steps"><li>In Gmail ein Label <strong>Klarbuch</strong> anlegen und Rechnungen dorthin sortieren, am einfachsten mit einem Filter (z. B. Absender von Adobe, Hostinger, IONOS).</li><li>Unter <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a> ein App-Passwort für „Klarbuch“ erstellen. Dafür muss die Bestätigung in zwei Schritten an sein.</li><li>Adresse und App-Passwort hier eintragen.</li></ol>`}
    <div class="rp-mail-grid"><label>Gmail-Adresse<input name="user" type="email" autocomplete="off" value="${esc(m.user||'')}" placeholder="name@gmail.com" required></label>
     <label>Label<input name="folder" value="${esc(m.folder||'Klarbuch')}" required></label>
     <label>App-Passwort<input name="password" type="password" autocomplete="new-password" placeholder="${m.passwordStored?'gespeichert, nur zum Ändern ausfüllen':'16 Buchstaben'}" ${m.passwordStored?'':'required'}></label></div>
    <button class="btn primary" type="submit">Speichern und abholen</button></form>`;}
 async function loadMail(){try{const r=await fetch('/api/local/mail-receipts');mail=r.ok?await r.json():null;}catch{mail=null;}renderMail();if(mail?.running)setTimeout(()=>{if(page==='receipts')loadMail();},3000);}
 mailBox.addEventListener('click',async e=>{const t=e.target.closest('button');if(!t)return;
  if(t.dataset.rpMailEdit!==undefined){mailBox.querySelector('[data-rp-mail-form]').classList.toggle('hide');return;}
  if(t.dataset.rpMailRun!==undefined){t.disabled=true;try{await fetch('/api/local/mail-receipts/run',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});toast?.('Belege werden abgeholt.');}catch{}setTimeout(loadMail,800);}});
 mailBox.addEventListener('change',async e=>{if(e.target.matches('[data-rp-mail-on],[data-rp-mail-inbox]')){const r=await fetch('/api/local/mail-receipts/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e.target.matches('[data-rp-mail-inbox]')?{inbox:e.target.checked}:{enabled:e.target.checked})});const v=await r.json();if(!r.ok)toast?.(v.error);mail=r.ok?v:mail;renderMail();}});
 mailBox.addEventListener('submit',async e=>{if(!e.target.matches('[data-rp-mail-form]'))return;e.preventDefault();const f=new FormData(e.target),body={user:f.get('user'),folder:f.get('folder'),enabled:true};if(f.get('password'))body.password=f.get('password');
  const r=await fetch('/api/local/mail-receipts/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),v=await r.json();if(!r.ok){toast?.(v.error);return;}
  mail=v;renderMail();await fetch('/api/local/mail-receipts/run',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});toast?.('Gespeichert. Belege werden abgeholt.');setTimeout(loadMail,1500);});

 show(tab);
 const originalNavigate=navigate;navigate=p=>{originalNavigate(p);if(p==='receipts'){load();loadMail();}else clearTimeout(poll);};
 const originalLoad=window.load;if(typeof originalLoad==='function')window.load=async(...a)=>{const r=await originalLoad(...a);if(page==='receipts')load();return r;};
 document.querySelector('#year')?.addEventListener('change',()=>{if(page==='receipts')load();});
 if(typeof page!=='undefined'&&page==='receipts'){load();loadMail();}
})();
