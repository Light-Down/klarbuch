(() => {
  const stageLabels={new:'Neu',contacted:'In Kontakt',booked:'Gebucht',completed:'Abgeschlossen',archived:'Archiviert'};
  const sourceLabels={manual:'Manuell',whatsapp:'WhatsApp',phone:'Telefon',email:'Direktmail',website:'Matchmaker-Formular',contract:'Matchmaker-Vertrag',accounting:'Buchhaltung'};
  const tabs={leads:'Leads',customers:'Kunden',contracts:'Verträge'};
  const sendStates={sent:'Vom Mailserver angenommen',failed:'Fehlgeschlagen',unknown:'Unklar · im Postfach prüfen'};
  const options=(values,current)=>Object.entries(values).map(([v,label])=>`<option value="${esc(v)}"${v===current?' selected':''}>${esc(label)}</option>`).join('');
  const date=value=>value?new Date(value.length===10?value+'T12:00:00':value).toLocaleDateString('de-DE'):'';
  const dateTime=value=>value?new Date(value).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'';
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const apiCrm=(path='',data)=>api('local/crm'+path,data===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const switches=`<button type="button" data-workspace-choice="accounting" aria-pressed="true">Buchhaltung</button><button type="button" data-workspace-choice="crm" aria-pressed="false">CRM</button>`;
  $('aside .brand').insertAdjacentHTML('afterend',`<div class="crm-switch" role="group" aria-label="Arbeitsbereich">${switches}</div>`);
  const original=$('main'),mobileSwitch=`<div class="crm-switch crm-switch-mobile" role="group" aria-label="Arbeitsbereich">${switches}</div>`;
  (original.querySelector('.topbar')||original.firstElementChild)?.insertAdjacentHTML('afterend',mobileSwitch);
  original.insertAdjacentHTML('afterend',`<main id="crm" hidden>
    <header class="topbar"><span class="breadcrumb">CRM <span style="padding:0 12px">/</span> <span id="crm-crumb">Leads</span></span><span class="mobilebrand"><svg class="kb-signet" viewBox="0 0 120 120" aria-hidden="true"><path class="kb-leaf" d="M27 13C41 16 52 27 58 40 50 33 38 26.5 27 23Z"/><path class="kb-band" d="M62 40C70 28 82 20 96 14L96 24C84 27 72 33 62 40Z"/><path class="kb-page" d="M14 28.5 14 95.5C30 96.5 46 102.5 56 111L56 106.8C46 99.2 31.5 94 18.6 93.4L18.6 29.2Z"/><path class="kb-page" d="M22 26C34 28 48 34 58 44L58 104C48 96 36 91 22 90Z"/><path class="kb-page" d="M62 44C74 36 88 31 104 30L84 62 104 96C88 96 74 100 62 108Z"/><path class="kb-band" d="M62 78C70 71 77 66.5 84 62L86.4 66.1C79 70 71 74.5 62 84.5Z"/></svg>Klarbuch</span></header>
    ${mobileSwitch}
    <div class="heading"><h1 id="crm-title">CRM</h1></div>
    <nav class="crm-tabs ko-segment" aria-label="CRM">${Object.entries(tabs).map(([k,v])=>`<button type="button" data-crm-tab="${k}">${v}</button>`).join('')}</nav>
    <div class="crm-toolbar"><label class="ko-search crm2-search" id="crm-search-wrap"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg><input id="crm-search" type="search" placeholder="Name, E-Mail, Paket …" aria-label="Suche"></label>
      <select id="crm-stage" hidden aria-hidden="true"><option value="">Offene Vorgänge</option><option value="all">Alle Vorgänge</option>${options(stageLabels,'')}</select></div>
    <p id="crm-status" class="crm-status" role="status"></p><p id="crm-error" class="crm-error" role="alert"></p>
    <div id="crm-counts" class="crm-counts"></div><div id="crm-content" class="crm-grid"></div>
    <dialog id="crm-dialog" aria-labelledby="crm-dialog-title"><div id="crm-dialog-body"></div><p id="crm-dialog-error" class="crm-error" role="alert"></p><form method="dialog"><button class="btn">Schließen</button></form></dialog>
  </main>`);
  const root=$('#crm'),content=$('#crm-content'),dialog=$('#crm-dialog'),body=$('#crm-dialog-body');
  let state={projects:[],invoices:[],contracts:[],notes:[],events:[],sync:{}},tab='leads',selected=null,contractFilter='all',contractPreview=null,loading=false;
  const find=id=>state.projects.find(p=>p.id===id);
  const recent=p=>[p.updatedAt,...state.notes.filter(n=>n.projectId===p.id).map(n=>n.date),...state.events.filter(n=>n.projectId===p.id).map(n=>n.date)].filter(Boolean).sort().at(-1);
  const button=(label,action,id,primary=false)=>`<button type="button" class="btn${primary?' primary':''}" data-crm-action="${action}" data-id="${esc(id)}">${label}</button>`;
  const link=(label,href)=>`<a class="btn" target="_blank" rel="noopener" href="${esc(href)}">${label}</a>`;
  const heading=(title,bodyText='')=>`<h2 id="crm-dialog-title">${title}</h2>${bodyText}`;
  function groups(){
    const contacts=new Map();
    for(const p of state.projects){
      const group=contacts.get(p.contactId)||[];
      group.push(p);contacts.set(p.contactId,group);
    }
    return contacts;
  }
  function matches(...parts){
    const query=$('#crm-search').value.trim().toLowerCase();
    return !query||parts.filter(Boolean).join(' ').toLowerCase().includes(query);
  }
  function openAmount(invoices){
    return invoices.filter(i=>i.number&&!['cancelled','draft'].includes(i.status)&&i.kind!=='cancellation').reduce((n,i)=>n+i.remaining,0);
  }
  // Designsystem 2: Symbole, Avatare und Bausteine (InquiryInbox, ContactCard, CustomerFile, ContractList).
  const svg=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const icons={
    website:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    whatsapp:'<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z"/>',
    phone:'<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
    email:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    manual:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    contract:'<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/><path d="M8 17c1.5-2 2.5 1 4-1s2 1 3.5 0"/>',
    accounting:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5V21h16"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    sync:'<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    file:'<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>',
    back:'<path d="M15 18l-6-6 6-6"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'
  };
  const icon=name=>svg(icons[name]||icons.manual);
  const sourceIcon={manual:'manual',whatsapp:'whatsapp',phone:'phone',email:'email',website:'website',contract:'contract',accounting:'accounting'};
  const sourceTag=source=>`<span class="ko-tag">${icon(sourceIcon[source])}${esc(sourceLabels[source]||'Manuell')}</span>`;
  const stageBadge={new:'new',contacted:'contact',booked:'booked-lead',completed:'done',archived:'archived'};
  const badge=(kind,label)=>`<span class="ko-badge ko-badge--${kind}">${esc(label)}</span>`;
  const initials=name=>String(name||'?').replace(/&|und/g,' ').split(/\s+/).filter(Boolean).map(w=>w[0]).filter(c=>/\p{L}/u.test(c)).slice(0,2).join('').toUpperCase()||'?';
  const avatar=(name,bad=false,size='')=>`<span class="ko-avatar${bad?' crm2-avatar--bad':''}${size?' crm2-avatar--'+size:''}">${esc(initials(name))}</span>`;
  const shortDate=value=>value?new Date(value.length===10?value+'T12:00:00':value).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit'}):'';
  const ago=value=>{
    if(!value)return '';
    const days=Math.round((new Date(today()+'T12:00:00')-new Date(String(value).slice(0,10)+'T12:00:00'))/864e5);
    return days<=0?'heute':days===1?'gestern':days<7?`vor ${days} Tagen`:date(String(value).slice(0,10));
  };
  const due=p=>p.nextDate&&p.nextDate<=today()&&!['completed','archived'].includes(p.stage);
  const billed=i=>i.number&&!['cancelled','draft'].includes(i.status)&&i.kind!=='cancellation';
  const overdueDays=i=>billed(i)&&i.remaining>0&&i.dueDate&&i.dueDate<today()?Math.round((new Date(today()+'T12:00:00')-new Date(i.dueDate+'T12:00:00'))/864e5):0;
  function invoiceBadge(i){
    if(!i.number)return badge('draft','Entwurf');
    if(i.status==='cancelled')return badge('archived','Storniert');
    if(i.kind==='cancellation')return badge('archived','Storno');
    const late=overdueDays(i);
    if(late)return badge('overdue',`Überfällig · ${late} ${late===1?'Tag':'Tage'}`);
    if(i.remaining>0)return badge('open',i.paidAmount>0?'Teilbezahlt':'Offen');
    return badge('done','Bezahlt');
  }
  function advanceBadge(doc){
    const inv=state.invoices.find(i=>i.id===doc.invoiceId);
    if(doc.withdrawn)return doc.withdrawal==='cancelled'?badge('archived','Anzahlung storniert'):'';
    if(!inv)return '';
    if(!inv.number)return badge('draft','Anzahlung Entwurf');
    if(inv.status==='cancelled')return badge('archived','Anzahlung storniert');
    if(overdueDays(inv))return badge('overdue','Anzahlung überfällig');
    if(inv.remaining>0)return badge('open','Anzahlung offen');
    return badge('done','Anzahlung bezahlt');
  }
  function contractCard(doc){
    const p=find(doc.projectId),base='/api/local/crm/contracts/'+encodeURIComponent(doc.id),inv=state.invoices.find(i=>i.id===doc.invoiceId);
    const facts=[`<span>${doc.withdrawn?'Widerrufen':'Unterschrieben'} ${esc(shortDate(doc.date))}</span>`,`<span class="ko-mono">${esc(doc.reference)}</span>`,`<span>${icon('website')} Website</span>`];
    if(doc.withdrawn&&doc.withdrawal==='cancelled')facts.push('<span>Anzahlungsrechnung automatisch storniert</span>');
    if(doc.assignmentOptions.length)facts.push('<span class="crm2-warn">Vorgang zuordnen</span>');
    return `<div class="ko-contract crm2-row" data-crm-open="${esc(p?.contactId||'')}">${avatar(p?.name,false,'sm')}
      <div class="ko-contract__main"><div class="crm2-line"><strong>${esc(p?.name||doc.reference)}</strong>${doc.withdrawn?badge('revoked','Widerrufen'):badge('signed','Unterschrieben')}</div>
        <span class="crm2-sub">${esc([p?.package||'Vertrag',inv?money(inv.amount):''].filter(Boolean).join(' · '))}</span>
        <div class="ko-contract__facts">${facts.join('')}</div>
        ${doc.assignmentOptions.length?`<form class="crm2-inline" data-crm-form="assign-contract" data-id="${esc(doc.id)}"><label class="ko-field"><span class="ko-label">Vorgang</span><select class="ko-input" name="projectId">${options(Object.fromEntries(doc.assignmentOptions.map(id=>[id,[find(id)?.package||'Anfrage',date(find(id)?.createdAt?.slice(0,10))].join(' · ')])),'')}</select></label><button class="ko-btn ko-btn--primary ko-btn--sm">Zuordnen</button></form>`:''}
      </div>
      <div class="ko-contract__side">${advanceBadge(doc)}<div class="crm2-acts"><a class="ko-btn ko-btn--ghost ko-btn--sm" target="_blank" rel="noopener" href="${esc(base+'/pdf')}">${icon('file')}PDF</a><a class="ko-btn ko-btn--ghost ko-btn--sm" href="${esc(base+'/pdf?download=1')}">Laden</a>${doc.withdrawn?'':`<button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-crm-action="contract-mail" data-id="${esc(doc.id)}">Kopie senden</button>`}</div></div></div>`;
  }
  const kbtn=(label,action,id,kind='secondary')=>`<button type="button" class="ko-btn ko-btn--${kind} ko-btn--sm" data-crm-action="${action}" data-id="${esc(id)}">${label}</button>`;
  function invoiceRow(row){
    const settledAdvance=row.kind==='advance'&&row.number&&!row.historical&&row.status!=='cancelled'&&row.directPaid===row.amount;
    const paid=row.kind==='final'&&row.number&&!row.historical&&row.status!=='cancelled'&&row.remaining===0&&row.paidAmount>0;
    const acts=[row.number?`<a class="ko-btn ko-btn--ghost ko-btn--sm" target="_blank" rel="noopener" href="/invoice/${esc(encodeURIComponent(row.id))}">Öffnen</a>`:kbtn('Bearbeiten','edit-invoice',row.id),
      !row.historical&&row.status!=='cancelled'?kbtn(row.number?'Versenden':'Versenden','invoice-mail',row.id,'ghost'):'',
      settledAdvance?kbtn('Schlussrechnung','final-draft',row.id):'',
      paid?kbtn('Zahlungsbestätigung','receipt-mail',row.id):''].join('');
    return `<div class="ko-mini crm2-mini"><span class="crm2-mini__name"><span class="ko-mono">${esc(row.number||'Entwurf')}</span> <span class="ko-tag">${esc(invoiceKind(row))}</span>${row.remaining>0&&row.number&&row.dueDate&&row.status!=='cancelled'?`<small class="ko-subtle">fällig ${esc(shortDate(row.dueDate))}</small>`:''}</span>${invoiceBadge(row)}<span class="num crm2-amt">${money(row.amount)}</span><span class="crm2-acts">${acts}</span></div>`;
  }
  function projectSection(p,several){
    const invoices=state.invoices.filter(i=>i.projectId===p.id),docs=state.contracts.filter(d=>d.projectId===p.id);
    const events=[{date:p.createdAt,text:(p.source==='contract'?'Vertrag über die Website':'Anfrage über '+(sourceLabels[p.source]||'Manuell'))+(p.message?': '+p.message:'')},
      ...state.notes.filter(n=>n.projectId===p.id).map(n=>({...n,note:true})),...state.events.filter(e=>e.projectId===p.id)];
    const assignmentCandidates=state.invoices.filter(i=>i.projectId!==p.id&&find(i.projectId)?.source==='accounting');
    const hasAdvance=invoices.some(i=>i.kind==='advance'&&i.number&&i.status!=='cancelled'),hasFinal=invoices.some(i=>i.kind==='final'&&i.status!=='cancelled');
    const advance=invoices.find(i=>i.kind==='advance'&&i.number&&i.status!=='cancelled'&&i.directPaid===i.amount);
    return `<div class="crm2-project">
      ${several?`<div class="crm2-project__head"><h2>${esc(p.package||'Shooting')}</h2>${badge(stageBadge[p.stage],stageLabels[p.stage])}${p.date?`<span class="ko-subtle">${icon('calendar')} ${esc(date(p.date))}</span>`:''}</div>`:''}
      <section class="ko-card ko-section"><h3>Vorgang</h3>
        <form class="crm2-form" data-crm-form="project" data-id="${esc(p.id)}">
          <label class="ko-field"><span class="ko-label">Status</span><select class="ko-input" name="stage">${options(stageLabels,p.stage)}</select></label>
          <label class="ko-field"><span class="ko-label">Wiedervorlage</span><input class="ko-input" name="nextDate" type="date" value="${esc(p.nextDate||'')}"></label>
          <label class="ko-field crm2-wide"><span class="ko-label">Nächster Schritt</span><input class="ko-input" name="nextStep" maxlength="250" value="${esc(p.nextStep||'')}" placeholder="z. B. Vorgespräch vereinbaren"></label>
          <button class="ko-btn ko-btn--secondary">Speichern</button></form></section>
      <section class="ko-card ko-section"><h3>Rechnungen <button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-crm-action="new-invoice" data-id="${esc(p.id)}">${icon('plus')}Rechnungsentwurf anlegen</button></h3>
        ${invoices.map(invoiceRow).join('')||'<p class="ko-muted crm2-empty">Noch keine Rechnung.</p>'}
        ${hasAdvance&&!hasFinal?`<div class="ko-mini crm2-mini"><span class="ko-muted">Schlussrechnung fehlt noch</span><span></span><span></span><span class="crm2-acts">${advance?kbtn('Anlegen','final-draft',advance.id):'<small class="ko-subtle">sobald die Anzahlung bezahlt ist</small>'}</span></div>`:''}
        ${assignmentCandidates.length?`<details class="crm2-details"><summary>Bestehende Rechnung zuordnen</summary><form class="crm2-inline" data-crm-form="assign-invoice" data-id="${esc(p.id)}"><label class="ko-field"><span class="ko-label">Rechnung</span><select class="ko-input" name="id" required><option value="">Bitte auswählen</option>${options(Object.fromEntries(assignmentCandidates.map(i=>[i.id,[i.number||'Entwurf',find(i.projectId)?.name,date(i.date)].join(' · ')])),'')}</select></label><button class="ko-btn ko-btn--secondary ko-btn--sm">Zuordnen</button></form></details>`:''}
      </section>
      ${docs.length?`<section class="ko-card ko-section"><h3>Verträge</h3>${docs.map(d=>`<div class="ko-mini crm2-mini"><span class="crm2-mini__name">${icon('contract')} <span class="ko-mono">${esc(d.reference)}</span><small class="ko-subtle">${esc(shortDate(d.date))}</small></span>${d.withdrawn?badge('revoked','Widerrufen'):badge('signed','Unterschrieben')}<span></span><span class="crm2-acts"><a class="ko-btn ko-btn--ghost ko-btn--sm" target="_blank" rel="noopener" href="/api/local/crm/contracts/${esc(encodeURIComponent(d.id))}/pdf">PDF</a>${d.withdrawn?'':kbtn('Kopie senden','contract-mail',d.id,'ghost')}</span></div>`).join('')}</section>`:''}
      <section class="ko-card ko-section"><h3>Verlauf</h3>
        <ul class="ko-feed">${events.sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(n=>`<li><span${n.note?' class="is-note"':''}>${esc(n.text)}<small>${esc(dateTime(n.date))}${n.note?' · Notiz':''}${n.state?` · <span class="${n.state==='sent'?'':'crm2-warn'}">${esc(sendStates[n.state])}</span>`:''}</small></span></li>`).join('')}</ul>
        <form class="crm2-note" data-crm-form="notes" data-id="${esc(p.id)}"><textarea class="ko-input" name="text" required maxlength="3000" rows="2" placeholder="Notiz hinzufügen …" aria-label="Notiz"></textarea><button class="ko-btn ko-btn--secondary ko-btn--sm">Notiz speichern</button></form>
      </section></div>`;
  }
  function nextStep(projects,invoices){
    const late=invoices.filter(overdueDays).sort((a,b)=>overdueDays(b)-overdueDays(a))[0];
    const withStep=[...projects].filter(p=>!['completed','archived'].includes(p.stage)&&(p.nextStep||p.nextDate)).sort((a,b)=>String(a.nextDate||'9').localeCompare(String(b.nextDate||'9')))[0];
    if(late){
      const d=overdueDays(late);
      return `<div class="ko-next"><span class="ko-next__when">${esc(invoiceKind(late))} ${d} ${d===1?'Tag':'Tage'} überfällig</span><p>${esc(late.number)} über ${money(late.remaining)} ist noch offen. Freundlich erinnern.</p><div class="ko-chips">${kbtn('Erinnerung senden','invoice-mail',late.id,'primary')}${withStep?.nextStep?`<span class="ko-muted crm2-nextalso">Außerdem: ${esc(withStep.nextStep)}</span>`:''}</div></div>`;
    }
    if(withStep){
      const when=withStep.nextDate?(withStep.nextDate<today()?'Wiedervorlage seit '+shortDate(withStep.nextDate):withStep.nextDate===today()?'Wiedervorlage heute':'Wiedervorlage '+date(withStep.nextDate)):'Nächster Schritt';
      return `<div class="ko-next${due(withStep)?'':' crm2-next--calm'}"><span class="ko-next__when">${esc(when)}</span><p>${esc(withStep.nextStep||'Wiedervorlage ohne Notiz. Was ist zu tun?')}</p></div>`;
    }
    return `<div class="ko-next crm2-next--calm"><span class="ko-next__when crm2-calm">Kein nächster Schritt</span><p>Wiedervorlage setzen? Unten im Vorgang Datum und nächsten Schritt eintragen.</p></div>`;
  }
  function render(){
    root.querySelectorAll('[data-crm-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.crmTab===tab)));
    $('#crm-search-wrap').hidden=tab==='customers'&&!!selected;
    $('#crm-crumb').textContent=tabs[tab];
    $('#crm-title').textContent=tab==='customers'&&selected?'Kundenakte':'CRM';
    const sync=state.sync;
    const status=$('#crm-status');
    status.classList.toggle('info',!sync.enabled&&tab==='leads');
    status.textContent=sync.error||(!sync.enabled&&tab==='leads'?'Anfragen von der Website kommen in dieser Umgebung nicht automatisch an. Neue Leads legst du hier von Hand an.':'');
    const auto=!sync.enabled?'':`<span class="ko-auto">${icon('sync')}${sync.running?badge('processing','Abgleich läuft'):sync.lastSync?'Website-Abgleich '+esc(ago(sync.lastSync)==='heute'?dateTime(sync.lastSync).split(', ').pop()+' Uhr':dateTime(sync.lastSync)):'Noch nicht abgeglichen'}${sync.leadsEnabled===false?' · Anfragen aus':''}<button type="button" class="crm2-link" data-crm-action="sync"${sync.running?' disabled':''}>Jetzt abgleichen</button></span>`;
    const active=state.projects.filter(p=>!['contract','accounting'].includes(p.source));
    const groupsByContact=groups();
    $('#crm-counts').innerHTML='';
    if(tab==='customers'&&selected){
      const projects=groupsByContact.get(selected)||[],p=[...projects].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).find(x=>x.name);
      if(!p){selected=null;return render();}
      const value=key=>projects.find(x=>x[key])?.[key];
      const invoices=state.invoices.filter(i=>projects.some(x=>x.id===i.projectId));
      const total=invoices.filter(billed).reduce((n,i)=>n+i.amount,0),open=openAmount(invoices),paidSum=invoices.filter(billed).reduce((n,i)=>n+(i.amount-i.remaining),0);
      const appointment=projects.map(x=>x.date).filter(Boolean).sort().find(d=>d>=today())||projects.map(x=>x.date).filter(Boolean).sort().at(-1);
      const apptProject=projects.find(x=>x.date===appointment);
      const ordered=[...projects].sort((a,b)=>String(recent(b)).localeCompare(String(recent(a))));
      const dt=appointment?new Date(appointment+'T12:00:00'):null,soon=appointment&&appointment>=today()&&(dt-new Date())<30*864e5;
      content.innerHTML=`<button type="button" class="ko-btn ko-btn--ghost ko-btn--sm crm2-back" data-crm-action="all-customers" data-id="">${icon('back')}Alle Kunden</button>
        <div class="ko-file__head">${avatar(p.name,invoices.some(overdueDays))}<div class="crm2-grow"><div class="ko-file__name">${esc(p.name)}</div><div class="ko-muted crm2-contact">${esc([value('email'),value('phone'),value('address')?.split('\n').join(', ')].filter(Boolean).join(' · '))}</div></div>${badge(stageBadge[ordered[0].stage],stageLabels[ordered[0].stage])}</div>
        <div class="ko-file"><div class="crm2-main">${nextStep(projects,invoices)}${ordered.map(x=>projectSection(x,projects.length>1)).join('')}</div>
        <div class="crm2-side">
          <div class="ko-card crm2-stack"><div><div class="ko-label">Offen</div><div class="crm2-kpi num" style="color:${open>0?(invoices.some(overdueDays)?'var(--negative)':'var(--warning)'):'var(--text)'}">${money(open)}</div></div>
            <div class="crm2-pair"><span class="ko-muted">Berechnet gesamt</span><span class="num">${money(total)}</span></div><div class="crm2-pair"><span class="ko-muted">Bezahlt</span><span class="num">${money(paidSum)}</span></div>
            ${total>0?`<div class="ko-progress ko-progress--positive" style="--value:${Math.round(paidSum/total*100)}%"><span style="width:${Math.round(paidSum/total*100)}%"></span></div>`:''}</div>
          ${appointment?`<div class="ko-card crm2-stack"><div class="ko-label">Termin</div><div class="crm2-appt"><div class="ko-date${soon?' ko-date--soon':''}"><b>${dt.getDate()}</b><span>${esc(dt.toLocaleDateString('de-DE',{month:'short'}).replace('.',''))}</span></div><div>${esc(apptProject?.package||'Shooting')}<div class="ko-subtle crm2-small">${esc(dt.toLocaleDateString('de-DE',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))}</div></div></div></div>`:''}
          <div class="ko-card crm2-stack"><div class="ko-label">Quelle</div><div class="ko-chips">${[...new Set(projects.map(x=>x.source))].map(sourceTag).join('')}</div><div class="ko-subtle crm2-small">Kunde seit ${esc(date(projects.map(x=>x.createdAt).filter(Boolean).sort()[0]?.slice(0,10)))}</div></div>
        </div></div>`;
      return;
    }
    if(tab==='customers'){
      const cards=[...groupsByContact.entries()].filter(([,p])=>p.some(x=>matches(x.name,x.email,x.package))).sort(([,a],[,b])=>a[0].name.localeCompare(b[0].name,'de')).map(([id,p],n)=>{
        const invoices=state.invoices.filter(i=>p.some(x=>x.id===i.projectId)),late=invoices.some(overdueDays),open=openAmount(invoices);
        const total=invoices.filter(billed).reduce((s,i)=>s+i.amount,0),latest=[...p].sort((a,b)=>String(recent(b)).localeCompare(String(recent(a))))[0];
        const name=p.find(x=>x.name)?.name||p[0].name,last=p.map(recent).filter(Boolean).sort().at(-1);
        return `<article class="ko-contact crm2-row" data-crm-open="${esc(id)}" style="animation-delay:${Math.min(n,12)*40}ms"><div class="ko-contact__top">${avatar(name,late)}<div class="crm2-grow"><div class="ko-contact__name">${esc(name)}</div><div class="ko-subtle crm2-small">${esc([p.find(x=>x.email)?.email,'seit '+new Date(p.map(x=>x.createdAt).filter(Boolean).sort()[0]||Date.now()).toLocaleDateString('de-DE',{month:'short',year:'numeric'})].filter(Boolean).join(' · '))}</div></div>${badge(stageBadge[latest.stage],stageLabels[latest.stage])}</div>
          <div class="ko-contact__stats"><div><span class="ko-label">Berechnet</span><strong>${money(total)}</strong></div><div><span class="ko-label">Offen</span><strong style="color:${open>0?(late?'var(--negative)':'var(--warning)'):'inherit'}">${money(open)}</strong></div><div><span class="ko-label">Vorgänge</span><strong>${p.length}</strong></div></div>
          <div class="ko-contact__foot"><span>Letzter Kontakt ${esc(ago(last))}</span>${late?kbtn('Erinnern','customer',id,'primary'):kbtn('Öffnen','customer',id)}</div></article>`;
      });
      content.innerHTML=`<div class="crm2-contacts">${cards.join('')||'<div class="ko-empty"><p>Keine Kunden gefunden.</p></div>'}</div>`;
      return;
    }
    if(tab==='contracts'){
      const all=[...state.contracts].sort((a,b)=>String(b.date).localeCompare(String(a.date))).filter(d=>matches(d.reference,find(d.projectId)?.name,find(d.projectId)?.email));
      const filters={all:['Alle',()=>true],signed:['Unterschrieben',d=>!d.withdrawn],withdrawn:['Widerrufen',d=>d.withdrawn],assign:['Zuordnen',d=>d.assignmentOptions.length>0]};
      if(!filters[contractFilter])contractFilter='all';
      const list=all.filter(filters[contractFilter][1]);
      content.innerHTML=`<section class="ko-card crm2-panel"><div class="crm2-head"><h2>Verträge</h2>${auto}</div>
        <div class="ko-segment crm2-seg">${Object.entries(filters).filter(([k,[,f]])=>k==='all'||all.some(f)).map(([k,[label,f]])=>`<button type="button" data-crm-cfilter="${k}" aria-pressed="${k===contractFilter}">${label} <span class="ko-count">${all.filter(f).length}</span></button>`).join('')}</div>
        <div>${list.map(contractCard).join('')||'<div class="ko-empty"><p>Keine Verträge gefunden.</p></div>'}</div></section>`;
      return;
    }
    const stage=$('#crm-stage').value,inFilter=p=>stage==='all'||(stage?p.stage===stage:!['completed','archived'].includes(p.stage));
    const visible=active.filter(p=>matches(p.name,p.email,p.package)&&inFilter(p)).sort((a,b)=>String(recent(b)).localeCompare(String(recent(a))));
    const chip=(value,label,count)=>`<button type="button" class="ko-tag" data-crm-stagefilter="${value}" aria-pressed="${stage===value}">${label}${count!==undefined?` · ${count}`:''}</button>`;
    const chips=[chip('','Offen',active.filter(p=>!['completed','archived'].includes(p.stage)).length),...Object.entries(stageLabels).filter(([k])=>active.some(p=>p.stage===k)).map(([k,v])=>chip(k,v,active.filter(p=>p.stage===k).length)),chip('all','Alle')].join('');
    let n=0;
    const row=p=>{
      const isDue=due(p),facts=[sourceTag(p.source)];
      if(p.package||p.date)facts.push(`<span>${icon('calendar')}${esc([p.package,p.date?date(p.date):''].filter(Boolean).join(' '))}</span>`);
      if(p.nextStep)facts.push(`<span>Nächster Schritt: ${esc(p.nextStep)}</span>`);
      if(p.nextDate&&!isDue)facts.push(`<span>Wiedervorlage ${esc(shortDate(p.nextDate))}</span>`);
      facts.push(`<span class="ko-subtle">${esc(ago(recent(p)))}</span>`);
      return `<div class="ko-inquiry crm2-row" data-crm-open="${esc(p.contactId)}" style="animation-delay:${Math.min(n++,12)*50}ms">${avatar(p.name)}<div class="ko-inquiry__main"><div class="ko-inquiry__top">${esc(p.name)} ${isDue?badge('followup',p.nextDate===today()?'Wiedervorlage heute':'Wiedervorlage seit '+shortDate(p.nextDate)):badge(stageBadge[p.stage],stageLabels[p.stage])}</div><div class="ko-inquiry__facts">${facts.join('')}</div></div><div class="ko-inquiry__act">${kbtn(isDue?'Jetzt erledigen':p.stage==='new'?'Antworten':'Öffnen','customer',p.contactId,isDue?'primary':'secondary')}</div></div>`;
    };
    const group=(title,items)=>items.length?`<div><div class="ko-group-head"><h3>${title} <span class="ko-count">${items.length}</span></h3></div>${items.map(row).join('')}</div>`:'';
    const dueList=visible.filter(due),fresh=visible.filter(p=>!due(p)&&p.stage==='new'),running=visible.filter(p=>!due(p)&&['contacted','booked'].includes(p.stage)),closed=visible.filter(p=>!due(p)&&['completed','archived'].includes(p.stage));
    content.innerHTML=`<section class="ko-card crm2-panel"><div class="crm2-head"><h2>Leads</h2><button type="button" class="ko-btn ko-btn--primary ko-btn--sm" data-crm-action="new" data-id="">${icon('plus')}Neuen Lead anlegen</button></div>
      <div class="crm2-head"><div class="ko-chips">${chips}</div>${auto}</div>
      ${group('Wiedervorlage fällig',dueList)}${group('Neu',fresh)}${group('Laufend',running)}${group('Erledigt',closed)}
      ${visible.length?'':'<div class="ko-empty"><p>Keine Leads für diesen Filter.</p></div>'}</section>`;
  }
  async function refresh(){
    if(loading)return;
    loading=true;
    try{state=await apiCrm();render();}finally{loading=false;}
  }
  function showError(error){(dialog.open?$('#crm-dialog-error'):$('#crm-error')).textContent=error.message;}
  function showDialog(html){body.innerHTML=html;$('#crm-dialog-error').textContent='';if(!dialog.open)dialog.showModal();}
  function showLead(){
    showDialog(heading('Neuen Lead anlegen',`<form data-crm-form="lead"><div class="crm-fields">
      <label>Name<input name="name" required maxlength="120"></label><label>E-Mail<input type="email" name="email" maxlength="254"></label>
      <label>Telefon<input name="phone" maxlength="80"></label><label>Wunschpaket<input name="package" maxlength="120"></label>
      <label>Quelle<select name="source">${options({manual:'Manuell',whatsapp:'WhatsApp',phone:'Telefon',email:'Direktmail'},'manual')}</select></label>
      <label>Anfrage<textarea name="message" maxlength="3000"></textarea></label></div><button class="btn primary">Lead speichern</button></form>`));
  }
  async function showContractMail(id){
    const doc=state.contracts.find(d=>d.id===id),profiles=(await api('local/invoice-profiles')).profiles.filter(p=>p.invoiceDesign==='matchmaker-v1'&&p.passwordConfigured);
    if(!profiles.length)throw Error('Bitte das Matchmaker-Postfach unter Buchhaltung → Rechnungen verbinden.');
    contractPreview=null;
    showDialog(heading('Vertragskopie senden',`<form data-crm-form="contract-preview" data-id="${esc(id)}"><div class="crm-fields">
      <label>Absender<select name="profileId">${options(Object.fromEntries(profiles.map(p=>[p.id,p.from])),doc.profileId)}</select></label>
      <label>Empfänger<input name="to" type="email" required value="${esc(doc.email)}"></label>
      <label>Betreff<input name="subject" required value="Vertragskopie ${esc(doc.reference)}"></label>
      <label>Nachricht<textarea name="text" required maxlength="5000">Hallo,&#10;&#10;im Anhang findest du die Kopie deines unterschriebenen Vertrags.&#10;&#10;Viele Grüße&#10;Mark</textarea></label></div>
      <button class="btn primary">Vorschau öffnen</button></form>`));
  }
  document.addEventListener('click',event=>{
    const choice=event.target.closest('[data-workspace-choice]');
    if(!choice)return;
    const workspace=choice.dataset.workspaceChoice;
    document.body.dataset.workspace=workspace;
    root.hidden=workspace!=='crm';
    document.querySelectorAll('[data-workspace-choice]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.workspaceChoice===workspace)));
    if(workspace==='crm')refresh().catch(showError);
  });
  root.addEventListener('click',async event=>{
    const stageChip=event.target.closest('[data-crm-stagefilter]');
    if(stageChip){$('#crm-stage').value=stageChip.dataset.crmStagefilter;render();return;}
    const cf=event.target.closest('[data-crm-cfilter]');
    if(cf){contractFilter=cf.dataset.crmCfilter;render();return;}
    const opener=event.target.closest('[data-crm-open]');
    if(opener&&opener.dataset.crmOpen&&!event.target.closest('button,a,form,select,input,textarea,label')){tab='customers';selected=opener.dataset.crmOpen;render();window.scrollTo({top:0});return;}
    const tabButton=event.target.closest('[data-crm-tab]');
    if(tabButton){tab=tabButton.dataset.crmTab;selected=null;render();return;}
    const b=event.target.closest('[data-crm-action]');
    if(!b)return;
    const id=b.dataset.id;
    $('#crm-error').textContent='';
    b.disabled=true;
    try{
      switch(b.dataset.crmAction){
        case 'new':showLead();break;
        case 'sync':{
          const result=await apiCrm('/sync',{});
          await refresh();
          if(result.error)throw Error(result.error);
          break;
        }
        case 'customer':tab='customers';selected=id;render();window.scrollTo({top:0});break;
        case 'all-customers':selected=null;render();break;
        case 'contract-mail':await showContractMail(id);break;
        case 'contract-send':{
          const result=await apiCrm('/send',{token:contractPreview,confirm:true});
          contractPreview=null;
          if(result.state!=='sent'){
            showDialog(heading('Versandstatus',`<p>${esc(result.error||sendStates[result.state]||'Bitte den Verlauf prüfen.')}</p>`));
          }else{
            dialog.close();toast(result.archiveWarning||'Vertragskopie vom Mailserver angenommen.');
          }
          await refresh();break;
        }
        case 'new-invoice':{
          const p=find(id),profiles=(await api('local/invoice-profiles')).profiles;
          await loadInvoices();
          openInvoice(null,{crmProjectId:p.id,customer:p.name,customerEmail:p.email,customerAddress:p.address||'',...(p.date?{serviceDate:p.date}:{}),profileId:profiles.find(profile=>profile.invoiceDesign==='matchmaker-v1')?.id||''});
          break;
        }
        case 'final-draft':await loadInvoices();await invoiceDelivery.openFinalDraft(id);break;
        case 'edit-invoice':await loadInvoices();openInvoice(id);break;
        case 'invoice-mail':
        case 'receipt-mail':await loadInvoices();await invoiceDelivery.open(id,b.dataset.crmAction==='receipt-mail'?'receipt':undefined);break;
      }
    }catch(error){showError(error);}finally{b.disabled=false;}
  });
  root.addEventListener('submit',async event=>{
    const form=event.target,action=form.dataset.crmForm;
    if(!action)return;
    event.preventDefault();
    const submit=form.querySelector('button');
    if(submit.disabled)return;
    submit.disabled=true;
    const input=Object.fromEntries(new FormData(form)),id=form.dataset.id;
    try{
      if(action==='contract-preview'){
        const preview=await apiCrm('/contracts/'+encodeURIComponent(id)+'/preview',input);
        contractPreview=preview.token;
        showDialog(heading('Versandvorschau',`<div class="crm-card"><p>Von ${esc(preview.from)} · An ${esc(preview.to)} · BCC ${esc(preview.bcc)}</p><p><strong>${esc(preview.subject)}</strong></p><p>${esc(preview.text)}</p><p>Anhang ${esc(preview.attachment)}</p></div><div class="crm-actions">${button('Jetzt senden','contract-send',id,true)}${button('Zurück','contract-mail',id)}</div>`));
        return;
      }
      switch(action){
        case 'lead':await apiCrm('/leads',input);dialog.close();tab='leads';selected=null;$('#crm-stage').value='';$('#crm-search').value='';break;
        case 'assign-contract':await apiCrm('/assign-contract',{...input,id});break;
        default:await apiCrm('/'+action,{...input,projectId:id});
      }
      await refresh();
    }catch(error){showError(error);}finally{submit.disabled=false;}
  });
  for(const [id,event] of [['crm-search','input'],['crm-stage','change']])$('#'+id).addEventListener(event,render);
  for(const id of ['invoicedialog','invoicedelivery'])$('#'+id)?.addEventListener('close',()=>{if(!root.hidden)refresh().catch(showError);});
  // Im Hintergrund-Tab nicht abfragen; beim Zurückkehren sofort einmal laden.
  const poll=()=>{if(!document.hidden&&!root.hidden&&!selected&&!dialog.open&&!content.contains(document.activeElement))refresh().catch(showError);};
  setInterval(poll,15000);document.addEventListener('visibilitychange',poll);
})();
