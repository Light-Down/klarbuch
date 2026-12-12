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
    <nav class="crm-tabs" aria-label="CRM">${Object.entries(tabs).map(([k,v])=>`<button type="button" data-crm-tab="${k}">${v}</button>`).join('')}</nav>
    <div class="crm-toolbar">
      <label id="crm-search-label">Suche<input id="crm-search" type="search" placeholder="Name, E-Mail, Paket …"></label>
      <label id="crm-stage-label">Status<select id="crm-stage"><option value="">Offene Vorgänge</option><option value="all">Alle Vorgänge</option>${options(stageLabels,'')}</select></label>
      <button type="button" class="btn primary" data-crm-action="new">Neuen Lead anlegen</button>
      <button type="button" class="btn" data-crm-action="sync">Jetzt abgleichen</button>
    </div>
    <p id="crm-status" class="crm-status" role="status"></p><p id="crm-error" class="crm-error" role="alert"></p>
    <div id="crm-counts" class="crm-counts"></div><div id="crm-content" class="crm-grid"></div>
    <dialog id="crm-dialog" aria-labelledby="crm-dialog-title"><div id="crm-dialog-body"></div><p id="crm-dialog-error" class="crm-error" role="alert"></p><form method="dialog"><button class="btn">Schließen</button></form></dialog>
  </main>`);
  const root=$('#crm'),content=$('#crm-content'),dialog=$('#crm-dialog'),body=$('#crm-dialog-body');
  let state={projects:[],invoices:[],contracts:[],notes:[],events:[],sync:{}},tab='leads',selected=null,contractPreview=null,loading=false;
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
  function contractCard(doc){
    const p=find(doc.projectId),base='/api/local/crm/contracts/'+encodeURIComponent(doc.id);
    return `<div class="crm-card"><h3>${esc(doc.reference)}</h3><p>${esc(p?.name)} · ${esc(date(doc.date?.slice(0,10)))} · ${doc.withdrawn?'Widerrufen':'Unterschrieben'}</p>
      ${doc.assignmentOptions.length?'<p class="crm-urgent">Vorgang zuordnen</p>':''}
      <div class="crm-actions">${link('PDF öffnen',base+'/pdf')}${link('Herunterladen',base+'/pdf?download=1')}
        ${doc.withdrawn?'':button('Vertragskopie senden','contract-mail',doc.id)}
        ${button('Kundenakte','customer',p?.contactId||'')}
      </div>
      ${doc.assignmentOptions.length?`<form data-crm-form="assign-contract" data-id="${esc(doc.id)}"><div class="crm-fields"><label>Vorgang<select name="projectId">${options(Object.fromEntries(doc.assignmentOptions.map(id=>[id,[find(id)?.package||'Anfrage',date(find(id)?.createdAt?.slice(0,10))].join(' · ')])),'')}</select></label></div><button class="btn">Zuordnen</button></form>`:''}</div>`;
  }
  function invoiceCard(row){
    const status=invoiceStatus(row),kind=invoiceKind(row);
    const settledAdvance=row.kind==='advance'&&row.number&&!row.historical&&row.status!=='cancelled'&&row.directPaid===row.amount;
    const paid=row.kind==='final'&&row.number&&!row.historical&&row.status!=='cancelled'&&row.remaining===0&&row.paidAmount>0;
    return `<div class="crm-card"><h3>${esc(row.number||'Entwurf')} · ${esc(kind)}</h3><p>${esc(status)} · ${money(row.amount)}${row.number&&row.kind!=='cancellation'&&row.status!=='cancelled'?' · Offen '+money(row.remaining):''}${row.remaining>0&&row.number&&row.dueDate?' · Fällig '+date(row.dueDate):''}</p>
      <div class="crm-actions">${row.number?link('Rechnung öffnen','/invoice/'+encodeURIComponent(row.id)):button('Entwurf bearbeiten','edit-invoice',row.id)}
      ${!row.historical&&row.status!=='cancelled'?button('Rechnung versenden','invoice-mail',row.id):''}
      ${settledAdvance?button('Schlussrechnung öffnen oder anlegen','final-draft',row.id):''}
      ${paid?button('Zahlungsbestätigung senden','receipt-mail',row.id):''}</div></div>`;
  }
  function projectCard(p){
    const invoices=state.invoices.filter(i=>i.projectId===p.id),docs=state.contracts.filter(d=>d.projectId===p.id);
    const events=[{date:p.createdAt,text:sourceLabels[p.source]+(p.message?' · '+p.message:'')},
      ...state.notes.filter(n=>n.projectId===p.id),...state.events.filter(e=>e.projectId===p.id)];
    const assignmentCandidates=state.invoices.filter(i=>i.projectId!==p.id&&find(i.projectId)?.source==='accounting');
    return `<article class="crm-card"><h2>${esc(p.package||'Shooting')} · ${esc(stageLabels[p.stage])}</h2><p>${esc([sourceLabels[p.source],p.date?'Termin '+date(p.date):'',p.nextStep].filter(Boolean).join(' · '))}</p>
      <form data-crm-form="project" data-id="${esc(p.id)}"><div class="crm-fields">
        <label>Status<select name="stage">${options(stageLabels,p.stage)}</select></label>
        <label>Wiedervorlage<input name="nextDate" type="date" value="${esc(p.nextDate||'')}"></label>
        <label>Nächster Schritt<input name="nextStep" maxlength="250" value="${esc(p.nextStep||'')}"></label></div><button class="btn">Speichern</button></form>
      <details open><summary>Rechnungen (${invoices.length})</summary><div class="crm-grid">${invoices.map(invoiceCard).join('')}</div>
        <div class="crm-actions">${button('Rechnungsentwurf anlegen','new-invoice',p.id,true)}</div>
        ${assignmentCandidates.length?`<details><summary>Bestehende Rechnung zuordnen</summary><form data-crm-form="assign-invoice" data-id="${esc(p.id)}"><div class="crm-fields"><label>Rechnung<select name="id" required><option value="">Bitte auswählen</option>${options(Object.fromEntries(assignmentCandidates.map(i=>[i.id,[i.number||'Entwurf',find(i.projectId)?.name,date(i.date)].join(' · ')])),'')}</select></label></div><button class="btn">Zuordnen</button></form></details>`:''}
      </details><details><summary>Verträge (${docs.length})</summary><div class="crm-grid">${docs.map(contractCard).join('')}</div></details>
      <details><summary>Verlauf und Notizen</summary>
        ${events.sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(n=>`<p><strong>${esc(dateTime(n.date))}</strong> · ${esc(n.text)}${n.state?' · '+esc(sendStates[n.state]):''}</p>`).join('')}
        <form data-crm-form="notes" data-id="${esc(p.id)}"><div class="crm-fields"><label>Notiz<textarea name="text" required maxlength="3000"></textarea></label></div><button class="btn">Notiz speichern</button></form></details></article>`;
  }
  function render(){
    root.querySelectorAll('[data-crm-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.crmTab===tab)));
    $('#crm-stage-label').hidden=tab!=='leads';
    $('#crm-search-label').hidden=tab==='customers'&&!!selected;
    $('#crm-crumb').textContent=tabs[tab];
    root.querySelector('[data-crm-action=new]').hidden=tab!=='leads';
    const sync=state.sync;
    const syncButton=root.querySelector('[data-crm-action=sync]');
    syncButton.hidden=!sync.enabled||tab==='customers';
    syncButton.disabled=!sync.enabled||sync.running;
    const status=$('#crm-status');
    status.classList.toggle('info',!sync.enabled&&tab==='leads');
    status.textContent=sync.error||(sync.running?'Abgleich mit der Website läuft …':!sync.enabled?(tab==='leads'?'Anfragen von der Website kommen in dieser Umgebung nicht automatisch an. Neue Leads legst du hier von Hand an.':''):sync.lastSync?`Zuletzt mit der Website abgeglichen: ${dateTime(sync.lastSync)}${sync.leadsEnabled?'':' · Website-Anfragen werden nicht übernommen'}`:'Noch nicht mit der Website abgeglichen.');
    const due=p=>p.nextDate&&p.nextDate<=today()&&!['completed','archived'].includes(p.stage);
    const active=state.projects.filter(p=>!['contract','accounting'].includes(p.source));
    const groupsByContact=groups();
    $('#crm-counts').innerHTML=tab==='leads'?`<span>${active.filter(p=>p.stage==='new').length} neu</span><span>${active.filter(due).length} zur Wiedervorlage</span>`:'';
    if(tab==='customers'&&selected){
      const projects=groupsByContact.get(selected)||[],p=[...projects].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).find(x=>x.name);
      if(!p){selected=null;return render();}
      const value=key=>projects.find(x=>x[key])?.[key];
      const invoices=state.invoices.filter(i=>projects.some(x=>x.id===i.projectId));
      content.innerHTML=`<div class="crm-actions">${button('Alle Kunden','all-customers','')}</div><div class="crm-card"><h2>${esc(p.name)}</h2><p>${esc([value('email'),value('phone'),value('address')].filter(Boolean).join(' · '))}</p><p>Offener Rechnungsbetrag <strong>${money(openAmount(invoices))}</strong></p></div>${projects.map(projectCard).join('')}`;
      return;
    }
    if(tab==='customers'){
      content.innerHTML=[...groupsByContact.entries()].filter(([,p])=>p.some(x=>matches(x.name,x.email,x.package))).sort(([,a],[,b])=>a[0].name.localeCompare(b[0].name,'de')).map(([id,p])=>`<article class="crm-card"><h2>${esc(p[0].name)}</h2><p>${esc([p.find(x=>x.email)?.email,p.length+' '+(p.length===1?'Vorgang':'Vorgänge')].filter(Boolean).join(' · '))}</p><div class="crm-actions">${button('Kundenakte öffnen','customer',id)}</div></article>`).join('')||'<p>Keine Kunden gefunden.</p>';
      return;
    }
    if(tab==='contracts'){
      content.innerHTML=[...state.contracts].sort((a,b)=>String(b.date).localeCompare(String(a.date))).filter(d=>matches(d.reference,find(d.projectId)?.name,find(d.projectId)?.email)).map(contractCard).join('')||'<p>Keine Verträge gefunden.</p>';
      return;
    }
    const stage=$('#crm-stage').value,ranking=p=>p.stage==='new'?0:due(p)?1:2;
    content.innerHTML=active.filter(p=>matches(p.name,p.email,p.package)&&(stage==='all'||(stage?p.stage===stage:!['completed','archived'].includes(p.stage)))).sort((a,b)=>ranking(a)-ranking(b)||String(recent(b)).localeCompare(String(recent(a)))).map(p=>`<article class="crm-card"><h2>${esc(p.name)} · ${esc(stageLabels[p.stage])}</h2><p>${esc([sourceLabels[p.source],p.package,p.email].filter(Boolean).join(' · '))}</p><p>Letzte Aktivität ${esc(dateTime(recent(p)))}${p.nextStep?' · '+esc(p.nextStep):''}</p>${p.nextDate?`<p class="${due(p)?'crm-urgent':''}">Wiedervorlage ${date(p.nextDate)}</p>`:''}<div class="crm-actions">${button('Kundenakte öffnen','customer',p.contactId)}</div></article>`).join('')||'<p>Keine Leads für diesen Filter.</p>';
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
        case 'customer':tab='customers';selected=id;render();break;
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
