(()=>{
 // Steuerseite: zuerst die eine Zahl (Nachzahlung oder Erstattung), dann der Weg dorthin,
 // dann die wenigen Werte, die man bis Jahresende anpasst. Monatsdaten liegen eingeklappt darunter.
 const link=document.createElement('link');link.rel='stylesheet';link.href='/income-tax.css';document.head.append(link);
 const section=document.createElement('section');section.id='taxes';section.className='hide';document.querySelector('main').insertBefore(section,document.querySelector('main footer'));
 const originalNavigate=navigate;
 navigate=p=>{section.classList.toggle('hide',p!=='taxes');if(p!=='taxes'){originalNavigate(p);return;}originalNavigate('overview');document.querySelector('#overview').classList.add('hide');section.classList.remove('hide');page='taxes';document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page==='taxes'));$('#title').textContent='Deine Steuern '+year()+'.';$('#subtitle').textContent='Was voraussichtlich fällig wird und was du dafür zurücklegen solltest.';$('#crumb').textContent='Steuern';$('#add').classList.add('hide');$('#export').classList.add('hide');loadTax();};
 for(const nav of document.querySelectorAll('.nav,.navmobile')){const b=document.createElement('button');b.dataset.page='taxes';b.title='Steuern';b.setAttribute('aria-label','Steuern');b.innerHTML='<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M7 3h10v18H7zM10 7h4M10 11h4M10 15h1m3 0h0"/></svg></span><span class="navtext">Steuern</span>';nav.append(b);}

 const months=['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
 const primaryFields=[['gross','Gesamtbrutto'],['taxableGross','Steuer-Brutto'],['wageTax','Lohnsteuer'],['churchTax','Kirchensteuer'],['soli','Soli'],['miniGross','Minijob brutto']];
 const socialFields=[['pension','Rente'],['health','Kranken'],['care','Pflege'],['unemployment','Arbeitslosen']];
 const miniFields=[['miniWageTax','Minijob Lohnsteuer'],['miniChurchTax','Minijob Kirchensteuer'],['miniSoli','Minijob Soli'],['miniPension','Minijob eigene Rente']];
 // Die Werte, die man im Jahr wirklich anfasst.
 const quickFields=[['plannedIncome','Erwartete Einnahmen bis Jahresende','Noch nicht gebuchte Aufträge'],['plannedExpense','Noch fehlende Ausgaben','Kamera, Software, Fahrten, Telefon …'],['plannedDepreciation','Abschreibungen','Teure Geräte, verteilt auf mehrere Jahre'],['employmentExpenses','Werbungskosten Hauptjob','Unter 1.230 € zählt die Pauschale'],['unionDues','Gewerkschaftsbeitrag im Jahr','Zählt seit 2026 zusätzlich zur Pauschale'],['savedReserve','Schon zurückgelegt','Geld, das du für die Steuer beiseitegelegt hast']];
 const extraFields=[['otherSpecial','Weitere Sonderausgaben, z. B. Spenden'],['otherDeductions','Weitere bestätigte Abzüge'],['otherInsurance','Weitere Versicherungsbeiträge'],['extraChurchPaid','Zusätzlich gezahlte Kirchensteuer'],['churchRefunds','Erstattete Kirchensteuer'],['employerPension','Arbeitgeberanteil Rente (optional)'],['advanceIncomeTax','Einkommensteuer-Vorauszahlungen'],['advanceChurchTax','Kirchensteuer-Vorauszahlungen'],['advanceSoli','Soli-Vorauszahlungen']];
 const annualFields=[...quickFields,...extraFields];
 const scenarioName={flat:'Minijob pauschal versteuert',individual:'Minijob über Steuerklasse'};

 const FIRST_YEAR=2026;let input=null,dirty=false,loading=false,saving=false,requestId=0,previewId=0,previewTimer=0,view='flat',last=null,carried=null;
 const request=async(path,body)=>{const r=await fetch('/api/local/income-tax'+path+'?year='+(input?.year||year()),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();if(!r.ok)throw Error(data.error||'Die Steuerplanung konnte nicht geladen werden.');return data;};
 const euro=c=>c==null?'':(c/100).toFixed(2);
 const whole=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(Math.round(c/100));
 const countInput=(k,value,max,label)=>`<input type="number" inputmode="numeric" min="0" max="${max}" step="1" data-count="${k}" value="${value||''}" aria-label="${esc(label)}" placeholder="0">`;
 const amountInput=(attrs,value,label,placeholder='0,00')=>`<input type="number" inputmode="decimal" min="0" max="9999999" step="0.01" ${attrs} value="${euro(value)}" aria-label="${esc(label)}" placeholder="${esc(placeholder)}">`;

 const monthTable=(data,fields,withState,label)=>`<div class="tablewrap" tabindex="0" role="region" aria-label="${esc(label)}, seitlich scrollbar"><table class="tax-months"><thead><tr><th>Monat</th>${withState?'<th>Stand</th>':''}${fields.map(([,l])=>'<th>'+esc(l)+'</th>').join('')}</tr></thead><tbody>${data.map(m=>`<tr data-tax-state="${m.state}"><th scope="row">${months[m.month-1]}</th>${withState?`<td><select data-month="${m.month}" data-state aria-label="${months[m.month-1]} · Stand">${[['actual','Abgerechnet'],['planned','Geplant'],['missing','Noch offen'],['none','Kein Einkommen']].map(([v,l])=>`<option value="${v}" ${m.state===v?'selected':''}>${l}</option>`).join('')}</select></td>`:''}${fields.map(([k,l])=>'<td>'+amountInput(`data-month="${m.month}" data-field="${k}"`,m[k],months[m.month-1]+' · '+l+' in Euro')+'</td>').join('')}</tr>`).join('')}</tbody></table></div>`;

 // ---- Homeoffice-Tage als Kalender ----
 // Das Finanzamt will die einzelnen Tage sehen. Ein Klick auf einen Tag trägt ihn ein oder nimmt ihn wieder heraus.
 let homeDates=new Set(),homeMonth=0;
 const isoDay=(y,m,d)=>y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');
 const germanDay=d=>d.slice(8)+'.'+d.slice(5,7)+'.'+d.slice(0,4);
 const todayIso=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function renderHome(focus){const box=$('#tax-home');if(!box)return;const y=input.year,first=(new Date(Date.UTC(y,homeMonth,1)).getUTCDay()+6)%7,length=new Date(Date.UTC(y,homeMonth+1,0)).getUTCDate(),today=todayIso();
  const total=Number(section.querySelector('[data-count="homeOfficeDays"]').value||0),n=homeDates.size;
  const inMonth=[...homeDates].filter(d=>Number(d.slice(5,7))===homeMonth+1).length;
  box.innerHTML=`<div class="tax-home-head"><button class="btn small" type="button" data-home-step="-1" aria-label="Vorheriger Monat" ${homeMonth===0?'disabled':''}>‹</button><strong aria-live="polite">${months[homeMonth]} ${y}</strong><button class="btn small" type="button" data-home-step="1" aria-label="Nächster Monat" ${homeMonth===11?'disabled':''}>›</button></div>
   <div class="tax-home-grid" role="group" aria-label="Homeoffice-Tage im ${months[homeMonth]} ${y}">${['Mo','Di','Mi','Do','Fr','Sa','So'].map(d=>`<span class="tax-home-name" aria-hidden="true">${d}</span>`).join('')}${'<span></span>'.repeat(first)}${Array.from({length},(_,i)=>{const d=isoDay(y,homeMonth,i+1);return `<button type="button" data-home-day="${d}" aria-pressed="${homeDates.has(d)}" aria-label="${i+1}. ${months[homeMonth]}" ${d>today&&!homeDates.has(d)?'disabled':''}>${i+1}</button>`;}).join('')}</div>
   <p class="tax-home-state ${n<total?'is-open':''}">${n<total?`${n} von ${total} Tagen haben ein Datum. ${total-n===1?'Einer fehlt':(total-n)+' fehlen'} noch als Nachweis.`:n?`Alle ${n} Tage sind mit Datum eingetragen.`:'Noch kein Tag eingetragen.'}${inMonth?` Im ${months[homeMonth]}: ${inMonth}.`:''}</p>`;
  if(focus)box.querySelector(focus)?.focus();}
 function homeClick(e){const step=e.target.closest('[data-home-step]'),day=e.target.closest('[data-home-day]');
  if(step){homeMonth=Math.min(11,Math.max(0,homeMonth+Number(step.dataset.homeStep)));renderHome(`[data-home-step="${step.dataset.homeStep}"]`);return;}
  if(!day)return;const d=day.dataset.homeDay,count=section.querySelector('[data-count="homeOfficeDays"]'),total=Number(count.value||0),complete=total===Math.min(210,homeDates.size);
  if(homeDates.has(d))homeDates.delete(d);else homeDates.add(d);
  // Hatten schon alle Tage ein Datum, zählt die Zahl mit. Sonst bekommt nur einer der alten Tage sein Datum.
  if(complete||homeDates.size>total)count.value=Math.min(210,homeDates.size)||'';
  renderHome(`[data-home-day="${d}"]`);changed();}
 function evidenceHtml(data,yr,list=[]){if(!data)return '';const main=data.main.filter(r=>r.period.startsWith(String(yr))),mini=data.minijob.filter(r=>r.period.startsWith(String(yr))),fmt=p=>p.slice(5)+'/'+p.slice(0,4),date=d=>d.slice(8)+'.'+d.slice(5,7)+'.'+d.slice(0,4);if(!main.length&&!mini.length)return '';return `<details class="tax-evidence"><summary>Eingelesene Abrechnungen (${main.length+mini.length})</summary><p>Nachberechnungen sind abgeglichen und nicht doppelt gezählt. Die Originale bleiben im Quellordner.</p><div class="tablewrap" tabindex="0" role="region" aria-label="Eingelesene Hauptjob-Abrechnungen"><table class="tax-figures"><thead><tr><th>Monat</th><th>Gesamtbrutto</th><th>Steuer-Brutto</th><th>Netto</th><th>Auszahlung</th></tr></thead><tbody>${main.map(r=>`<tr><td>${fmt(r.period)}</td><td>${money(r.gross)}</td><td>${money(r.taxableGross)}</td><td>${money(r.net)}</td><td>${money(r.payout)}</td></tr>`).join('')}</tbody></table></div>${mini.length?`<h3>Minijob laut Kontoauszug</h3><div class="tablewrap" tabindex="0" role="region" aria-label="Minijob-Auszahlungen"><table class="tax-figures"><thead><tr><th>Abrechnungsmonat</th><th>Eingang</th><th>Betrag</th></tr></thead><tbody>${mini.map(r=>`<tr><td>${fmt(r.period)}</td><td>${date(r.date)}</td><td>${money(r.amount)}</td></tr>`).join('')}</tbody></table></div>`:''}</details>`;}

 function renderForm(data){input=data.input;dirty=false;last=data.result;carried=data.carriedFrom||null;
  view=input.minijobTaxation==='individual'?'individual':'flat';
  section.innerHTML=`<div class="panel ko-card ko-tax tax-hero tax2-hero" id="tax-hero" aria-live="polite"></div>
  <div class="tax-columns">
   <div class="panel"><h2>So kommt die Zahl zustande</h2><div id="tax-breakdown"></div></div>
   <div class="panel tax-adjust"><h2>Bis Jahresende anpassen</h2><p>Die Vorschau rechnet sofort mit. Gespeichert wird erst mit dem Knopf.</p>
    ${suggestionHtml(data.suggestions)}
    <div class="tax-fields">${quickFields.map(([k,l,hint])=>`<label>${esc(l)}${amountInput(`data-annual="${k}"`,input[k],l)}<small>${esc(hint)}</small></label>`).join('')}</div>
    <h3>Pauschalen und anteilige Kosten</h3>
    <div class="tax-fields">
     <label>Homeoffice-Tage${countInput('homeOfficeDays',input.homeOfficeDays,210,'Homeoffice-Tage')}<small>Tage, an denen du zu Hause fürs Geschäft gearbeitet hast. Hast du dafür keinen anderen Arbeitsplatz, zählt auch ein Tag, an dem du beim Hauptjob oder beim Kunden warst. 6 € pro Tag, höchstens 210 Tage. Wähle die Tage unten im Kalender aus, das Finanzamt kann die Daten verlangen.</small></label>
     <label>Handy und Internet im Monat${amountInput('data-shared="sharedMonthly"',input.sharedMonthly,'Handy und Internet im Monat')}<small>Zusammen, z. B. Handyvertrag plus Internet</small></label>
     <label>Davon geschäftlich in %${countInput('sharedPercent',input.sharedPercent,100,'Geschäftlicher Anteil in Prozent')}<small>Ehrlich schätzen und kurz notieren, warum</small></label>
     <label>Für wie viele Monate${countInput('sharedMonths',input.sharedMonths,12,'Monate mit geschäftlicher Nutzung')}<small>Seit du das Geschäft betreibst</small></label>
    </div>
    <h3>Homeoffice-Kalender</h3>
    <div class="tax-home" id="tax-home"></div>
    <div class="tax-switches">
     <label class="tax-check"><input type="checkbox" id="tax-church" ${input.church?'checked':''}> Kirchensteuer (Hessen, 9 %)</label>
     <label class="tax-check"><input type="checkbox" id="tax-costs" ${input.businessComplete?'checked':''}> Alle Geschäftsausgaben sind gebucht</label>
    </div>
    <div class="tax-actions"><button class="ko-btn ko-btn--primary" id="tax-save" type="button">Speichern</button><span id="tax-state" role="status"></span></div>
    <p class="err" id="tax-error" role="alert"></p>
   </div>
  </div>
  <div class="panel tax-elster" id="tax-elster"></div>
  <div class="panel" id="tax-stored"></div>
  <details class="panel tax-more"><summary>Lohn, Sozialbeiträge und weitere Abzüge</summary>
   <p class="tax-more-lead">Nur nötig, wenn sich etwas an deinen Lohnabrechnungen ändert oder du Vorauszahlungen, Spenden oder andere Abzüge hast. Die Werte sind schon aus deinen Abrechnungen übernommen.</p>
   <h3>Lohnabrechnungen Monat für Monat</h3>
   <p>Werte aus deinen Gehaltsabrechnungen. Gesamtbrutto inklusive steuerfreier Bezüge; ein leeres Steuer-Brutto übernimmt das Gesamtbrutto.</p>
   ${evidenceHtml(data.payrollEvidence,input.year,input.months)}
   ${monthTable(input.months,primaryFields,true,'Einkommen pro Monat')}
   <h3>Eigene Sozialbeiträge</h3>${monthTable(input.months,socialFields,false,'Sozialbeiträge pro Monat')}
   <div class="tax-actions"><button class="ko-btn ko-btn--secondary" id="tax-zeros" type="button">Leere Abzüge als 0 übernehmen</button></div>
   <h3>Weitere Abzüge und Vorauszahlungen</h3>
   <select id="tax-insurance" aria-label="Krankenversicherung" class="tax-insurance">${[['statutorySickpay','Gesetzlich versichert mit Krankengeld'],['statutoryNoSickpay','Gesetzlich ohne Krankengeld'],['privateBasic','Privat, nur Basisanteil']].map(([v,l])=>`<option value="${v}" ${input.insurance===v?'selected':''}>${l}</option>`).join('')}</select>
   <div class="tax-fields">${extraFields.map(([k,l])=>`<label>${esc(l)}${amountInput(`data-annual="${k}"`,input[k],l,k==='employerPension'?'wie dein Anteil':'0,00')}</label>`).join('')}</div>
  </details>
  <p class="tax-disclaimer">Schätzung nach Tarif ${data.result.tariffYear||input.year}${data.result.provisional?' (Tarif '+input.year+' noch nicht beschlossen)':''} für Einzelveranlagung ohne Kinder. Keine Steuerberatung.</p>`;
  section.querySelectorAll('input,select').forEach(el=>el.addEventListener('input',changed));
  section.querySelectorAll('[data-state]').forEach(el=>el.addEventListener('change',()=>{if(el.value==='none')section.querySelectorAll(`input[data-month="${el.dataset.month}"]`).forEach(x=>x.value='0.00');changed();}));
  $('#tax-zeros').onclick=()=>{for(const m of input.months){const state=section.querySelector(`[data-state][data-month="${m.month}"]`).value;if(!['actual','planned'].includes(state))continue;section.querySelectorAll(`input[data-month="${m.month}"]`).forEach(x=>{if(!['gross','taxableGross','miniGross'].includes(x.dataset.field)&&x.value==='')x.value='0.00';});}changed();};
  homeDates=new Set(input.homeOfficeDates||[]);homeMonth=input.year===Number(todayIso().slice(0,4))?Number(todayIso().slice(5,7))-1:0;renderHome();
  $('#tax-home').addEventListener('click',homeClick);section.querySelector('[data-count="homeOfficeDays"]').addEventListener('input',()=>renderHome());
  $('#tax-save').onclick=save;
  const take=$('#tax-suggest');if(take)take.onclick=()=>{const sg=data.suggestions;const set=(k,c)=>{const el=section.querySelector(`[data-annual="${k}"]`);if(el)el.value=euro(c);};set('plannedIncome',sg.income);set('plannedExpense',sg.expense);take.textContent='Übernommen';take.disabled=true;changed();};
  render(data.result,null);renderElster(data.elster);preview();
 }

 function readInput(){const value=structuredClone(input);const amount=(s,nullable=false)=>s===''&&nullable?null:Math.round(Number(s)*100);
  for(const m of value.months){m.state=section.querySelector(`[data-state][data-month="${m.month}"]`).value;for(const [k] of [...primaryFields,...socialFields,...miniFields]){const el=section.querySelector(`input[data-month="${m.month}"][data-field="${k}"]`);if(el)m[k]=amount(el.value,true);}}
  for(const [k] of annualFields)value[k]=amount(section.querySelector(`[data-annual="${k}"]`).value,k==='employerPension');
  for(const el of section.querySelectorAll('[data-count]'))value[el.dataset.count]=el.value===''?0:Math.round(Number(el.value));value.sharedMonthly=amount(section.querySelector('[data-shared="sharedMonthly"]').value||'0');
  value.homeOfficeDates=[...homeDates].sort();value.homeOfficeDays=Math.max(value.homeOfficeDays,Math.min(210,homeDates.size));value.insurance=$('#tax-insurance').value;value.church=$('#tax-church').checked;value.businessComplete=$('#tax-costs').checked;return value;}

 function changed(){dirty=true;$('#tax-state').textContent='Nicht gespeichert';clearTimeout(previewTimer);previewTimer=setTimeout(preview,350);}

 // Vorschau plus Grenzbetrachtung: was kosten 100 € mehr Gewinn?
 async function preview(){const id=++previewId;let value;try{value=readInput();}catch{return;}
  try{const [now,more]=await Promise.all([request('/calculate',value),request('/calculate',{...value,plannedIncome:value.plannedIncome+10000})]);if(id!==previewId)return;$('#tax-error').textContent='';last=now.result;render(now.result,more.result);renderElster(now.elster);}
  catch(e){if(id===previewId)$('#tax-error').textContent=e.message;}}

 const pick=(r,id)=>r.scenarios.find(s=>s.id===id)||r.scenarios[0];
 function render(r,more){
  const ids=r.scenarios.map(s=>s.id);if(!ids.includes(view))view=ids[0];
  const s=pick(r,view),owed=s.owed,both=r.scenarios.length>1;
  const range=both?r.scenarios.map(x=>x.owed):[owed],lo=Math.min(...range),hi=Math.max(...range);
  const verdict=v=>v>0?'Nachzahlung':v<0?'Erstattung':'nichts zu zahlen';
  const headline=both&&lo!==hi?(lo>=0?`${whole(lo)} bis ${whole(hi)} Nachzahlung`:`zwischen ${whole(Math.abs(lo))} Erstattung und ${whole(hi)} Nachzahlung`):owed===0?'nichts zu zahlen':`${whole(Math.abs(owed))} ${verdict(owed)}`;
  const marginal=more?Math.max(0,pick(more,view).withBusiness.total-s.withBusiness.total):null;
  const cause=s.withoutBusiness.total===0&&s.withBusiness.total>0?'Dein Gehalt allein bleibt steuerfrei. Die Steuer entsteht durch den Gewinn aus deinem Geschäft.':s.withBusiness.total===0?'Dein Einkommen liegt insgesamt unter dem Grundfreibetrag.':`Davon gehen ${whole(s.additionalBusinessTax)} auf dein Geschäft zurück.`;
  const paidAll=Object.values(s.expectedPaid).reduce((a,b)=>a+b,0),yearTax=s.withBusiness.total,cover=yearTax?Math.min(100,Math.round(paidAll/yearTax*100)):100;
  const info='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>';
  const revenue=r.business?.income||0,gewerbe=24500*100,klein=25000*100;
  const callout=r.profit>=gewerbe?`Dein Gewinn liegt mit ${whole(r.profit)} über dem Gewerbesteuer-Freibetrag von 24.500 €. Auf den Teil darüber fällt Gewerbesteuer an; sie wird größtenteils auf die Einkommensteuer angerechnet.`:`Gewerbesteuer fällt erst ab 24.500 € Gewinn an. Dein Gewinn ${r.year}: ${whole(r.profit)}, also noch ${whole(gewerbe-r.profit)} Luft.`;
  $('#tax-hero').innerHTML=`<div class="tax2-head"><div><div class="ko-label">Ergebnis ${r.year}</div><h2 class="tax2-amount ${owed>0?'is-due':owed<0?'is-refund':''}">${esc(headline)}</h2><p class="tax2-cause">${esc(cause)}</p></div>${s.reserve>0?`<span class="ko-badge ko-badge--open">Rücklage reicht noch nicht</span>`:`<span class="ko-badge ko-badge--done">Rücklage reicht</span>`}</div>
   ${r.provisional?`<p class="ko-callout">${info}<span>${esc(r.warnings[0])}</span></p>`:''}${carried?`<p class="ko-callout">${info}<span>Noch keine Lohnabrechnung für ${r.year} gespeichert: Gerechnet wird mit dem Durchschnittslohn aus ${carried} als Plan. Sobald du speicherst oder Abrechnungen einliest, gelten deine Werte.</span></p>`:''}
   <div class="ko-tax__cover"><div><span class="ko-label">Geschätzte Jahressteuer</span><strong>≈ ${whole(yearTax)}</strong><span class="ko-subtle tax2-small">Einkommen- und Kirchensteuer${s.withBusiness.soli?', Soli':''}</span></div>
    <div><span class="ko-label">Schon gezahlt</span><strong>${whole(paidAll)}</strong><span class="ko-subtle tax2-small">vom Lohn abgezogen</span></div>
    <div class="tax2-reserve"><span class="ko-label">Noch zurücklegen</span><strong style="color:${s.reserve>0?'var(--planned)':'var(--text)'}">${whole(s.reserve)}</strong><span class="ko-subtle tax2-small">${s.reserve>0?whole(s.monthlyReserve)+' pro Monat bis Dezember':'nichts offen'}</span></div></div>
   <div class="ko-meter"><div class="ko-meter__head tax2-meterhead"><span>Steuer gedeckt</span><span class="num">${whole(paidAll)} von ${whole(yearTax)}</span></div><div class="ko-meter__track"><div class="ko-meter__fill${cover<100?' tax2-fill--planned':''}" style="width:${cover}%"></div></div><div class="ko-meter__legend"><span>${cover>=100?'Durch Lohnsteuer gedeckt':'Rest kommt aus der Rücklage'}</span><span>${cover<100?'fehlen '+whole(Math.max(0,yearTax-paidAll)):''}</span></div></div>
   <div class="tax2-meta"><div><span class="ko-label">Je 100 € mehr Gewinn</span><b>${marginal==null?'…':'≈ '+whole(marginal)}</b><span class="ko-subtle tax2-small">Steuer obendrauf</span></div><div><span class="ko-label">Geschäftsgewinn</span><b>${whole(r.profit)}</b><span class="ko-subtle tax2-small">${r.business.operatingExpense?'nach Ausgaben':'noch ohne Ausgaben'}</span></div></div>
   <p class="ko-callout">${info}<span>${esc(callout)}</span></p>
   ${revenue?`<div class="ko-meter tax2-limit"><div class="ko-meter__head tax2-meterhead"><span>Kleinunternehmer-Grenze (Umsatz im Jahr)</span><span class="num">${whole(revenue)} von 25.000 €</span></div><div class="ko-meter__track"><div class="ko-meter__fill${revenue>klein*0.85?' ko-meter__fill--warn':''}" style="width:${Math.min(100,revenue/klein*100).toFixed(1)}%"></div></div><div class="ko-meter__legend"><span>Umsatz ${r.year} aus der Buchhaltung</span><span>${revenue<klein?'noch '+whole(klein-revenue)+' bis zur Grenze':'Grenze überschritten'}</span></div></div>`:''}
   ${both?`<div class="ko-segment tax-segment" role="radiogroup" aria-label="Minijob-Variante">${r.scenarios.map(x=>`<button type="button" role="radio" data-view="${x.id}" aria-pressed="${x.id===view}" aria-checked="${x.id===view}">${scenarioName[x.id]}: ${whole(Math.abs(x.owed))}</button>`).join('')}</div>`:''}`;
  $('#tax-hero').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;render(r,more);});
  const line=(label,amount,cls='')=>`<li class="${cls==='is-total'||cls==='is-sum'?'total ':''}${cls}"><i></i><span>${esc(label)}</span><span class="num">${amount<0?'− '+money(-amount):money(Math.abs(amount))}</span></li>`;
  const paid=Object.values(s.expectedPaid).reduce((a,b)=>a+b,0);
  $('#tax-breakdown').innerHTML=`<ul class="ko-ledger tax2-ledger">
   ${line('Arbeitslohn (Steuer-Brutto)',r.taxableGross)}
   ${s.id==='individual'&&r.minijob?line('Minijob',r.minijob):''}
   ${line('Werbungskosten',-(s.wages-s.employment),'is-minus')}
   ${line('Gewinn aus dem Geschäft',r.profitBeforeAllowances??r.profit)}
   ${r.allowances?.total?line('Homeoffice und Handy/Internet anteilig',-r.allowances.total,'is-minus'):''}
   ${line('Vorsorge und Sonderausgaben',-s.deductions,'is-minus')}
   ${s.withBusiness.hardship?line('Härteausgleich',-s.withBusiness.hardship,'is-minus'):''}
   ${line('Zu versteuerndes Einkommen',s.withBusiness.taxable,'is-sum')}
   ${line('Einkommensteuer',s.withBusiness.incomeTax)}
   ${line('Kirchensteuer',s.withBusiness.churchTax)}
   ${s.withBusiness.soli?line('Solidaritätszuschlag',s.withBusiness.soli):''}
   ${line('Steuer im Jahr',s.withBusiness.total,'is-sum')}
   ${line('Schon vom Lohn abgezogen',-paid,'is-minus')}
   ${line(owed>=0?'Nachzahlung':'Erstattung',Math.abs(owed),'is-total')}
  </ul>
  <p class="tax-note">Grundfreibetrag ${r.tariffYear||r.year}: ${money(r.basicAllowance||1234800)}. Arbeitslohn ${money(r.gross)} brutto, ${r.minijob?'Minijob '+money(r.minijob)+', ':''}${r.actualGross?'davon '+money(r.actualGross)+' abgerechnet':''}.</p>`;
  renderStored(r);
 }


 // Vorschlag für „Bis Jahresende anpassen“ aus offenen Rechnungen und laufenden Abos.
 function suggestionHtml(sg){if(!sg||(!sg.income&&!sg.expense))return '';
  const inv=sg.openInvoices.map(i=>esc((i.customer?i.customer+' · ':'')+i.number)+' '+money(i.open)).join(', ');
  const abo=sg.recurring.map(r=>esc(r.description.split(' · ')[0])+' '+money(r.perMonth)+' × '+r.months.length).join(', ');
  return `<div class="tax-suggest"><p><strong>Vorschlag aus deinen Daten</strong></p><ul>
   ${sg.income?`<li>Noch offen bezahlt werden: ${money(sg.income)} <small>${inv}</small></li>`:''}
   ${sg.expense?`<li>Abos, die bis Dezember noch abbuchen: ${money(sg.expense)} <small>${abo}</small></li>`:''}</ul>
   <button class="btn" id="tax-suggest" type="button">Vorschlag übernehmen</button><small class="tax-suggest-hint">Zählt nur, was bis 31.12. wirklich auf dem Konto eingeht oder abgeht.</small></div>`;}

 // ELSTER-Hilfe: Das Modell (Felder, Zeilen, Beträge, Prüfpunkte) kommt fertig vom Server, siehe tax-elster.mjs.
 let elsterModel=null;
 // Excel mit aufklappbaren Details. tax-export.js wird erst beim ersten Klick geladen.
 function loadExport(){return window.klarbuchTaxXlsx?Promise.resolve():new Promise((ok,no)=>{const s=document.createElement('script');s.src='/tax-export.js';s.onload=ok;s.onerror=()=>no(Error('Der Excel-Export konnte nicht geladen werden.'));document.head.append(s);});}
 async function excel(year){try{await loadExport();const blob=window.klarbuchTaxXlsx.build(elsterModel);const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Klarbuch-ELSTER-'+year+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}catch(e){toast(e.message);}}
 async function elsterPdf(button){if(dirty){toast('Bitte zuerst speichern. Das PDF zeigt den gespeicherten Stand.');return;}
  const y=input.year;button.disabled=true;button.textContent='PDF wird erstellt …';
  try{const r=await fetch('/api/local/income-tax/elster.pdf?year='+y);if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'Das PDF konnte nicht erstellt werden.');
   const a=document.createElement('a');a.href=URL.createObjectURL(await r.blob());a.download='ELSTER-Ausfuellhilfe-'+y+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
  catch(e){toast(e.message);}finally{button.disabled=false;button.textContent='Als PDF sichern';}}
 function renderElster(m){const box=$('#tax-elster');if(!box||!m)return;elsterModel=m;
  const entry=i=>i.entry||(i.amount==null?(i.line?'selbst ausfüllen':''):money(i.amount));
  box.innerHTML=`<div class="tax-elster-head"><h2>Für deine Steuererklärung in ELSTER</h2><div class="tax-actions"><button class="btn" id="tax-pdf" type="button">Als PDF sichern</button><button class="btn" id="tax-csv" type="button">Als Excel</button></div></div>
   <p>Welcher Betrag in welches Feld gehört.${m.formYear?' Die Zeilen gelten für die Vordrucke '+m.formYear+'.':' Die Zeilen für '+m.year+' sind noch nicht hinterlegt. Suche in ELSTER nach dem Feldnamen.'}</p>
   ${m.checks.length?`<section class="tax-elster-form"><h3>Vor dem Absenden klären</h3><ul class="tax-checks">${m.checks.map(c=>`<li class="${c.level==='todo'?'is-todo':''}"><strong>${esc(c.title)}</strong><small>${esc(c.text)}</small></li>`).join('')}</ul></section>`:''}
   ${m.groups.map(g=>`<section class="tax-elster-form"><h3>${esc(g.form)}</h3><p>${esc(g.lead)}</p><table class="tax-figures"><tbody>${g.items.map(i=>`<tr class="${i.sum?'is-sum':''}"><td>${i.line?`<span class="tax-line">Zeile ${i.line}</span> `:''}${esc(i.field)}${i.hint?`<small>${esc(i.hint)}</small>`:''}</td><td>${esc(entry(i))}</td></tr>`).join('')}</tbody></table></section>`).join('')}
   <p class="tax-note">${esc(m.footer)}</p>`;
  $('#tax-pdf').onclick=e=>elsterPdf(e.currentTarget);
  $('#tax-csv').onclick=()=>excel(m.year);
 }

 // Überblick, was in Klarbuch tatsächlich hinterlegt ist: Buchungen, Lohn, Pauschalen, Planwerte.
 function renderStored(r){const box=$('#tax-stored');if(!box)return;
  const rows=(typeof records!=='undefined'?records:[]).filter(x=>String(x.date).startsWith(String(r.year))&&!x.archived&&(x.classification||'operating')==='operating');
  const inc=rows.filter(x=>x.type==='income'),exp=rows.filter(x=>x.type!=='income'),sum=a=>a.reduce((s,x)=>s+Math.abs(x.amount),0);
  const byCat={};for(const x of exp)byCat[x.category||'Sonstiges']=(byCat[x.category||'Sonstiges']||0)+Math.abs(x.amount);
  const cats=Object.entries(byCat).sort((a,b)=>b[1]-a[1]);
  const v=last&&input?readSafe():input,actual=(v?.months||[]).filter(m=>m.state==='actual').length,planned=(v?.months||[]).filter(m=>m.state==='planned').length;
  const item=(label,detail,amount,cls='')=>`<tr class="${cls}"><td>${esc(label)}${detail?`<small>${esc(detail)}</small>`:''}</td><td>${amount<0?'− '+money(-amount):money(amount)}</td></tr>`;
  box.innerHTML=`<h2>Was schon eingetragen ist</h2><table class="tax-figures tax-stored"><tbody>
   ${item('Einnahmen gebucht',inc.length+' Buchungen in '+r.year,r.business.income)}
   ${item('Ausgaben gebucht',exp.length?exp.length+' Buchungen'+(cats.length?': '+cats.slice(0,3).map(([c,a])=>c+' '+money(a)).join(', '):''):'Noch keine Ausgabe gebucht',-r.business.operatingExpense,exp.length?'is-minus':'is-missing')}
   ${r.business.depreciation?item('Abschreibungen','',-r.business.depreciation,'is-minus'):''}
   ${v?.plannedIncome?item('Erwartete Einnahmen','noch nicht gebucht',v.plannedIncome):''}
   ${v?.plannedExpense?item('Noch fehlende Ausgaben','geschätzt, noch nicht gebucht',-v.plannedExpense,'is-minus'):''}
   ${r.allowances?.homeOffice?item('Homeoffice-Pauschale',v.homeOfficeDays+' Tage × 6 €',-r.allowances.homeOffice,'is-minus'):''}
   ${r.allowances?.shared?item('Handy und Internet anteilig',money(v.sharedMonthly)+' × '+v.sharedPercent+' % × '+v.sharedMonths+' Monate',-r.allowances.shared,'is-minus'):''}
   ${item('Gewinn, mit dem gerechnet wird','',r.profit,'is-sum')}
   ${item('Lohn Hauptjob',actual+' Monate abgerechnet'+(planned?', '+planned+' geplant':''),r.gross)}
   ${r.minijob?item('Minijob','brutto',r.minijob):''}
  </tbody></table>`;}
 function readSafe(){try{return readInput();}catch{return input;}}

 async function save(){if(saving)return;saving=true;$('#tax-error').textContent='';const b=$('#tax-save');b.disabled=true;
  try{const data=await request('',readInput());input=data.input;dirty=false;carried=null;$('#tax-state').textContent='Gespeichert';toast('Steuerplanung gespeichert.');preview();}
  catch(e){$('#tax-error').textContent=e.message;}finally{b.disabled=false;saving=false;}}

 async function loadTax(){if(loading||saving)return;if(dirty&&input?.year===year())return;const token=++requestId;loading=true;
  try{if(year()<FIRST_YEAR){input=null;const previous=year()===FIRST_YEAR-1?await request(''):null;section.innerHTML='<div class="panel tax-unsupported"><h2>Für '+year()+' gibt es noch keine Steuerrechnung</h2><p>Klarbuch rechnet ab '+FIRST_YEAR+'. Eingelesene Abrechnungen aus '+(FIRST_YEAR-1)+' stehen hier nur zur Ansicht.</p>'+(previous?evidenceHtml(previous.payrollEvidence,FIRST_YEAR-1):'')+'</div>';return;}
   section.innerHTML='<div class="panel"><p role="status">Steuern werden berechnet …</p></div>';input=null;const data=await request('');if(token!==requestId||year()<FIRST_YEAR)return;renderForm(data);}
  catch(e){section.innerHTML='<div class="panel"><p class="err" role="alert">'+esc(e.message)+'</p><button class="btn" id="tax-retry">Erneut laden</button></div>';$('#tax-retry').onclick=loadTax;}
  finally{loading=false;}}
 $('#year').addEventListener('change',()=>{if(page==='taxes'){if(dirty){$('#year').value=String(input.year);toast('Bitte Änderungen zuerst speichern.');return;}$('#title').textContent='Deine Steuern '+year()+'.';loadTax();}});
 if(new URL(location.href).searchParams.get('review')==='taxes')navigate('taxes');
})();

// Steuerrücklage auf der Übersicht: was diesen Monat reingekommen ist und wie viel davon zur Seite gehört.
(()=>{
 const host=document.querySelector('#overview');if(!host)return;
 const box=document.createElement('div');box.className='panel tax-reserve';box.id='tax-reserve';
 const banner=host.querySelector('#taxbanner');(banner?banner.after(box):host.prepend(box));
 const pct=r=>Math.round(r*100)+' %',label=m=>new Date(m+'-15').toLocaleDateString('de-DE',{month:'long',year:'numeric'});
 let shown=false;
 async function load(){
  try{const r=await fetch('/api/local/income-tax/reserve');if(!r.ok){box.remove();return;}const d=await r.json();
   const list=d.payments.slice(0,6);
   box.innerHTML=`<div class="paneltitle"><h2>Steuerrücklage</h2><a class="btn small" href="#" data-tax-open>Zur Steuerseite</a></div>
    <div class="tax-reserve-grid">
     <div><span class="tax-reserve-label">Im ${esc(label(d.month))} eingegangen</span><strong>${money(d.monthIncome)}</strong></div>
     <div><span class="tax-reserve-label">Davon zurücklegen</span><strong>${money(d.monthReserve)}</strong><span class="tax-reserve-sub">${pct(d.rate)} von jeder neuen Einnahme</span></div>
     <div><span class="tax-reserve-label">Fürs Jahr noch offen</span><strong>${money(d.stillOpen)}</strong><span class="tax-reserve-sub">${d.stillOpen>0?'nach Abzug deiner Rücklage':'Rücklage reicht'}</span></div>
    </div>
    ${list.length?`<ul class="tax-reserve-list">${list.map(p=>`<li><span>${esc(p.date.split('-').reverse().join('.'))}</span><span>${esc(p.description)}</span><span>${money(p.amount)}</span><span>${money(p.reserve)} zurücklegen</span></li>`).join('')}</ul>`:'<p class="tax-reserve-sub">Diesen Monat noch keine Einnahmen.</p>'}
    <p class="tax-reserve-sub">Schätzung aus deiner Steuerplanung${d.uncertain?', vorsichtig gerechnet, solange die Minijob-Versteuerung offen ist':''}. Keine Steuerberatung.</p>`;
  }catch{box.remove();}
 }
 box.addEventListener('click',e=>{if(e.target.closest('[data-tax-open]')){e.preventDefault();navigate('taxes');}});
 const before=navigate;navigate=p=>{before(p);if(p==='overview')load();};
 load();
})();
