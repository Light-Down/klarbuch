// Prüft Rechnungsdaten und baut das Rechnungsbild. Das Design bestimmt die auf der Rechnung gespeicherte Marke.
import type { Row } from '../store/storage.ts';
import { advanceAmount, isValidAdvance, lineTotal } from './calc.ts';
import { matchmakerInvoiceHtml, trueLoveInvoiceHtml } from './design.ts';
import { count, credited, dataOf, date, designs, esc, eur, invoiceTitle, MEDIA_DESIGN, type InvoiceData, type InvoiceItem } from './format.ts';
import { mediaInvoiceHtml } from './media-design.ts';
import { payCode } from './pay-code.ts';

const MAX = 999999900;
const isDay = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value))
  && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const bounded = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isColor = (value: string) => /^#[a-fA-F0-9]{6}$/.test(value);
const check = (ok: unknown, message: string) => { if (!ok) throw Error(message); };

function checkItem(item: InvoiceItem): InvoiceItem {
  check(bounded(item.description, 300) && item.description.trim() && bounded(item.unit || '', 30) && Number.isFinite(item.quantity)
    && item.quantity > 0 && item.quantity <= 100000 && Number.isInteger(item.price) && item.price >= 0 && item.price <= MAX,
  'Bitte Beschreibung, Menge und Einzelpreis jeder Position prüfen.');
  return { ...item, amount: lineTotal(item) };
}

/** Prüft die Angaben, trägt die Beträge der Positionen ein und gibt die Summe zurück. final: Alles für eine fertige Rechnung ist da. */
export function validateInvoice(data: InvoiceData, final = false): number {
  check(data && typeof data === 'object', 'Rechnungsdaten fehlen.');
  const short = (['sender', 'address', 'taxId', 'iban', 'email', 'customer', 'customerAddress'] as const).every(key => bounded(data[key] ?? '', 500));
  check(short && bounded(data.note ?? '', 1500) && bounded(data.intro ?? '', 1500), 'Bitte die Textfelder prüfen.');
  check(isDay(data.date) && isDay(data.serviceDate) && isDay(data.dueDate) && data.dueDate >= data.date,
    'Bitte Rechnungs-, Leistungs- und Fälligkeitsdatum prüfen.');
  check(Array.isArray(data.items) && data.items.length && data.items.length <= 50, 'Bitte 1 bis 50 Positionen erfassen.');
  const mail = data.customerEmail ?? (data.customerEmail === null ? 0 : '');
  check(bounded(mail, 254) && (!mail || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(mail)), 'Bitte Kunden-E-Mail prüfen.');
  check(data.profileId === undefined || bounded(data.profileId, 80), 'Ungültiges Markenprofil.');
  const brand = data.brandSnapshot;
  if (brand) check((brand.invoiceDesign === undefined || designs.includes(brand.invoiceDesign)) && bounded(brand.phone || '', 40)
    && bounded(brand.name, 250) && isColor(brand.color) && (!brand.logoBackground || isColor(brand.logoBackground)) && bounded(brand.logo || '', 700000)
    && (!brand.logo || /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(brand.logo)), 'Ungültiges Markenprofil auf der Rechnung.');
  data.items = data.items.map(checkItem);
  const total = data.items.reduce((sum, item) => sum + item.amount, 0);
  check(Number.isSafeInteger(total) && total > 0 && total <= MAX, 'Der Gesamtbetrag muss positiv sein und unter 10 Millionen Euro liegen.');
  if (final) check((['sender', 'address', 'taxId', 'customer', 'customerAddress'] as const).every(key => data[key]?.trim()),
    'Für die fertige Rechnung bitte Absender, Anschrift, Steuernummer oder USt-IdNr. und Empfänger samt Anschrift ergänzen.');
  const basis = data.advanceBasis;
  if (basis) {
    check(['euro', 'percent'].includes(basis.mode) && Number.isFinite(basis.value) && basis.value > 0, 'Bitte einen positiven Anzahlungsbetrag wählen.');
    const full = validateInvoice({ ...data, advanceBasis: undefined, items: basis.items }), amount = advanceAmount(full, basis.mode, basis.value);
    const [only] = data.items;
    check(isValidAdvance(full, basis.mode, basis.value) && Number.isSafeInteger(amount) && data.items.length === 1 && only!.quantity === 1
      && only!.price === amount && total === amount, 'Anzahlungsbetrag und Position stimmen nicht mit dem Auftrag überein.');
    Object.assign(basis, { total: full, amount });
  }
  return total;
}

const css = `*{box-sizing:border-box}body{font:13px Arial,sans-serif;color:#222;margin:0;background:#eee;line-height:1.5}.sheet{max-width:800px;margin:30px auto;padding:55px 60px 40px;background:#fff;min-height:1050px}.toolbar{max-width:800px;margin:20px auto;display:flex;justify-content:space-between;gap:15px;align-items:center}button{padding:12px 20px;border:1px solid #333;border-radius:5px;background:#222;color:white;cursor:pointer}.sender{font-size:19px;font-weight:700;margin-bottom:5px}.address{white-space:pre-line;color:#555}.top{display:flex;justify-content:space-between;gap:25px}.recipient{margin:65px 0 40px;white-space:pre-line}.meta{margin-top:30px;display:grid;grid-template-columns:1fr 1fr;gap:10px}h1{font-size:29px;letter-spacing:-.6px;margin:0}table{border-collapse:collapse;width:100%;margin-top:35px}th{text-align:left;border-bottom:2px solid #333;font-size:11px;padding:12px 7px}td{border-bottom:1px solid #ddd;padding:16px 7px;vertical-align:top}.num{text-align:right;white-space:nowrap}.sum{margin:25px 0 10px auto;width:300px;display:flex;justify-content:space-between;border-top:2px solid #222;padding-top:15px;font-size:18px;font-weight:700}.tax{margin:24px 0;font-size:12px}.paycode{display:flex;gap:14px;align-items:center;break-inside:avoid}.paycode p{margin:0 0 6px}.paycode~.footer{margin-top:26px}.sheet:has(.paycode) .recipient{margin:40px 0 28px}.sheet:has(.paycode) .meta{margin-top:20px}.sheet:has(.paycode) table{margin-top:22px}.sheet:has(.paycode) td{padding:12px 7px}.qr{display:block;flex:none;width:96px;height:96px}.note{white-space:pre-line;margin-top:25px}.footer{margin-top:70px;border-top:1px solid #ddd;padding-top:20px;font-size:11px;color:#666;white-space:pre-line}.draft{padding:12px;border:1px dashed #aaa;margin-bottom:30px;text-align:center;letter-spacing:2px}@page{size:A4;margin:15mm}@media print{body{background:white}.toolbar{display:none}.sheet{margin:0;padding:0;max-width:none;min-height:0}tr{break-inside:avoid}.sum,.tax,.footer{break-inside:avoid}}@media(max-width:600px){.sheet{padding:30px 20px;margin:0}.toolbar{padding:10px}.meta{grid-template-columns:1fr}.top{flex-direction:column}table{font-size:11px}.sum{width:100%}}`;

function classicInvoiceHtml(row: Row) {
  const d = dataOf(row), draft = !row.number, cancel = row.kind === 'cancellation', brand = d.brandSnapshot, advances = d.advances || [];
  const code = payCode(row, '#222'), sum = (name: string, amount: number) => `<div class="sum"><span>${name}</span><span>${eur(amount)}</span></div>`;
  const line = (item: InvoiceItem, i: number) => `<tr><td>${i + 1}</td><td>${esc(item.description)}</td><td class="num">${count(item.quantity)} ${esc(item.unit)}</td>`
    + `<td class="num">${eur(item.price)}</td><td class="num">${eur((cancel ? -1 : 1) * item.amount)}</td></tr>`;
  const payment = `<p>Bitte überweise den ${advances.length ? 'Restbetrag' : 'Gesamtbetrag'} bis zum ${date(d.dueDate)}`
    + `${d.iban ? ' auf die unten angegebene Bankverbindung' : ''}${row.number ? ' und gib die Rechnungsnummer als Verwendungszweck an' : ''}.</p>`;
  return [
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(row.number || 'Entwurf')} · Rechnung</title><style>${css}</style></head><body>`,
    `<div class="toolbar"><span>${draft ? 'Entwurf · noch keine ausgestellte Rechnung' : 'Rechnung ' + esc(row.number)}</span>`,
    '<button onclick="window.print()">Drucken / als PDF speichern</button></div>',
    `<article class="sheet">${draft ? '<div class="draft">ENTWURF · NICHT AUSGESTELLT</div>' : ''}`,
    brand ? `<div style="border-top:4px solid ${esc(brand.color)};padding:16px 0 22px">` : '',
    brand?.logo ? `<img src="${esc(brand.logo)}" alt="${esc(brand.name)}" style="max-width:180px;max-height:65px;object-fit:contain"></div>`
      : brand ? `<strong style="font-size:22px;color:${esc(brand.color)}">${esc(brand.name)}</strong></div>` : '',
    `<div class="top"><div><div class="sender">${esc(d.sender || 'Absender')}</div><div class="address">${esc(d.address)}</div></div>`,
    `<div class="address">${esc(d.email)}</div></div>`,
    `<div class="recipient"><strong>${esc(d.customer || 'Empfänger')}</strong>\n${esc(d.customerAddress)}</div><h1>${invoiceTitle(row.kind)}</h1>`,
    d.originalNumber ? `<p>Bezug: Rechnung ${esc(d.originalNumber)} · ${esc(d.correctionReason || '')}</p>` : '',
    `<div class="meta"><span>Rechnungsnummer: <strong>${esc(row.number || 'Entwurf')}</strong></span><span>Rechnungsdatum: ${date(d.date)}</span>`,
    `<span>Leistungsdatum: ${date(d.serviceDate)}</span><span>Zahlbar bis: ${date(d.dueDate)}</span></div>`,
    '<table><thead><tr><th>Pos.</th><th>Leistung / Beschreibung</th><th class="num">Menge</th><th class="num">Einzelpreis</th><th class="num">Betrag</th></tr></thead>',
    `<tbody>${d.items.map(line).join('')}</tbody></table>${sum('Gesamtbetrag', row.total)}`,
    ...advances.map(a => `<p style="text-align:right">Bereits gezahlte Anzahlung ${esc(a.number)}: − ${eur(a.total)}</p>`),
    advances.length ? sum('Restbetrag', row.total - credited(d)) : '',
    '<div class="tax">Gemäß § 19 UStG ist diese Leistung von der Umsatzsteuer befreit.</div>',
    cancel ? '<p>Diese Stornorechnung hebt die oben bezeichnete Rechnung auf. Tatsächliche Rückzahlungen werden gesondert dokumentiert.</p>'
      : code ? `<div class="paycode">${code}<div>${payment}<p>Oder den Code mit der Banking-App scannen.</p></div></div>` : payment,
    d.note ? `<div class="note">${esc(d.note)}</div>` : '',
    `<div class="footer">${esc(d.sender)} · ${esc(d.address).replace(/\n/g, ' · ')}\nSteuernummer / USt-IdNr.: ${esc(d.taxId)}`,
    `${d.iban ? '\nIBAN: ' + esc(d.iban) : ''}${d.email ? '\n' + esc(d.email) : ''}</div></article></body></html>`,
  ].join('');
}

const byDesign: Record<string, (row: Row) => string> = {
  [MEDIA_DESIGN]: mediaInvoiceHtml, 'true-love-v1': trueLoveInvoiceHtml, 'matchmaker-v1': matchmakerInvoiceHtml,
};

export function invoiceHtml(row: Row) {
  const { historical, brandSnapshot } = dataOf(row), html = (byDesign[brandSnapshot?.invoiceDesign ?? ''] ?? classicInvoiceHtml)(row);
  if (!historical) return html;
  const notice = [
    '<section style="border:1px solid #aaa;padding:16px;margin-bottom:24px;break-inside:avoid"><strong>REKONSTRUKTION · ORIGINAL NICHT VORHANDEN</strong>',
    `<p>Nachträglich erstellt am ${esc(historical.reconstructedAt.slice(0, 10))}. Keine erneute Rechnungsausstellung und keine Zahlungsaufforderung. `,
    'Die Gestaltung wurde in Klarbuch neu erstellt.</p>',
    `<p>Vollständig bezahlt am ${esc(historical.paymentDate)} · ${eur(row.total)}<br>Ursprünglicher Verwendungszweck: ${esc(historical.reference)}</p>`,
    `<p>Grundlage der Rekonstruktion: ${esc(historical.evidence)}</p></section>`,
  ].join('');
  return html.replace(/(<article class="sheet[^"]*">)/, (sheet: string) => sheet + notice).replace('</style>', '.payment{display:none!important}</style>')
    .replace(/<p>Bitte überweise[^]*?<\/p>/, '<p>Der Betrag wurde bereits vollständig bezahlt. Keine erneute Zahlung erforderlich.</p>');
}
