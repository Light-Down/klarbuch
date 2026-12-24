// Ein ausgelesener Beleg als Entwurf: Felder, Prüfung, Anteil. Ohne Datenbank, KI und Node, denn die Oberfläche rechnet damit auch.
import { businessPart } from '../bank/shared.ts';
import { fail, today as berlinToday } from '../app/common.ts';
import type { DraftFields, Extraction } from './types.ts';

export const CATEGORIES = ['Software & Abos', 'Büro & Telefon', 'Material & Waren', 'Fahrtkosten', 'Versicherungen', 'Zahlungsgebühren', 'Sonstiges'];

const noon = (day: string) => Date.parse(day + 'T12:00:00Z');
export const addDays = (day: string, days: number) => new Date(noon(day) + days * 864e5).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => (noon(to) - noon(from)) / 864e5;
export const euroText = (cent: number) => (cent / 100).toFixed(2).replace('.', ',') + ' €';
export const dayText = (day: string) => day.split('-').reverse().join('.');
export const clip = (value: unknown, length: number) => String(value ?? '').trim().slice(0, length);
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(noon(day));

/** Prüft die Antwort der KI, bevor daraus ein Entwurf wird. Nichts davon wird ungeprüft gebucht. */
export function normalizeExtraction(x: any): Extraction {
  if (!x || typeof x !== 'object') fail('Die KI-Antwort war unvollständig.');
  const cents = (value: unknown) => Math.max(0, Math.round(Number(value || 0) * 100));
  const percent = (value: unknown) => Math.min(100, Math.max(0, Number(value) || 0));
  const invoiceDate = clip(x.invoice_date, 10);
  return {
    isReceipt: x.is_receipt !== false,
    direction: x.direction === 'income' ? 'income' : 'expense',
    documentType: clip(x.document_type, 30) || 'Sonstiges',
    vendor: clip(x.vendor, 80),
    invoiceNumber: clip(x.invoice_number, 60),
    invoiceDate: isDay(invoiceDate) ? invoiceDate : '',
    currency: (clip(x.currency, 3) || 'EUR').toUpperCase(),
    gross: cents(x.gross_total),
    net: cents(x.net_total),
    vat: cents(x.vat_total),
    vatRate: percent(x.vat_rate),
    description: clip(x.description, 120),
    category: CATEGORIES.includes(x.category) ? x.category : 'Sonstiges',
    share: Math.round(percent(x.business_share)),
    shareReason: clip(x.share_reason, 200),
    confidence: ['hoch', 'mittel', 'niedrig'].includes(x.confidence) ? x.confidence : 'niedrig',
    paidFromBalance: x.paid_from_balance === true,
    hints: clip(x.hints, 400),
    ...(x.share_from_comment === true && { shareFromComment: true }),
    ...(x.paid_cash === true && { paidCash: true }),
  };
}

/** Aus dem Ausgelesenen wird der bearbeitbare Entwurf. */
export function draftFrom(r: Extraction, fileName: string): DraftFields {
  const income = r.direction === 'income';
  return {
    date: r.invoiceDate,
    vendor: r.vendor,
    invoiceNumber: r.invoiceNumber,
    description: r.description || [r.vendor, r.documentType].filter(Boolean).join(' · ') || fileName,
    type: r.direction,
    gross: r.currency === 'EUR' ? r.gross : 0,
    share: income ? 100 : r.share,
    category: income ? 'Dienstleistungen' : r.category,
    note: '',
  };
}

/** Prüft einen von Hand geänderten Entwurf. */
export function validateDraft(d: any, today = berlinToday()): DraftFields {
  if (!d || typeof d !== 'object') fail('Ungültiger Entwurf.');
  const out: DraftFields = {
    date: String(d.date || ''),
    vendor: clip(d.vendor, 80),
    invoiceNumber: clip(d.invoiceNumber, 60),
    description: clip(d.description, 150),
    type: d.type === 'income' ? 'income' : 'expense',
    gross: Math.round(Number(d.gross)),
    share: Math.round(Number(d.share)),
    category: clip(d.category, 80),
    note: clip(d.note, 300),
  };
  const within = (value: number, max: number) => Number.isSafeInteger(value) && value >= 0 && value <= max;
  if (!within(out.gross, 999999900)) fail('Bitte einen gültigen Betrag eintragen.');
  if (!within(out.share, 100)) fail('Der geschäftliche Anteil muss zwischen 0 und 100 % liegen.');
  if (out.date && (!isDay(out.date) || out.date > today)) fail('Das Belegdatum darf nicht in der Zukunft liegen.');
  return out;
}

/** Gebucht wird der geschäftliche Anteil. */
export const shareOf = (d: Pick<DraftFields, 'gross' | 'share'>) => businessPart(d.gross, d.share);
export function bookingFor(d: DraftFields) {
  const parts = [
    'KI-Beleg', d.vendor, d.invoiceNumber && 'Nr. ' + d.invoiceNumber, 'Belegdatum ' + d.date,
    d.share < 100 && `Brutto ${euroText(d.gross)}, davon ${d.share} % geschäftlich`, d.note,
  ];
  return { amount: shareOf(d), note: parts.filter(Boolean).join(' · ').slice(0, 1000) };
}

/** Was vor dem Buchen noch fehlt. Leere Liste heißt: kann gebucht werden. */
export const missingFor = (d: DraftFields) => [
  !d.date && 'Datum',
  !(d.gross > 0) && 'Betrag in Euro',
  !d.description && 'Beschreibung',
  !d.category && 'Kategorie',
  d.share === 0 && 'Privat (0 %), wird nicht gebucht',
].filter(text => text !== false);

/** Dateiart nach Endung und Inhalt, null wenn beides nicht zusammenpasst. */
export function detectType(name: string, bytes: Uint8Array) {
  const kind = name.split('.').pop()!.toLowerCase(), starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  if (kind === 'pdf' && starts(37, 80, 68, 70, 45)) return 'application/pdf';
  if (['jpg', 'jpeg'].includes(kind) && starts(255, 216)) return 'image/jpeg';
  if (kind === 'png' && starts(137, 80, 78, 71)) return 'image/png';
  if (kind !== 'xml') return null;
  const text = new TextDecoder().decode(bytes);
  return /^\s*(?:<\?xml[\s\S]*?\?>\s*)?</.test(text) && !/<!(?:DOCTYPE|ENTITY)/i.test(text)
    && /<(?:[\w.-]+:)?(?:Invoice|CreditNote|CrossIndustryInvoice)(?:\s|>)/.test(text) ? 'application/xml' : null;
}
