(()=>{
 if(document.body.dataset.environment!=='main')return;
 const section=document.querySelector('#invoices');if(!section)return;
 const box=document.createElement('div');box.className='info';box.style.marginBottom='20px';
 const title=document.createElement('strong');title.textContent='Verträge von der Website';
 const status=document.createElement('p');status.setAttribute('role','status');
 const hint=document.createElement('p');hint.textContent='Abgeschlossene Verträge erscheinen automatisch als Rechnungsentwurf. Bitte vor dem Ausstellen den tatsächlichen Shootingtag prüfen. Der Versand erfolgt über „PDF / E-Mail“.';
 const button=document.createElement('button');button.className='btn small';button.textContent='Jetzt abgleichen';
 box.append(title,status,hint,button);section.prepend(box);let revision=null;
 async function update(){try{const r=await fetch('/api/local/contracts/status');if(!r.ok)return;const s=await r.json();box.hidden=!s.enabled;if(!s.enabled)return;
  status.textContent=s.error?'Übernahme ausstehend: '+s.error:s.lastSync?'Verbunden · '+s.lastSync.total+' Verträge übernommen · zuletzt '+new Date(s.lastSync.at).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}):'Der erste Abgleich läuft.';
  const next=JSON.stringify(s.contracts.map(c=>[c.id,c.invoiceId]));if(next!==revision&&!document.querySelector('dialog[open]')){revision=next;if(typeof loadInvoices==='function')await loadInvoices();if(typeof refreshWorkspace==='function')await refreshWorkspace();}
 }catch{status.textContent='Klarbuch-Verbindung unterbrochen. Nach dem nächsten Start werden Verträge nachgeholt.';}}
 button.onclick=async()=>{button.disabled=true;try{await fetch('/api/local/contracts/sync',{method:'POST'});await update();}finally{button.disabled=false;}};
 // Im Hintergrund-Tab nicht abfragen; beim Zurückkehren sofort einmal laden.
 update();setInterval(()=>{if(!document.hidden)update();},15000);window.addEventListener('focus',update);document.addEventListener('visibilitychange',()=>{if(!document.hidden)update();});
})();
