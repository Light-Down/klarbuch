// Anzeige und Eingabe von Beträgen und Tagen. Beträge sind überall ganze Cent, Tage 'JJJJ-MM-TT'.
const euroFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const wholeFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

export const euro = (cent: number) => euroFormat.format(cent / 100);
/** Ohne Nachkommastellen, nur für Diagramme und grobe Angaben. */
export const euroWhole = (cent: number) => wholeFormat.format(cent / 100);
export const euroSigned = (cent: number) => (cent > 0 ? '+' : '') + euro(cent);

/** Liest eine deutsche Betragseingabe („1.234,56“, „12,5“, „12.50“) als Cent. null, wenn es kein gültiger Betrag ist. */
export function parseEuro(text: string): number | null {
  const raw = text.replace(/[\s€]/g, '');
  let plain: string;
  if (/^[+-]?\d{1,3}(\.\d{3})+(,\d{0,2})?$/.test(raw)) plain = raw.replace(/\./g, '').replace(',', '.');
  else if (/^[+-]?\d+([.,]\d{0,2})?$/.test(raw)) plain = raw.replace(',', '.');
  else return null;
  const negative = plain.startsWith('-'), [whole = '0', part = ''] = plain.replace(/^[+-]/, '').split('.');
  const cent = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  return Number.isSafeInteger(cent) ? (negative ? -cent : cent) : null;
}
/** Cent als Text für ein Eingabefeld: 1234 → „12,34“. */
export const euroInput = (cent: number | null | undefined) => cent == null ? '' : (cent / 100).toFixed(2).replace('.', ',');

export const dateTime = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
/** '2026-12-22' → „22.12.2026“ */
export const date = (day: string | null | undefined) => day ? day.slice(0, 10).split('-').reverse().join('.') : '';
/** '2026-12-22' → „22. Dez.“ */
export const dateShort = (day: string) => new Date(day.slice(0, 10) + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
/** '2026-12' → „Dezember 2026“ */
export const month = (ym: string) => new Date(ym.slice(0, 7) + '-15T12:00:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
export const monthNames = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** Heutiges Datum in Deutschland als 'JJJJ-MM-TT'. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const addDays = (day: string, days: number) => new Date(Date.parse(day + 'T12:00:00Z') + days * 864e5).toISOString().slice(0, 10);
/** Ganze Tage von a bis b (negativ, wenn b vor a liegt). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
export const plural = (count: number, one: string, many: string) => count + ' ' + (count === 1 ? one : many);
