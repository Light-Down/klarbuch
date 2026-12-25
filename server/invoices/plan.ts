// Zahlungsplan: Ein Auftrag wird in mehreren Rechnungen bezahlt. Jede Teilrechnung ist ein gewöhnlicher Entwurf für ihren Monat.
// Ohne Node-Module, die Oberfläche rechnet mit denselben Regeln.
import { itemsTotal } from './calc.ts';

export interface PlanPart { id: string; index: number; count: number }
interface Planned { date: string; dueDate: string; items: { description: string; quantity: number; unit: string; price: number }[] }
export const maxParts = 12;
const day = 864e5, at = (value: string) => new Date(value + 'T12:00:00Z'), iso = (value: Date) => value.toISOString().slice(0, 10);

/** Derselbe Tag n Monate später. Gibt es ihn dort nicht, gilt der letzte des Monats. */
export function addMonths(date: string, months: number) {
  const [year, month, wanted] = date.split('-').map(Number) as [number, number, number], last = new Date(Date.UTC(year, month + months, 0, 12)).getUTCDate();
  return iso(new Date(Date.UTC(year, month - 1 + months, Math.min(wanted, last), 12)));
}
/** Verschiebt die Rechnung auf einen anderen Tag, die Zahlungsfrist bleibt gleich lang. */
export function moveTo<T extends Pick<Planned, 'date' | 'dueDate'>>(data: T, date: string): T {
  return { ...data, date, dueDate: iso(new Date(at(date).getTime() + Math.round((at(data.dueDate).getTime() - at(data.date).getTime()) / day) * day)) };
}
/** Teilt auf den Cent genau. Glatte Euro bleiben glatt, die größeren Beträge kommen zuerst: 500 € in 3 sind 167, 167 und 166 €. */
export function splitTotal(total: number, count: number) {
  const unit = total % 100 === 0 && total >= count * 100 ? 100 : 1, units = total / unit, base = Math.floor(units / count);
  return Array.from({ length: count }, (_, index) => (base + (index < units - base * count ? 1 : 0)) * unit);
}
/** Die Teilrechnungen zu einem Auftrag. Datum und Frist des Auftrags gelten für die erste, jede weitere folgt einen Monat später. */
export function planParts<T extends Planned>(data: T, count: number, id: string): (T & { plan: PlanPart })[] {
  const total = itemsTotal(data.items), work = data.items.map(item => item.description.trim()).join(', ');
  const sum = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(total / 100);
  return splitTotal(total, count).map((price, index) => ({
    ...moveTo(data, addMonths(data.date, index)), plan: { id, index: index + 1, count },
    items: [{ description: `Teilrechnung ${index + 1} von ${count} (insgesamt ${sum}): ${work}`.slice(0, 300), quantity: 1, unit: 'Pauschale', price }],
  }));
}
