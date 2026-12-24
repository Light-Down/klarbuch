// @ts-nocheck
// Ausfüllhilfe für ELSTER als druckfertiges HTML. Zeigt nur das Modell aus server/tax/elster.ts, rechnet nichts selbst.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(c / 100);
const round = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(c / 100));
const german = d => d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4);
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const css = `@page{size:A4;margin:15mm 15mm 16mm;@bottom-right{content:"Seite " counter(page) " von " counter(pages);font:8.5px Arial,sans-serif;color:#6b6b66}@bottom-left{content:"Klarbuch · Ausfüllhilfe für ELSTER";font:8.5px Arial,sans-serif;color:#6b6b66}}
*{box-sizing:border-box}body{font:10.5px/1.45 Arial,sans-serif;color:#1c1c1a;margin:0}
h1{font-size:25px;line-height:1.15;margin:0 0 4px}h2{font-size:17px;margin:0 0 3px;break-after:avoid}h3{font-size:12.5px;margin:18px 0 6px;break-after:avoid}p{margin:0 0 8px}
.lead{color:#55554f;margin-bottom:10px}.stand{color:#55554f;margin-bottom:16px}
.draft{display:inline-block;font-weight:700;color:#8a4b00;background:#fdf0dc;border-radius:4px;padding:2px 7px;margin-right:6px}
.facts{display:flex;border-top:1.5px solid #1c1c1a;border-bottom:1px solid #d5d5cf;margin:0 0 6px}.facts div{flex:1;padding:9px 12px 9px 0}.facts span{display:block;color:#55554f}.facts strong{font-size:17px}
ol{margin:0;padding-left:18px}ol li{margin-bottom:4px}
.check{break-inside:avoid;display:flex;gap:9px;padding:7px 0;border-bottom:1px solid #e4e4df}.check b{display:block}
.box{flex:none;width:11px;height:11px;border:1.3px solid #1c1c1a;border-radius:2px;margin-top:2px;display:inline-block}
.form{break-before:page}.form.short{break-before:auto;break-inside:avoid;margin-top:26px}
table{width:100%;border-collapse:collapse}thead{display:table-header-group}th{text-align:left;font-size:9px;color:#55554f;font-weight:700;padding:5px 8px 5px 0;border-bottom:1.5px solid #1c1c1a}
td{padding:6px 8px 6px 0;border-bottom:1px solid #e4e4df;vertical-align:top;overflow-wrap:anywhere}tr{break-inside:avoid}
.line{width:40px;font-size:13px;font-weight:700}.entry{width:150px;text-align:right;font-size:13px;font-weight:700;padding-right:12px;white-space:nowrap}.entry.words{white-space:normal;font-size:11px}.tick{width:18px;padding-right:0}
td small{display:block;color:#55554f;font-size:9.5px}.sum td{background:#f3f3ee}.sum .entry{font-weight:400}.sum .line{font-weight:400}
.num{text-align:right;white-space:nowrap;padding-right:0}.date{width:62px}.group td{font-weight:700;background:#f3f3ee}.plain td{padding-top:3px;padding-bottom:3px;font-size:9.5px}
.foot{margin-top:18px;color:#55554f;font-size:9.5px}`;

const table = g => {
  const many = g.items.some(i => i.entry || i.line);
  if (!many) return `<table><tbody>${g.items.map(i => `<tr><td><b>${esc(i.field)}</b>${i.hint ? `<small>${esc(i.hint)}</small>` : ''}</td><td class="num">${i.amount == null ? '' : money(i.amount)}</td></tr>`).join('')}</tbody></table>`;
  return `<table><thead><tr><th class="tick"></th><th>Zeile</th><th style="text-align:right;padding-right:12px">Eintragen</th><th>Feld in ELSTER</th></tr></thead><tbody>${g.items.map(i => `<tr class="${i.sum ? 'sum' : ''}"><td class="tick">${i.sum ? '' : '<i class="box"></i>'}</td><td class="line">${i.line ?? '–'}</td><td class="entry${i.amount == null ? ' words' : ''}">${esc(i.entry || 'selbst ausfüllen')}</td><td><b>${esc(i.field)}</b>${i.hint ? `<small>${esc(i.hint)}</small>` : ''}</td></tr>`).join('')}</tbody></table>`;
};

export function elsterHtml(m) {
  const has = id => m.groups.some(g => g.id === id), e = m.estimate;
  const forms = ['Hauptvordruck ESt 1 A', 'Anlage G', has('n') && 'Anlage N', has('care') && 'Anlage Vorsorgeaufwand', has('special') && 'Anlage Sonderausgaben'].filter(Boolean);
  const list = level => m.checks.filter(c => c.level === level).map(c => `<div class="check">${level === 'todo' ? '<i class="box"></i>' : ''}<div><b>${esc(c.title)}</b>${esc(c.text)}</div></div>`).join('');
  const todo = list('todo'), info = list('info');
  const proof = m.groups.find(g => g.id === 'euer').items.filter(i => i.details.length);
  const days = MONTHS.map((name, i) => [name, m.homeOfficeDates.filter(d => Number(d.slice(5, 7)) === i + 1)]).filter(([, l]) => l.length);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ausfüllhilfe für ELSTER ${m.year}</title><style>${css}</style></head><body>
<h1>Ausfüllhilfe für ELSTER ${m.year}</h1>
<p class="stand">${m.interim ? '<span class="draft">Zwischenstand</span>' : ''}${esc(m.footer.split('. ')[0])}. Abgabe bis ${german(m.deadline)}.</p>
<div class="facts"><div><span>Gewinn aus dem Geschäft</span><strong>${money(m.profit)}</strong></div><div><span>Einnahmen</span><strong>${money(m.earned)}</strong></div><div><span>Ausgaben und Pauschalen</span><strong>${money(m.costs)}</strong></div></div>
<p class="lead">${!e ? 'Die Lohnabrechnungen fehlen noch, deshalb steht hier keine Schätzung der Steuer.' : `Voraussichtlich ${e.owed > 0 ? round(e.owed) + ' Nachzahlung' : e.owed < 0 ? round(-e.owed) + ' Erstattung' : 'nichts zu zahlen'}, geschätzt aus der Steuerplanung${e.open ? ' (Minijob noch offen)' : ''}. Verbindlich ist nur der Steuerbescheid.`}</p>
<h3>So gehst du vor</h3>
<ol><li>Auf elster.de anmelden und unter „Formulare &amp; Leistungen“ die <b>Einnahmenüberschussrechnung (Anlage EÜR) ${m.year}</b> öffnen. Sie ist ein eigenes Formular.</li>
<li>Die Werte aus dem Abschnitt „Anlage EÜR“ eintragen, prüfen lassen und absenden.</li>
<li>Danach die <b>Einkommensteuererklärung ${m.year}</b> öffnen und diese Teile auswählen: ${esc(forms.join(', '))}.</li>
<li>${has('n') ? 'Bescheinigungen abrufen, damit Lohn und Sozialbeiträge schon ausgefüllt sind. Der Abruf muss in ELSTER einmal freigeschaltet werden. Persönliche Angaben und Bankverbindung ergänzen.' : 'Persönliche Angaben und Bankverbindung ausfüllen.'}</li>
<li>Die übrigen Werte aus dieser Hilfe eintragen, prüfen lassen und absenden. Das Übertragungsprotokoll speichern.</li></ol>
${todo ? `<h3>Vor dem Absenden klären</h3>${todo}` : ''}${info ? `<h3>Gut zu wissen</h3>${info}` : ''}
${m.formYear ? '' : `<p class="foot">Für ${m.year} sind die Zeilen der Vordrucke noch nicht hinterlegt. Suche in ELSTER nach dem Feldnamen.</p>`}
${m.groups.map((g, i) => `<section class="form${i > 0 ? ' short' : ''}"><h2>${esc(g.form)}</h2><p class="lead">${esc(g.lead)}</p>${table(g)}</section>`).join('')}
<p class="foot">Ein Strich bei „Zeile“ heißt: Suche das Feld über seinen Namen. ${esc(m.footer)}</p>
<section class="form"><h2>Nachweis zur Anlage EÜR</h2><p class="lead">Aus welchen Buchungen jeder Betrag besteht. Nur für dich und für Rückfragen vom Finanzamt.</p>
<table class="plain"><thead><tr><th class="date">Datum</th><th>Buchung</th><th class="num">Betrag</th></tr></thead>${proof.map(i => `<tbody><tr class="group"><td colspan="2">${i.line ? 'Zeile ' + i.line + ': ' : ''}${esc(i.field)}</td><td class="num">${money(i.amount)}</td></tr>${[...i.details].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).map(d => `<tr><td class="date">${d.date ? german(d.date) : ''}</td><td>${esc(d.kind === 'calc' ? d.label : d.description)}${d.kind === 'calc' ? `<small>${esc(d.calc)}</small>` : /davon \d{1,3} % geschäftlich/.test(d.note) ? `<small>${esc(d.note.match(/[\d.]+,\d{2} €, davon \d{1,3} % geschäftlich/)?.[0] || '')}</small>` : ''}</td><td class="num">${money(d.amount)}</td></tr>`).join('')}</tbody>`).join('')}</table></section>
${days.length ? `<section class="form short"><h2>Homeoffice-Tage</h2><p class="lead">${m.homeOfficeDates.length} Tage mit Datum.</p><table><tbody>${days.map(([name, l]) => `<tr><td style="width:90px"><b>${name}</b></td><td>${l.map(d => Number(d.slice(8)) + '.').join(' ')}</td><td class="num">${l.length}</td></tr>`).join('')}</tbody></table></section>` : ''}
</body></html>`;
}
