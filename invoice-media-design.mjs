// Rechnungsdesign „Olenberg Media“ für Geschäftskunden (Anrede „Sie“). Zeigt nur gespeicherte Beträge und Texte an.
// Schrift und QR-Code stecken in der Datei selbst, damit PDF und Vorschau ohne Netz gleich aussehen.
import fs from 'node:fs';
import { giroCode, qrCode } from './qr-code.mjs';

export const MEDIA_DESIGN = 'olenberg-media-v1';
export const MEDIA_FINAL_INTRO = 'Guten Tag,\nhier ist die Abrechnung des gesamten Auftrags. Ihre bezahlte Anzahlung ist unten abgezogen.';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const eur = n => (n < 0 ? '−' : '') + new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Math.abs(n) / 100);
const date = d => new Date(d + 'T12:00:00Z').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
let fontData;
const font = () => fontData ??= fs.readFileSync(new URL('./brand/fonts/SchibstedGrotesk-Variable.woff2', import.meta.url)).toString('base64');

/** Eine eigene Zeile „USt-IdNr. DE…“ in der Kundenanschrift gehört nicht ins Anschriftfeld, sondern zu den Rechnungsangaben. */
export function splitVatId(address) {
  let vatId = '';
  const lines = String(address ?? '').split('\n').filter(line => { const m = line.match(/^\s*USt-?Id(?:-?Nr)?\.?\s*:?\s*([A-Z]{2}[A-Z0-9 ]{2,14})\s*$/i); if (m && !vatId) vatId = m[1].replace(/\s/g, '').toUpperCase(); return !m; });
  return { address: lines.join('\n').trim(), vatId };
}

function qrSvg(text) {
  const grid = qrCode(text), size = grid.length;
  let path = '';
  grid.forEach((line, y) => { for (let x = 0; x < size; x++) if (line[x]) { let run = 1; while (line[x + run]) run++; path += `M${x} ${y}h${run}v1h-${run}z`; x += run; } });
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR-Code für die Überweisung" shape-rendering="crispEdges"><path fill="#10162b" d="${path}"/></svg>`;
}

const css = color => `@font-face{font-family:Schibsted;src:url(data:font/woff2;base64,${font()}) format('woff2');font-weight:400 900}
*{box-sizing:border-box}body{margin:0;background:#e9ecf5;color:#10162b;font:400 9.4pt/1.5 Schibsted,Arial,sans-serif;font-variant-numeric:lining-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.toolbar{max-width:210mm;margin:20px auto;display:flex;justify-content:space-between;align-items:center;gap:16px}button{font:inherit;background:#10162b;color:#fff;border:0;padding:12px 18px;border-radius:6px;cursor:pointer}
.sheet{width:210mm;max-width:100%;min-height:297mm;margin:24px auto;background:#fff;padding:17mm 20mm 11mm 25mm;display:flex;flex-direction:column}
.draft{background:#f2f4fc;color:#565d73;text-align:center;font-size:7.8pt;line-height:6.5mm;margin:-14mm 0 7.5mm}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;min-height:30mm}.logo{display:block;max-width:60mm;max-height:22mm;object-fit:contain}
.wordmark{font-weight:800;font-size:23pt;line-height:.98;letter-spacing:-.9pt}.wordmark span{display:block;color:${color}}.contact{text-align:right;color:#565d73;font-size:.88em;line-height:1.55;overflow-wrap:anywhere}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;min-height:41mm}.to{width:85mm;overflow-wrap:anywhere}.return{font-size:6.8pt;color:#565d73;margin-bottom:2.5mm}.to strong{font-size:1.12em}.address{white-space:pre-line}
.meta{width:72mm;border-collapse:collapse}.meta td{padding:.7mm 0;vertical-align:top}.meta td:first-child{color:#565d73}.meta td:last-child{text-align:right}
h1{font-weight:750;font-size:25pt;line-height:1.1;letter-spacing:-.8pt;margin:0;break-after:avoid}.intro,.note{white-space:pre-line;overflow-wrap:anywhere}.intro{margin:4mm 0 0;max-width:135mm}.reference{margin:4mm 0 0}
.items{width:100%;border-collapse:collapse;margin-top:8mm}.items thead{display:table-header-group}.items th{font-weight:400;color:#565d73;text-align:right;padding:0 0 2mm 6mm;border-bottom:.35mm solid #10162b;font-size:.92em}.items td{padding:3mm 0 3mm 6mm;border-bottom:.2mm solid #d3d8e6;text-align:right;vertical-align:top;white-space:nowrap}.items th:first-child,.items td:first-child{text-align:left;padding-left:0}.items td:first-child{white-space:pre-line;overflow-wrap:anywhere;width:88mm}.items small{display:block;color:#565d73;font-size:.9em;margin-top:.6mm}tr{break-inside:avoid}
.settlement{break-inside:avoid}.totals{width:92mm;max-width:100%;margin:3mm 0 0 auto}.totals div{display:flex;justify-content:space-between;gap:5mm;padding:1.1mm 0}.totals small{display:block;font-size:1em;color:#565d73}.totals span:last-child{white-space:nowrap}.totals .due{font-weight:700;font-size:1.5em;line-height:1.3;border-top:.35mm solid #10162b;margin-top:1.5mm;padding-top:2.5mm}
.tax{color:#565d73;font-size:.92em;margin:5mm 0 0}.payment{display:flex;gap:7mm;align-items:center;margin-top:8mm;background:#f2f4fc;padding:5mm 6mm;break-inside:avoid}.qr{width:27mm;height:27mm;display:block;flex:none}.payment h2{font-size:1.12em;font-weight:700;margin:0 0 1.5mm}.payment dl{display:grid;grid-template-columns:auto 1fr;gap:.3mm 5mm;margin:0}.payment dt{color:#565d73}.payment dd{margin:0;overflow-wrap:anywhere}.payment p{margin:1.5mm 0 0;color:#565d73;font-size:.9em}
.note{margin:7mm 0 0;break-inside:avoid}.footer{margin-top:auto;padding-top:10mm;break-inside:avoid}.footer div{border-top:.2mm solid #d3d8e6;padding-top:3mm;display:flex;justify-content:space-between;gap:8mm;color:#565d73;font-size:7.4pt;line-height:1.55}.footer span{white-space:pre-line}
@page{size:A4;margin:17mm 20mm 11mm 25mm}@media print{body{background:#fff}.toolbar{display:none}.sheet{width:auto;margin:0;padding:0;min-height:268mm}.draft{margin-top:0}}
@media screen and (max-width:620px){.sheet{margin:0;padding:24px 20px;min-height:0}.draft{margin:0 0 20px}.toolbar{padding:0 16px}.top{min-height:0;margin-bottom:28px}.head{flex-direction:column;min-height:0;margin-bottom:28px}.to,.meta{width:100%}.items th,.items td{padding-left:10px}.items td:first-child{width:auto}.payment{flex-direction:column;align-items:flex-start}.footer div{flex-wrap:wrap}}`;

export function mediaInvoiceHtml(row) {
  const d = JSON.parse(row.data), brand = d.brandSnapshot, draft = !row.number, cancel = row.kind === 'cancellation', advance = row.kind === 'advance';
  const title = cancel ? 'Stornorechnung' : advance ? 'Anzahlungsrechnung' : row.kind === 'final' ? 'Schlussrechnung' : 'Rechnung';
  const advances = cancel ? [] : d.advances || [], due = row.total - advances.reduce((sum, a) => sum + a.total, 0), { address, vatId } = splitVatId(d.customerAddress);
  const words = brand.name.trim().split(/\s+/), last = words.length > 1 ? words.pop() : '';
  const meta = [['Rechnungsnummer', row.number || 'beim Ausstellen'], ['Rechnungsdatum', date(d.date)], [advance ? 'Geplanter Termin' : 'Leistungsdatum', date(d.serviceDate)], ...(cancel ? [] : [['Fällig am', date(d.dueDate)]]), ...(vatId ? [['USt-IdNr. Kunde', vatId]] : [])];
  // „Fotoshooting · am 19.12.“ oder eine zweite Zeile: der erste Teil ist die Leistung, der Rest steht klein darunter.
  const item = x => {
    const [, name, more = ''] = x.description.trim().match(/^([\s\S]*?)(?:\n| · )([\s\S]*)$/) || [0, x.description];
    const extra = [more, advance && d.advanceBasis?.total ? `Auftragswert ${eur(d.advanceBasis.total)}. Die Anzahlung wird in der Schlussrechnung vollständig abgezogen.` : ''].filter(Boolean).join('\n');
    return `<tr><td><strong>${esc(name)}</strong>${extra ? `<small>${esc(extra)}</small>` : ''}</td><td>${new Intl.NumberFormat('de-DE').format(x.quantity)} ${esc(x.unit)}</td><td>${eur(x.price)}</td><td>${eur((cancel ? -1 : 1) * x.amount)}</td></tr>`;
  };
  const code = !cancel && d.iban && giroCode({ name: d.sender || '', iban: d.iban, cent: due, reference: row.number || 'Rechnungsnummer folgt' });
  const payment = cancel ? '<section class="payment"><div>Diese Stornorechnung hebt die oben bezeichnete Rechnung auf. Rückzahlungen werden gesondert dokumentiert.</div></section>'
    : due <= 0 ? '<section class="payment"><div>Der Betrag ist mit Ihrer Anzahlung vollständig bezahlt.</div></section>'
    : `<section class="payment">${code ? qrSvg(code) : ''}<div><h2>Bitte bis ${date(d.dueDate)} überweisen</h2><dl><dt>Empfänger</dt><dd>${esc(d.sender)}</dd>${d.iban ? `<dt>IBAN</dt><dd>${esc(d.iban.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 '))}</dd>` : ''}<dt>Verwendungszweck</dt><dd>${esc(row.number || 'Rechnungsnummer, kommt beim Ausstellen')}</dd></dl>${code ? '<p>Oder den Code mit der Banking-App scannen.</p>' : ''}</div></section>`;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(row.number || 'Entwurf')} · ${title}</title><style>${css(brand.color)}</style></head><body><div class="toolbar"><span>${draft ? 'Rechnungsentwurf' : 'Rechnung ' + esc(row.number)}</span><button onclick="window.print()">Drucken / als PDF speichern</button></div><article class="sheet media">
${draft ? '<div class="draft">Entwurf, noch nicht ausgestellt. Die Rechnungsnummer kommt beim Ausstellen.</div>' : ''}
<header class="top">${brand.logo ? `<img class="logo" src="${esc(brand.logo)}" alt="${esc(brand.name)}">` : `<div class="wordmark">${esc(words.join(' '))}${last ? `<span>${esc(last)}</span>` : ''}</div>`}<div class="contact">${[d.sender, d.email, brand.phone].filter(Boolean).map(esc).join('<br>')}</div></header>
<div class="head"><div class="to"><div class="return">${[d.sender, ...String(d.address || '').split('\n')].filter(Boolean).map(esc).join(' · ')}</div><strong>${esc(d.customer || 'Empfänger')}</strong><div class="address">${esc(address)}</div></div><table class="meta">${meta.map(([name, value]) => `<tr><td>${name}</td><td>${esc(value)}</td></tr>`).join('')}</table></div>
<h1>${title}</h1>${d.originalNumber ? `<p class="reference">Bezug: Rechnung ${esc(d.originalNumber)}${d.correctionReason ? '<br>' + esc(d.correctionReason) : ''}</p>` : ''}${!cancel && d.intro ? `<div class="intro">${esc(d.intro)}</div>` : ''}
<table class="items"><thead><tr><th>Leistung</th><th>Menge</th><th>Einzelpreis</th><th>Betrag</th></tr></thead><tbody>${d.items.map(item).join('')}</tbody></table>
<section class="settlement"><div class="totals">${advances.length ? `<div><span>Gesamtbetrag</span><span>${eur(row.total)}</span></div>` : ''}${advances.map(a => `<div><span>Anzahlung ${esc(a.number)}<small>bereits bezahlt</small></span><span>${eur(-a.total)}</span></div>`).join('')}<div class="due"><span>${cancel ? 'Stornobetrag' : 'Zu zahlen'}</span><span>${eur(due)}</span></div></div>
<p class="tax">Gemäß § 19 UStG steuerfrei (Steuerbefreiung für Kleinunternehmer). Es wird keine Umsatzsteuer berechnet.</p>${payment}</section>
${!cancel && d.note ? `<div class="note">${esc(d.note)}</div>` : ''}
<footer class="footer"><div><span>${esc(brand.name)}\nInhaber: ${esc(d.sender)}</span><span>${esc(d.address)}</span><span>${/^DE\d{9}/.test(d.taxId || '') ? 'USt-IdNr.' : 'Steuernummer'}\n${esc(d.taxId)}</span></div></footer>
</article></body></html>`;
}
