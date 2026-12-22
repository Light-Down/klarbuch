// Rechnen mit Positionen und Anzahlungen, unverändert aus der alten Ansicht (invoice.js, invoice-delivery.js) und wie auf
// dem Server (invoice-server.mjs). Beträge sind ganze Cent. Ohne React und ohne Importe, damit der Test die Datei direkt lädt.

export interface Item { description: string; quantity: number; unit: string; price: number }
export type AdvanceMode = 'euro' | 'percent';

/** Jede Position wird einzeln auf den Cent gerundet, erst danach wird addiert. */
export const lineTotal = (item: Pick<Item, 'quantity' | 'price'>) => Math.round(item.quantity * item.price);
export const itemsTotal = (items: readonly Pick<Item, 'quantity' | 'price'>[]) => items.reduce((sum, item) => sum + lineTotal(item), 0);

/** value: Cent bei „euro“, Prozentzahl bei „percent“. */
export const advanceAmount = (total: number, mode: AdvanceMode, value: number) => mode === 'percent' ? Math.round(total * value / 100) : value;
export const isValidAdvance = (total: number, mode: AdvanceMode, value: number | null) => {
  if (value === null || !Number.isFinite(value) || value <= 0 || (mode === 'percent' && value > 100)) return false;
  const amount = advanceAmount(total, mode, value);
  return amount > 0 && amount <= total;
};

/** Was nach Abzug der gewählten Anzahlungen offen bleibt. */
export const remainingAfter = (total: number, advances: readonly number[]) => total - advances.reduce((sum, amount) => sum + amount, 0);

/** Menge oder Prozentzahl: „1“, „1,5“ oder „1.5“, höchstens zwei Nachkommastellen. null, wenn es keine Zahl ist. */
export function parseNumber(text: string): number | null {
  const plain = text.trim();
  return /^\d+([.,]\d{0,2})?$/.test(plain) ? Number(plain.replace(',', '.')) : null;
}
export const numberInput = (value: number) => String(value).replace('.', ',');
