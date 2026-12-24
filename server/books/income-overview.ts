// Einnahmenübersicht: tatsächlich erhaltene betriebliche Zahlungen in einem Zeitraum, als Daten, CSV und PDF-Vorlage.
import { owner } from '../app/owner.ts';
import { addDays, isDay } from '../finance/calc.ts';
import type { Row } from '../store/storage.ts';

interface Source {
  entries: Row[];
  invoices?: Row[];
  payments?: Row[];
  source?: { payments?: Row[]; customers?: Row[] };
}
interface Payment {
  id: string;
  date: string;
  customer: string;
  service: string;
  serviceDate: string;
  kind: string;
  method: string;
  reference: string;
  amount: number;
}
export interface Overview {
  from: string;
  to: string;
  rows: Payment[];
  count: number;
  total: number;
}

export function validateRange(from: unknown, to: unknown): asserts from is string {
  const valid = (x: unknown): x is string => isDay(x) && x.startsWith('20') && addDays(x, 0) === x;
  if (!valid(from) || !valid(to) || from > to)
    throw Error('Bitte einen gültigen Zeitraum eingeben; „Von“ muss vor oder gleich „Bis“ liegen.');
}

/** source sind die Angaben aus dem einmaligen Kundenimport (Leistung, Zahlungsweg und Zählung aus dem alten Buch). */
export function incomeOverview({ entries, invoices = [], payments = [], source = {} }: Source, from: string, to: string): Overview {
  validateRange(from, to);
  const imported = new Map((source.payments || []).map(p => [p.entryId, p])),
    customers = new Map((source.customers || []).map(c => [c.id, c]));
  const invoiceById = new Map(invoices.map(i => [i.id, i])),
    paymentByEntry = new Map(payments.map(p => [p.entry_id, p]));

  const toRow = (e: Row): Payment => {
    const p = imported.get(e.id),
      c = customers.get(p?.customerId === 'angelika-tip' ? 'angelika' : p?.customerId);
    const payment = paymentByEntry.get(e.id),
      invoice = invoiceById.get(payment?.invoice_id),
      d: Row | null = invoice ? JSON.parse(invoice.data) : null;
    const items = d?.items
      ?.map((x: Row) => x.description)
      .filter(Boolean)
      .join('; ');
    const row = {
      id: e.id,
      date: e.date,
      customer: c?.customer || d?.customer || 'Nicht hinterlegt',
      service: c?.area || items || e.description,
      serviceDate: c?.serviceDate || d?.serviceDate || '',
      kind: d?.kind === 'advance' ? 'Anzahlung' : payment?.kind === 'refund' ? 'Rückzahlung' : 'Zahlung',
      method: p?.method || 'Nicht hinterlegt',
      reference: p?.bookRef || invoice?.number || '',
      amount: e.amount,
    };
    if (p && c?.area === 'Hochzeit') {
      row.service = 'Hochzeitsfotografie';
      row.kind = Number(p.amount) === Number(c.contractTotal) * 0.25 ? 'Anzahlung' : 'Restzahlung';
      if (p.customerId === 'angelika-tip' && /Trinkgeld/.test(e.description)) row.kind = 'Trinkgeld';
    }
    if (p?.customerId === 'necla-shooting' && e.note.includes('Paarshooting')) {
      row.service = 'Paarshooting';
      row.serviceDate = '';
    }
    if (p?.customerId === 'reha' && e.note.includes('Originalrechnung Nr. 2 vom 25.07.2026')) {
      row.service = 'Videodreh inkl. Schnitt für Social-Media-Werbung; Anfahrt';
      row.serviceDate = '2026-07-24';
      row.reference += ' · Rechnung 2';
    }
    if (invoice) row.reference = invoice.number + (p?.bookRef ? ' · ' + p.bookRef : '');
    return row;
  };
  const rows = entries
    .filter(e => !e.archived && e.type === 'income' && e.classification !== 'private' && e.date >= from && e.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map(toRow);
  return { from, to, rows, count: rows.length, total: rows.reduce((sum, r) => sum + r.amount, 0) };
}

const date = (day: string) => (day ? [day.slice(8, 10), day.slice(5, 7), day.slice(0, 4)].join('.') : 'Nicht hinterlegt');
export function overviewCsv(report: Overview) {
  const amount = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
  // Ein Apostroph vor =, +, - und @ verhindert, dass die Tabelle den Text als Formel ausführt.
  const cell = (value: string) => '"' + value.replace(/^(?=\s*[=+@\-\t\r])/, "'").replaceAll('"', '""') + '"';
  const lines = [
    ['Einnahmenübersicht', date(report.from) + ' bis ' + date(report.to)],
    ['Tatsächlich erhaltene betriebliche Zahlungen; Anzahlungen enthalten. Einnahmen sind nicht gleich Gewinn.'],
    [],
    ['Zahlungsdatum', 'Kunde', 'Leistung', 'Leistungsdatum', 'Zahlungsart', 'Zahlungsweg', 'Referenz', 'Betrag EUR'],
    ...report.rows.map(r => [date(r.date), r.customer, r.service, date(r.serviceDate), r.kind, r.method, r.reference, amount(r.amount)]),
    ['Gesamtsumme', '', '', '', '', '', '', amount(report.total)],
  ];
  return '\ufeff' + lines.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function overviewHtml(report: Overview) {
  const esc = (value: string) => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
  const eur = (cents: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Einnahmenübersicht - ${owner.name}</title><style>
 @page{size:A4;margin:18mm 15mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#242424;line-height:1.45;margin:0}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px}p{margin:5px 0}.period{font-size:13px}.intro{color:#555;margin:14px 0 20px}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}th,td{padding:10px 7px;border-bottom:1px solid #dedede;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f2f2f2;font-size:9px}thead{display:table-header-group}tr{break-inside:avoid}th:nth-child(1){width:17%}th:nth-child(2){width:27%}th:nth-child(3){width:40%}th:nth-child(4){width:16%}.amount{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}small{display:block;color:#626262;font-size:9px;margin-top:3px}.total{display:flex;justify-content:space-between;gap:20px;border-top:2px solid #333;margin-top:20px;padding-top:12px;font-size:14px;font-weight:bold;break-inside:avoid}
 </style></head><body><h1>${owner.businessName}</h1><p>${owner.name}</p><h2>Einnahmenübersicht</h2><p class="period">Einnahmen vom ${date(report.from)} bis ${date(report.to)}</p><p class="intro">${report.count} Zahlung${report.count === 1 ? '' : 'en'}. Aufgeführt nach Zahlungsdatum.</p><table><thead><tr><th>Zahlungseingang</th><th>Kunde</th><th>Leistung</th><th class="amount">Betrag</th></tr></thead><tbody>${report.rows.map(r => `<tr><td>${date(r.date)}<small>${esc(r.method)}</small></td><td>${esc(r.customer)}</td><td>${esc(r.service)}<small>${esc(r.kind)}${r.serviceDate ? ' · Leistung am ' + date(r.serviceDate) : ''}</small></td><td class="amount">${eur(r.amount)}</td></tr>`).join('') || '<tr><td colspan="4">Keine Einnahmen im ausgewählten Zeitraum.</td></tr>'}</tbody></table><div class="total"><span>Gesamteinnahmen</span><span>${eur(report.total)}</span></div></body></html>`;
}
