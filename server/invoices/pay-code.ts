// @ts-nocheck
// QR-Code für die Überweisung auf der Rechnung, für alle Designs gleich.
import { giroCode, qrCode } from './qr-code.ts';

/** SVG oder ''. Der Code steht nur dort, wo wirklich noch der volle Betrag zu überweisen ist. */
export function payCode(row, color = '#18181b') {
  const d = JSON.parse(row.data);
  if (row.kind === 'cancellation' || d.historical || !d.iban || (row.status && !['draft', 'open'].includes(row.status))) return '';
  // Rechnungen von früher behalten ihr Aussehen: „payCode“ setzt erst das Ausstellen (server/invoices/invoices.ts).
  if (row.number && !d.payCode && d.brandSnapshot?.invoiceDesign !== 'olenberg-media-v1') return '';
  const due = row.total - (d.advances || []).reduce((sum, a) => sum + a.total, 0);
  const text = giroCode({ name: d.sender || '', iban: d.iban, cent: due, reference: row.number || 'Rechnungsnummer folgt' });
  if (!text) return '';
  const grid = qrCode(text), size = grid.length;
  let path = '';
  grid.forEach((line, y) => { for (let x = 0; x < size; x++) if (line[x]) { let run = 1; while (line[x + run]) run++; path += `M${x} ${y}h${run}v1h-${run}z`; x += run; } });
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR-Code für die Überweisung" shape-rendering="crispEdges"><path fill="${color}" d="${path}"/></svg>`;
}
