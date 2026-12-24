// Rechnen mit Positionen und Anzahlungen, für Server und Oberfläche dieselbe Regel. Beträge sind ganze Cent.
export type AdvanceMode = 'euro' | 'percent';
type Priced = { quantity: number; price: number };

/** Jede Position wird einzeln auf den Cent gerundet, erst danach wird addiert. */
export const lineTotal = (item: Priced) => Math.round(item.quantity * item.price);
export const itemsTotal = (items: readonly Priced[]) => items.reduce((sum, item) => sum + lineTotal(item), 0);

/** value: Cent bei „euro“, Prozentzahl bei „percent“. */
export const advanceAmount = (total: number, mode: AdvanceMode, value: number) => mode === 'percent' ? Math.round(total * value / 100) : value;
export function isValidAdvance(total: number, mode: AdvanceMode, value: number | null) {
  if (value === null || !Number.isFinite(value) || value <= 0 || (mode === 'percent' && value > 100)) return false;
  const amount = advanceAmount(total, mode, value);
  return amount > 0 && amount <= total;
}
