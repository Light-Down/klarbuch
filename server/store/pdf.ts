// PDF-Erzeugung mit Chrome und die Vorlagen für Monatsbericht und Jahresübersicht.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { ownerText } from '../app/owner.ts';
import type { Row } from './storage.ts';

export const PDF_RENDERER_VERSION = 3;
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
const eur = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n / 100);
const date = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('de-DE');
const rowsTable = (rows: Row[]) =>
  `<table><thead><tr><th>Datum</th><th>Beschreibung / Kategorie</th><th>Beleg</th><th class="num">Betrag</th></tr></thead><tbody>${rows.map(x => `<tr><td>${date(x.date)}</td><td>${esc(x.description)}<small>${esc(x.category)}${x.classification === 'asset' ? ' · Anschaffung' : ''}</small></td><td>${esc(x.file_name || 'Fehlt')}</td><td class="num">${x.type === 'income' ? '+' : '-'} ${eur(x.amount)}</td></tr>`).join('') || '<tr><td colspan="4">Keine betrieblichen Zahlungen in diesem Zeitraum.</td></tr>'}</tbody></table>`;
const totals = (income: number, expense: number) =>
  `<div class="totals"><div>Einnahmen<strong>${eur(income)}</strong></div><div>Auszahlungen<strong>${eur(expense)}</strong></div><div>Zahlungsüberschuss<strong>${eur(income - expense)}</strong></div></div>`;
function document(title: string, content: string, created: string) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4;margin:17mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#23382e;line-height:1.5;margin:0}h1{font-size:25px;margin:6px 0 10px}h2{font-size:16px;margin:28px 0 12px;break-after:avoid}p{margin:9px 0}.brand{font-size:11px;letter-spacing:2px;color:#587764}.totals{display:flex;gap:15px;padding:20px 0;border-top:1px solid #cdd9ce;border-bottom:1px solid #cdd9ce;margin:24px 0}.totals>div{flex:1}.totals strong{display:block;font-size:19px;margin-top:7px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{text-align:left;padding:9px 6px;border-bottom:1px solid #dde3df;vertical-align:top;overflow-wrap:anywhere}th:first-child{width:16%}th:nth-child(3){width:22%}th:last-child{width:19%}.num{text-align:right;white-space:nowrap}small{display:block;color:#64766c}.note{white-space:pre-wrap;border:1px solid #d8e1d9;padding:14px;margin:15px 0;break-inside:avoid}tr{break-inside:avoid}thead{display:table-header-group}.footer{margin-top:25px;padding-top:15px;border-top:1px solid #cdd9ce;font-size:10px;color:#64766c}</style></head><body><div class="brand">KLARBUCH · LOKALE ABLAGE</div><h1>${esc(title)}</h1><p>Erstellt am ${esc(new Date(created).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }))}</p>${content}<div class="footer">Dieser gespeicherte Bericht dokumentiert den Datenstand zum Erstellungszeitpunkt. Korrekturen erzeugen eine neue Datei; frühere Berichte bleiben erhalten.</div></body></html>`;
}
export function monthHtml(d: Row) {
  const rows = d.rows.filter((x: Row) => x.classification !== 'private');
  return document(
    'Monatsbericht ' + d.month,
    totals(d.income, d.expense) +
      `<p>${d.missing} betriebliche Buchung(en) ohne Beleg · ${d.assets.length} Anschaffung(en) · ${d.documents.length} zusätzliche Originalbelege.</p><p>Der Zahlungsüberschuss ist weder der steuerliche Gewinn noch ein automatisch abzuführender Betrag.</p><h2>Zahlungen im Monat</h2>${rowsTable(rows)}<h2>Offene Rechnungen zum Monatsende</h2><p>Offener Betrag: <strong>${eur(d.openAmount)}</strong>. Aus dem Datenbestand zum Erstellungszeitpunkt rekonstruiert.</p>${d.open.map((x: Row) => `<p>${esc(x.number)} · ${esc(x.customer)} · fällig ${date(x.due)} · ${eur(x.remaining)}</p>`).join('') || '<p>Keine offenen Rechnungen.</p>'}<h2>Absprachen und Hinweise</h2><p>Vereinbarter Betrag: ${eur(d.note.agreedAmount || 0)} · Tatsächlich abgeführt: ${eur(d.note.transferredAmount || 0)}</p><div class="note">${esc(d.note.note || 'Keine zusätzlichen Hinweise hinterlegt.')}</div><p>Beträge manuell nach deiner Vereinbarung angegeben. ${ownerText('Reine Notiz ohne automatische Berechnung.')}</p>`,
    d.created,
  );
}
export function annualHtml(year: string, all: Row[], a: Row) {
  const rows = all.filter(x => x.date.startsWith(year) && x.classification !== 'private');
  const sum = (type: string) => rows.filter(x => x.type === type).reduce((s, x) => s + x.amount, 0);
  const cats: Record<string, number> = {};
  rows.filter(x => x.type === 'expense').forEach(x => (cats[x.category] = (cats[x.category] || 0) + x.amount));
  return document(
    'Jahresübersicht ' + year,
    totals(sum('income'), sum('expense')) +
      `<h2>Auszahlungen nach Kategorie</h2>${
        Object.entries(cats)
          .map(([k, v]) => `<p>${esc(k)}: ${eur(v)}</p>`)
          .join('') || '<p>Keine Auszahlungen.</p>'
      }<h2>Vorläufige EÜR-Vorbereitung</h2><p>Betriebliche Einnahmen: ${eur(a.income)}<br>Laufende Betriebsausgaben: ${eur(a.operatingExpense)}<br>Erfasste Abschreibung / Sofortabzug: ${eur(a.depreciation)}<br><strong>Vorläufiges Ergebnis: ${eur(a.preliminaryResult)}</strong></p><p>Noch zu prüfen: ${a.pending.length} Anlage(n) und ${a.unassigned.length} nicht zugeordnete Anschaffung(en).</p><p>Vorbereitung für die Steuererklärung, keine amtliche EÜR. Weitere steuerliche Anpassungen sind gesondert zu prüfen. Private Geldbewegungen sind aus dieser Jahresübersicht ausgenommen.</p><h2>Betriebliche Zahlungen</h2>${rowsTable(rows)}`,
    new Date().toISOString(),
  );
}
export function annualCsv(year: string, rows: Row[]) {
  const safe = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const data = [
    ['Zahlungsdatum', 'Beschreibung', 'Art', 'Betrag EUR', 'Kategorie', 'Zuordnung', '§19 Umsatz', 'Notiz', 'Beleg'],
    ...rows
      .filter(x => x.date.startsWith(year))
      .map(x => [
        x.date,
        x.description,
        x.type === 'income' ? 'Einnahme' : 'Ausgabe',
        (x.amount / 100).toFixed(2).replace('.', ','),
        x.category,
        x.classification,
        x.turnover === 1 || (x.turnover === 2 && x.type === 'income') ? 'Ja' : 'Nein',
        x.note,
        x.file_name || 'Fehlt',
      ]),
  ];
  return '\ufeff' + data.map(x => x.map(safe).join(';')).join('\r\n');
}
const isPdf = (bytes: Buffer) => bytes.toString('latin1', 0, 5) === '%PDF-';
/** Das fertige PDF, sobald Chrome es vollständig geschrieben hat; vorher null. */
function finishedPdf(file: string) {
  const bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
  return bytes && isPdf(bytes) && bytes.subarray(-100).includes('%%EOF') ? bytes : null;
}
export async function renderPdf(html: string, workDir: string): Promise<Buffer> {
  const chrome = process.env.KLARBUCH_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!fs.existsSync(chrome)) throw Error('Für den PDF-Export wird Google Chrome benötigt. Deine Buchungen bleiben gespeichert.');
  const dir = fs.mkdtempSync(path.join(workDir, 'pdf-')), input = path.join(dir, 'dokument.html'), output = path.join(dir, 'dokument.pdf');
  // No external resources or scripts are needed for these static documents.
  const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";
  const clean = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
  fs.writeFileSync(input, clean, { mode: 0o600 });
  const options = [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-breakpad',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + path.join(dir, 'profil'), '--no-pdf-header-footer',
    '--print-to-pdf=' + output, pathToFileURL(input).href,
  ];
  try {
    // Chrome beendet sich nach dem Schreiben nicht immer selbst: Sobald die Datei vollständig ist, wird es beendet.
    return await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(chrome, options, { stdio: 'ignore' });
      let pdf: Buffer | null = null, failure: Error | null = null, force: NodeJS.Timeout | undefined;
      const stop = () => {
        clearInterval(poll);
        clearTimeout(timeout);
        child.kill('SIGTERM');
        force ??= setTimeout(() => child.kill('SIGKILL'), 3000).unref();
      };
      const poll = setInterval(() => {
        pdf = finishedPdf(output);
        if (pdf) stop();
      }, 100);
      const timeout = setTimeout(() => {
        failure = Error('PDF-Erstellung dauert zu lange.');
        stop();
      }, 45000);
      const done = (error?: Error) => {
        clearInterval(poll);
        clearTimeout(timeout);
        clearTimeout(force);
        const bytes = pdf ?? (failure ? null : finishedPdf(output));
        if (bytes && !error) resolve(bytes);
        else reject(error ?? failure ?? Error('PDF-Erstellung fehlgeschlagen.'));
      };
      child.once('error', done);
      child.once('close', () => done());
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
