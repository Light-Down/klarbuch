// Ausfüllhilfe für ELSTER als druckfertiges HTML. Zeigt nur das Modell aus server/tax/elster.ts, rechnet nichts selbst.
import { german, money } from './format.ts';
import type { Elster, ElsterCheck, ElsterDetail, ElsterGroup } from './model.ts';

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value: string) => value.replace(/[&<>"']/g, c => entities[c]);
const euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const round = (cent: number) => euros.format(Math.round(cent / 100));
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const each = <T>(list: T[], html: (x: T, i: number) => string) => list.map(html).join('');
const small = (text: string) => text ? `<small>${esc(text)}</small>` : '';
const box = '<i class="box"></i>';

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

function table({ items }: ElsterGroup) {
  if (!items.some(i => i.entry || i.line)) {
    const rows = each(items, i => `<tr><td><b>${esc(i.field)}</b>${small(i.hint)}</td><td class="num">${i.amount === null ? '' : money(i.amount)}</td></tr>`);
    return `<table><tbody>${rows}</tbody></table>`;
  }
  const rows = each(items, i => `<tr class="${i.sum ? 'sum' : ''}"><td class="tick">${i.sum ? '' : box}</td><td class="line">${i.line ?? '–'}</td>`
    + `<td class="entry${i.amount === null ? ' words' : ''}">${esc(i.entry || 'selbst ausfüllen')}</td><td><b>${esc(i.field)}</b>${small(i.hint)}</td></tr>`);
  const head = '<th class="tick"></th><th>Zeile</th><th style="text-align:right;padding-right:12px">Eintragen</th><th>Feld in ELSTER</th>';
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}
const dateOf = (d: ElsterDetail) => d.kind === 'booking' ? d.date : '';
function proofRow(d: ElsterDetail) {
  const [name, extra] = d.kind === 'calc' ? [d.label, d.calc] : [d.description, d.note.match(/[\d.]+,\d{2} €, davon \d{1,3} % geschäftlich/)?.[0] ?? ''];
  return `<tr><td class="date">${dateOf(d) && german(dateOf(d))}</td><td>${esc(name)}${small(extra)}</td><td class="num">${money(d.amount)}</td></tr>`;
}

export function elsterHtml(m: Elster) {
  const has = (id: string) => m.groups.some(g => g.id === id);
  const extraForms = m.groups.filter(g => ['n', 'care', 'special'].includes(g.id)).map(g => g.form), forms = ['Hauptvordruck ESt 1 A', 'Anlage G', ...extraForms];
  const checks = (level: ElsterCheck['level'], title: string, mark: string) => {
    const rows = each(m.checks.filter(c => c.level === level), c => `<div class="check">${mark}<div><b>${esc(c.title)}</b>${esc(c.text)}</div></div>`);
    return rows && `<h3>${title}</h3>${rows}`;
  };
  let estimate = 'Die Lohnabrechnungen fehlen noch, deshalb steht hier keine Schätzung der Steuer.';
  if (m.estimate) {
    const { owed, open } = m.estimate, text = owed > 0 ? `${round(owed)} Nachzahlung` : owed < 0 ? `${round(-owed)} Erstattung` : 'nichts zu zahlen';
    estimate = `Voraussichtlich ${text}, geschätzt aus der Steuerplanung${open ? ' (Minijob noch offen)' : ''}. Verbindlich ist nur der Steuerbescheid.`;
  }
  const proof = m.groups.find(g => g.id === 'euer')!.items.filter(i => i.details.length);
  const days = MONTHS.map((name, i) => ({ name, dates: m.homeOfficeDates.filter(d => Number(d.slice(5, 7)) === i + 1) })).filter(x => x.dates.length);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ausfüllhilfe für ELSTER ${m.year}</title><style>${css}</style></head><body>
<h1>Ausfüllhilfe für ELSTER ${m.year}</h1>
<p class="stand">${m.interim ? '<span class="draft">Zwischenstand</span>' : ''}${esc(m.footer.split('. ')[0])}. Abgabe bis ${german(m.deadline)}.</p>
<div class="facts"><div><span>Gewinn aus dem Geschäft</span><strong>${money(m.profit)}</strong></div><div><span>Einnahmen</span><strong>${money(m.earned)}</strong></div><div><span>Ausgaben und Pauschalen</span><strong>${money(m.costs)}</strong></div></div>
<p class="lead">${estimate}</p>
<h3>So gehst du vor</h3>
<ol><li>Auf elster.de anmelden und unter „Formulare &amp; Leistungen“ die <b>Einnahmenüberschussrechnung (Anlage EÜR) ${m.year}</b> öffnen. Sie ist ein eigenes Formular.</li>
<li>Die Werte aus dem Abschnitt „Anlage EÜR“ eintragen, prüfen lassen und absenden.</li>
<li>Danach die <b>Einkommensteuererklärung ${m.year}</b> öffnen und diese Teile auswählen: ${esc(forms.join(', '))}.</li>
<li>${has('n') ? 'Bescheinigungen abrufen, damit Lohn und Sozialbeiträge schon ausgefüllt sind. Der Abruf muss in ELSTER einmal freigeschaltet werden. Persönliche Angaben und Bankverbindung ergänzen.' : 'Persönliche Angaben und Bankverbindung ausfüllen.'}</li>
<li>Die übrigen Werte aus dieser Hilfe eintragen, prüfen lassen und absenden. Das Übertragungsprotokoll speichern.</li></ol>
${checks('todo', 'Vor dem Absenden klären', box)}${checks('info', 'Gut zu wissen', '')}
${m.formYear ? '' : `<p class="foot">Für ${m.year} sind die Zeilen der Vordrucke noch nicht hinterlegt. Suche in ELSTER nach dem Feldnamen.</p>`}
${each(m.groups, (g, i) => `<section class="form${i > 0 ? ' short' : ''}"><h2>${esc(g.form)}</h2><p class="lead">${esc(g.lead)}</p>${table(g)}</section>`)}
<p class="foot">Ein Strich bei „Zeile“ heißt: Suche das Feld über seinen Namen. ${esc(m.footer)}</p>
<section class="form"><h2>Nachweis zur Anlage EÜR</h2><p class="lead">Aus welchen Buchungen jeder Betrag besteht. Nur für dich und für Rückfragen vom Finanzamt.</p>
<table class="plain"><thead><tr><th class="date">Datum</th><th>Buchung</th><th class="num">Betrag</th></tr></thead>${each(proof, i => `<tbody><tr class="group"><td colspan="2">${i.line ? `Zeile ${i.line}: ` : ''}${esc(i.field)}</td><td class="num">${money(i.amount!)}</td></tr>${each([...i.details].sort((a, b) => dateOf(a).localeCompare(dateOf(b))), proofRow)}</tbody>`)}</table></section>
${days.length ? `<section class="form short"><h2>Homeoffice-Tage</h2><p class="lead">${m.homeOfficeDates.length} Tage mit Datum.</p><table><tbody>${each(days, x => `<tr><td style="width:90px"><b>${x.name}</b></td><td>${x.dates.map(d => `${Number(d.slice(8))}.`).join(' ')}</td><td class="num">${x.dates.length}</td></tr>`)}</tbody></table></section>` : ''}
</body></html>`;
}
