// Presentation only: preserve the existing event handlers and IDs.
(() => {
  const paths={plus:'M12 5v14M5 12h14',export:'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',file:'M14 3H6v18h12V7zm0 0v4h4M8 12h6m-6 4h6',arrow:'M5 12h14m-5-5 5 5-5 5',check:'m5 12 4 4L19 6'};
  function icon(kind){const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.7');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');svg.classList.add('ui-icon');const path=document.createElementNS(ns,'path');path.setAttribute('d',paths[kind]);svg.append(path);return svg;}
  function polish(){
    const lines=document.querySelector('#invoicelines');
    if(lines){
      lines.parentElement.classList.add('atelier-invoice-lines');
      document.querySelector('#invoicetotal')?.parentElement.classList.add('atelier-invoice-total');
    }
    for(const b of document.querySelectorAll('.btn')){
      const text=Array.from(b.childNodes).find(n=>n.nodeType===3&&/^[\s]*[＋+↥▤↗]/u.test(n.textContent));
      if(text){const glyph=text.textContent.trim()[0];text.textContent=text.textContent.replace(/^[\s]*[＋+↥▤↗]\s*/u,'');b.prepend(icon(glyph==='＋'||glyph==='+'?'plus':glyph==='↥'?'export':'file'));}
    }
    for(const wrap of document.querySelectorAll('.tablewrap')){
      wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','Buchungstabelle, seitlich scrollbar für weitere Spalten und Aktionen');
      if(!wrap.previousElementSibling?.classList.contains('table-scroll-hint')){const hint=document.createElement('p');hint.className='table-scroll-hint';hint.textContent='Weitere Spalten und Aktionen: Tabelle seitlich wischen →';wrap.before(hint);}
    }

  }
  let scheduled=false;
  const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;observer.disconnect();polish();observer.observe(document.body,{childList:true,subtree:true});});});
  const mobile=document.querySelector('.navmobile');
  const order=['overview','invoices','entries','receipts','report','month','taxes','history','assets','settings','guide'];
  const extra=mobile?[...mobile.querySelectorAll('button:not([data-page])')]:[];
  if(mobile)for(const id of order){const b=mobile.querySelector('[data-page="'+id+'"]');if(b)mobile.append(b);}
  if(mobile)extra.forEach(b=>mobile.append(b));
  if(mobile){
    const more=document.createElement('button');more.className='mobile-more';more.setAttribute('aria-label','Weitere Navigationsbereiche anzeigen');more.append(icon('arrow'));const label=document.createElement('span');label.textContent='Mehr';more.append(label);
    more.onclick=()=>{const end=mobile.scrollLeft>=mobile.scrollWidth-mobile.clientWidth-8;mobile.scrollTo({left:end?0:mobile.scrollLeft+mobile.clientWidth-70,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};
    mobile.addEventListener('scroll',()=>{const end=mobile.scrollLeft>=mobile.scrollWidth-mobile.clientWidth-8;label.textContent=end?'Zurück':'Mehr';more.setAttribute('aria-label',end?'Erste Navigationsbereiche anzeigen':'Weitere Navigationsbereiche anzeigen');more.querySelector('svg').style.transform=end?'rotate(180deg)':'';});
    document.body.append(more);
  }
  // Derive the history caption from the visible invoice row, without data writes.
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-paymenthistory]');
    if(!button)return;
    const history=document.querySelector('#paymenthistory');
    const title=button.closest('.invoiceitem')?.querySelector('strong')?.textContent;
    if(!history||!title)return;
    let caption=history.previousElementSibling;
    if(!caption?.classList.contains('atelier-history-context')){
      caption=document.createElement('p');caption.className='atelier-history-context';history.before(caption);
    }
    caption.textContent=title;
  });
  polish();observer.observe(document.body,{childList:true,subtree:true});
})();
