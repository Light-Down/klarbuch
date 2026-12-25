// Rechnen im Editor. Summen und Anzahlungen kommen vom Server, damit beide dasselbe ergeben. Ohne React, damit der Test die Datei direkt lädt.
export { advanceAmount, isValidAdvance, itemsTotal, lineTotal, type AdvanceMode } from '../../../../../server/invoices/calc.ts';
export { addMonths, planParts, splitTotal } from '../../../../../server/invoices/plan.ts';

export interface Item { description: string; quantity: number; unit: string; price: number }

/** Was nach Abzug der gewählten Anzahlungen offen bleibt. */
export const remainingAfter = (total: number, advances: readonly number[]) => total - advances.reduce((sum, amount) => sum + amount, 0);

/** Menge oder Prozentzahl: „1“, „1,5“ oder „1.5“, höchstens zwei Nachkommastellen. null, wenn es keine Zahl ist. */
export function parseNumber(text: string): number | null {
  const plain = text.trim();
  return /^\d+([.,]\d{0,2})?$/.test(plain) ? Number(plain.replace(',', '.')) : null;
}
export const numberInput = (value: number) => String(value).replace('.', ',');
