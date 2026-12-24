// @ts-nocheck
// Amounts in integer cents. Individual assessment, no children.
// Jahresunabhängig: TAX_RULES enthält je Steuerjahr die amtlichen Werte. Fehlt ein Jahr (z. B. 2027, solange
// das Einkommensteuerreformgesetz 2027 nicht beschlossen ist), rechnet Klarbuch mit dem letzten bekannten Jahr
// (geltendes Recht) und zeigt einen Hinweis. Neues Jahr: Eintrag in TAX_RULES ergänzen, Tests erweitern.
export const FIRST_TAX_YEAR=2026;
export const TAX_SOURCES=[
 ['Einkommensteuertarif 2026','https://www.gesetze-im-internet.de/estg/__32a.html'],
 ['Werbungskosten','https://www.gesetze-im-internet.de/estg/__9a.html'],
 ['Vorsorge und gezahlte Kirchensteuer','https://www.gesetze-im-internet.de/estg/__10.html'],
 ['Sonderausgaben-Pauschbetrag','https://www.gesetze-im-internet.de/estg/__10c.html'],
 ['Härteausgleich','https://www.gesetze-im-internet.de/estdv_1955/__70.html'],
 ['Solidaritätszuschlag 2026 (BMF)','https://lsth.bundesfinanzministerium.de/lsth/2026/B-Anhaenge/Anhang-27/I/inhalt.html'],
 ['Kirchensteuer Hessen','https://kirchenrecht-ekhn.de/document/60491'],
 ['Altersvorsorge-Höchstbetrag 2026','https://www.steuerberechnung.bayern.de/Alterseinkuenfte-Rechner/2026/aekr_formular.asp?VLG=2'],
 ['Minijob-Besteuerung','https://magazin.minijob-zentrale.de/minijob-richtig-versteuern/']
];
export const MONTH_FIELDS=['gross','wageTax','churchTax','soli','pension','health','care','unemployment','miniGross','miniWageTax','miniChurchTax','miniSoli','miniPension'];
export const ANNUAL_FIELDS=['plannedIncome','plannedExpense','plannedDepreciation','employmentExpenses','unionDues','otherSpecial','otherDeductions','otherInsurance','extraChurchPaid','churchRefunds','advanceIncomeTax','advanceChurchTax','advanceSoli','savedReserve'];
export const defaults=(year=FIRST_TAX_YEAR)=>({version:0,year,minijobTaxation:'unknown',insurance:'statutorySickpay',church:true,businessComplete:false,months:Array.from({length:12},(_,i)=>({month:i+1,state:'missing',taxableGross:null,...Object.fromEntries(MONTH_FIELDS.map(k=>[k,null]))})),...Object.fromEntries(ANNUAL_FIELDS.map(k=>[k,0])),employerPension:null,homeOfficeDays:0,homeOfficeDates:[],sharedMonthly:0,sharedPercent:0,sharedMonths:0});
// Homeoffice-Tagespauschale (§ 4 Abs. 5 Satz 1 Nr. 6c EStG): 6 € je Tag, höchstens 1.260 € im Jahr.
export const HOME_OFFICE_DAY=600,HOME_OFFICE_MAX=126000;
export const TAX_RULES={
 2026:{tariff:c=>incomeTax2026(c),soli:t=>solidarity2026(t),basicAllowance:1234800,retirementMax:3082600,note:''}
};
// Pending (Stand 10.12.2026): Regierungsentwurf Einkommensteuerreformgesetz 2027 (BT-Drs. 21/8235),
// Grundfreibetrag 12.564 €, noch nicht von Bundestag/Bundesrat beschlossen.
const PENDING={2027:'Für 2027 ist der neue Steuertarif noch nicht beschlossen. Gerechnet wird mit den Werten von 2026, also nach geltendem Recht. Geplant ist ein höherer Grundfreibetrag (12.564 €); die Steuer fiele dann etwas niedriger aus.'};
export function validTaxYear(year){return Number.isSafeInteger(year)&&year>=FIRST_TAX_YEAR&&year<=2100;}
export function rulesFor(year){
 if(!validTaxYear(year))throw Error('Steuerrechnungen gibt es ab '+FIRST_TAX_YEAR+'.');
 const known=Object.keys(TAX_RULES).map(Number).filter(y=>y<=year).sort((a,b)=>b-a)[0];
 const r=TAX_RULES[known];return {...r,year,tariffYear:known,provisional:known!==year,note:known!==year?(PENDING[year]||'Für '+year+' sind die Steuerwerte noch nicht hinterlegt. Gerechnet wird mit den Werten von '+known+'.'):r.note};
}
export function allowances(d){const homeOffice=Math.min(HOME_OFFICE_MAX,d.homeOfficeDays*HOME_OFFICE_DAY),shared=Math.round(d.sharedMonthly*d.sharedPercent/100*d.sharedMonths);return {homeOffice,shared,total:homeOffice+shared};}
export function validateTaxInput(value){
 if(!value||!validTaxYear(value.year))throw Error('Steuerrechnungen gibt es ab '+FIRST_TAX_YEAR+'.');
 if(!['unknown','flat','individual'].includes(value.minijobTaxation)||!['statutorySickpay','statutoryNoSickpay','privateBasic'].includes(value.insurance)||typeof value.church!=='boolean'||typeof value.businessComplete!=='boolean')throw Error('Bitte Steuerprofil und Kostenstand prüfen.');
 const money=(v,nullable=false)=>{if(nullable&&v===null)return v;if(!Number.isSafeInteger(v)||v<0||v>999999900)throw Error('Bitte Geldbeträge positiv in Cent und unter 10 Millionen Euro angeben.');return v;};
 const d={year:value.year,version:value.version??0,minijobTaxation:value.minijobTaxation,insurance:value.insurance,church:value.church,businessComplete:value.businessComplete};
 if(!Number.isSafeInteger(d.version)||d.version<0)throw Error('Bitte die gespeicherten Steuerdaten neu laden.');
 if(!Array.isArray(value.months)||value.months.length!==12)throw Error('Bitte genau zwölf Monate erfassen.');
 d.months=value.months.map((m,i)=>{if(m.month!==i+1||!['missing','actual','planned','none'].includes(m.state))throw Error('Bitte Monatszuordnung und tatsächliche/geplante Werte prüfen.');const row={month:i+1,state:m.state};for(const k of MONTH_FIELDS)row[k]=money(m[k],true);row.taxableGross=money(m.taxableGross??null,true);if(row.taxableGross!==null&&(row.gross===null||row.taxableGross>row.gross))throw Error('Steuer-Brutto darf das Gesamtbrutto nicht übersteigen und benötigt ein Gesamtbrutto.');if(m.state==='none'&&[...MONTH_FIELDS,'taxableGross'].some(k=>(row[k]??0)!==0))throw Error('Ein Monat ohne Einkommen darf keine Beträge enthalten.');return row;});
 for(const k of ANNUAL_FIELDS)d[k]=money(k==='unionDues'?value[k]??0:value[k]); // unionDues kam im Dezember 2026 dazu
 d.employerPension=money(value.employerPension,true);
 const count=(v,max,label)=>{v=v??0;if(!Number.isSafeInteger(v)||v<0||v>max)throw Error(label);return v;};
 // Einzelne Homeoffice-Tage als Nachweis. Die Zahl bleibt maßgeblich, solange noch nicht jeder Tag ein Datum hat;
 // sie ist aber nie kleiner als die Liste (höchstens 210, mehr Tage bringen keine höhere Pauschale).
 const dates=value.homeOfficeDates??[];
 if(!Array.isArray(dates)||dates.length>366||dates.some(x=>typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||Number(x.slice(0,4))!==d.year||new Date(x+'T12:00:00Z').toJSON()?.slice(0,10)!==x))throw Error('Homeoffice-Tage: bitte nur gültige Tage aus '+d.year+' auswählen.');
 d.homeOfficeDates=[...new Set(dates)].sort();
 d.homeOfficeDays=Math.max(count(value.homeOfficeDays,210,'Homeoffice-Tage: bitte eine ganze Zahl von 0 bis 210.'),Math.min(210,d.homeOfficeDates.length));d.sharedMonthly=money(value.sharedMonthly??0);d.sharedPercent=count(value.sharedPercent,100,'Geschäftlicher Anteil: bitte 0 bis 100 %.');d.sharedMonths=count(value.sharedMonths,12,'Monate: bitte 0 bis 12.');return d;
}
export function incomeTax2026(cents){
 const x=Math.floor(Math.max(0,cents)/100);let t=0;
 if(x>12348&&x<=17799){const y=(x-12348)/10000;t=(914.51*y+1400)*y;}
 else if(x<=69878&&x>17799){const z=(x-17799)/10000;t=(173.10*z+2397)*z+1034.87;}
 else if(x>69878&&x<=277825)t=.42*x-11135.63;
 else if(x>277825)t=.45*x-19470.38;
 return Math.floor(t)*100;
}
export function solidarity2026(tax){return tax<=2035000?0:Math.floor(Math.min(tax*.055,(tax-2035000)*.119)+1e-7);}
export function hardship(profit,employment){return !employment||profit<=0?0:profit<=41000?profit:profit<82000?82000-profit:0;}
export function calculateTax(raw,business,{month,now=new Date()}={}){
 const d=validateTaxInput(raw),rules=rulesFor(d.year);
 if(month===undefined){const [cy,cm]=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit'}).format(now).split('-').map(Number);month=d.year<cy?12:d.year>cy?1:cm;}
 const included=d.months.filter(m=>m.state==='actual'||m.state==='planned'),sum=k=>included.reduce((s,m)=>s+(m[k]??0),0);
 const warnings=rules.note?[rules.note]:[],missingMonths=d.months.filter(m=>m.state==='missing').map(m=>m.month);
 if(missingMonths.length)warnings.push('Noch nicht erfasste Monate: '+missingMonths.join(', ')+'. Die Beträge sind eine Teilrechnung, keine vollständige Jahresprognose.');
 if(included.some(m=>MONTH_FIELDS.some(k=>m[k]===null)))warnings.push('In erfassten Monaten fehlen Beträge. Trage ausdrücklich 0 ein, wenn kein Abzug oder Minijob vorhanden ist.');
 if(d.months.some(m=>m.state==='missing'&&MONTH_FIELDS.some(k=>(m[k]??0)>0)))warnings.push('Beträge in noch nicht erfassten Monaten werden nicht mitgerechnet.');
 if(!d.businessComplete)warnings.push('Betriebskosten noch nicht als vollständig bestätigt. Ergänze fehlende oder erwartete Kosten; die Rücklage kann sonst zu hoch sein.');
 if(business.pending?.length||business.unassigned?.length)warnings.push('Anschaffungen oder Abschreibungen in der Buchhaltung sind noch ungeklärt.');
 if(d.insurance==='privateBasic')warnings.push('Bei privater Krankenversicherung nur den bescheinigten Basisanteil nach Erstattungen und Arbeitgeberzuschüssen eintragen.');
 const gross=sum('gross'),mini=sum('miniGross'),pension=sum('pension'),health=sum('health'),care=sum('care'),unemployment=sum('unemployment');
 const taxableGross=included.reduce((s,m)=>s+(m.taxableGross??m.gross??0),0),employer=d.employerPension??pension;
 if(pension*2>rules.retirementMax&&d.employerPension===null)warnings.push('Arbeitgeberanteil zur Rentenversicherung für die Höchstbetragsprüfung ergänzen.');
 const flat=allowances(d),profitBeforeAllowances=business.preliminaryResult+d.plannedIncome-d.plannedExpense-d.plannedDepreciation,profit=profitBeforeAllowances-flat.total;
 const calc=individual=>{
  // Gewerkschaftsbeiträge zählen seit 2026 zusätzlich zum Pauschbetrag (§ 9a Satz 3 EStG).
  const wages=taxableGross+(individual?mini:0),employment=Math.max(0,wages-Math.max(123000,d.employmentExpenses)-d.unionDues);
  // Employer pension share assumed equal to main-job employee share unless supplied.
  const retirement=Math.max(0,Math.min(rules.retirementMax,pension+employer+sum('miniPension'))-employer);
  const basicHealth=d.insurance==='statutorySickpay'?Math.round(health*.96):health;
  const basic=basicHealth+care,other=(health-basicHealth)+unemployment+d.otherInsurance;
  const healthDeduction=Math.max(basic,Math.min(190000,basic+other));
  const paidChurch=sum('churchTax')+(individual?sum('miniChurchTax'):0)+d.extraChurchPaid+d.advanceChurchTax-d.churchRefunds;
  const otherSpecial=Math.max(3600,d.otherSpecial+Math.max(0,paidChurch));
  const deductions=retirement+healthDeduction+otherSpecial+d.otherDeductions;
  const burden=gain=>{
   const relief=hardship(gain,wages>0),taxable=Math.max(0,employment+gain-deductions+Math.max(0,-paidChurch)-relief),incomeTax=rules.tariff(taxable),churchTax=d.church?Math.round(incomeTax*.09):0,soli=rules.soli(incomeTax);
   return {taxable,hardship:relief,incomeTax,churchTax,soli,total:incomeTax+churchTax+soli};
  };
  const withBusiness=burden(profit),withoutBusiness=burden(0),paid={incomeTax:sum('wageTax')+(individual?sum('miniWageTax'):0)+d.advanceIncomeTax,churchTax:sum('churchTax')+(individual?sum('miniChurchTax'):0)+d.advanceChurchTax,soli:sum('soli')+(individual?sum('miniSoli'):0)+d.advanceSoli};
  const actualSum=k=>d.months.filter(m=>m.state==='actual').reduce((s,m)=>s+(m[k]??0),0);
  const actualPaid={incomeTax:actualSum('wageTax')+(individual?actualSum('miniWageTax'):0)+d.advanceIncomeTax,churchTax:actualSum('churchTax')+(individual?actualSum('miniChurchTax'):0)+d.advanceChurchTax,soli:actualSum('soli')+(individual?actualSum('miniSoli'):0)+d.advanceSoli};
  const balances={incomeTax:withBusiness.incomeTax-paid.incomeTax,churchTax:withBusiness.churchTax-paid.churchTax,soli:withBusiness.soli-paid.soli};
  const owed=Object.values(balances).reduce((s,x)=>s+x,0),reserve=Math.max(0,owed-d.savedReserve),remainingMonths=Math.max(1,12-month+1);
  return {id:individual?'individual':'flat',wages,employment,retirement,basicHealth,healthDeduction,otherSpecial,deductions,withBusiness,withoutBusiness,additionalBusinessTax:withBusiness.total-withoutBusiness.total,paid:actualPaid,expectedPaid:paid,balances,owed,reserve,remainingMonths,monthlyReserve:Math.ceil(reserve/remainingMonths)};
 };
 if(d.minijobTaxation==='unknown'&&mini>0)warnings.push('Minijob-Besteuerung ungeklärt: beide Varianten sind Szenarien, kein feststehender Steuerbetrag.');
 if(d.minijobTaxation==='flat'&&(sum('miniWageTax')+sum('miniChurchTax')+sum('miniSoli')>0))warnings.push('Persönliche Minijob-Steuerabzüge sind bei pauschaler Besteuerung nicht anrechenbar und werden hier nicht berücksichtigt.');
 return {year:d.year,tariffYear:rules.tariffYear,provisional:rules.provisional,basicAllowance:rules.basicAllowance,gross,taxableGross,minijob:mini,totalGrossIncome:gross+mini,actualGross:d.months.filter(m=>m.state==='actual').reduce((s,m)=>s+(m.gross??0)+(m.miniGross??0),0),plannedGross:d.months.filter(m=>m.state==='planned').reduce((s,m)=>s+(m.gross??0)+(m.miniGross??0),0),business,profitBeforeAllowances,allowances:flat,profit,missingMonths,warnings,complete:!missingMonths.length&&!included.some(m=>MONTH_FIELDS.some(k=>m[k]===null))&&d.businessComplete&&!business.pending?.length&&!business.unassigned?.length,scenarios:d.minijobTaxation==='unknown'?[calc(false),calc(true)]:[calc(d.minijobTaxation==='individual')],sources:TAX_SOURCES};
}
