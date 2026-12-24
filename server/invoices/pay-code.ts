// QR-Code für die Überweisung auf der Rechnung, für alle Designs gleich.
import type { Row } from '../store/storage.ts';
import { credited, dataOf, MEDIA_DESIGN } from './format.ts';
import { giroCode, qrCode } from './qr-code.ts';

/** SVG oder ''. Der Code steht nur dort, wo wirklich noch der volle Betrag zu überweisen ist. */
export function payCode(row: Row, color = '#18181b') {
  const d = dataOf(row);
  if (row.kind === 'cancellation' || d.historical || !d.iban || (row.status && !['draft', 'open'].includes(row.status))) return '';
  // Rechnungen von früher behalten ihr Aussehen: „payCode“ setzt erst das Ausstellen (server/invoices/invoices.ts).
  if (row.number && !d.payCode && d.brandSnapshot?.invoiceDesign !== MEDIA_DESIGN) return '';
  const text = giroCode({ name: d.sender || '', iban: d.iban, cent: row.total - credited(d), reference: row.number || 'Rechnungsnummer folgt' });
  if (!text) return '';
  const grid = qrCode(text), size = grid.length;
  // Dunkle Module einer Zeile, die nebeneinander liegen, werden ein Rechteck.
  const path = grid.map((line, y) =>
    line.map(Number).join('').replace(/1+|0/g, (run, x: number) => run === '0' ? '' : `M${x} ${y}h${run.length}v1h-${run.length}z`)).join('');
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR-Code für die Überweisung" shape-rendering="crispEdges"><path fill="${color}" d="${path}"/></svg>`;
}
