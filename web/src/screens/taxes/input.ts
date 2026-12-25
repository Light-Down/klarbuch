// Änderungen an der Steuerplanung ohne React: Lohnmonate und Kalenderblatt.
import { MONTH_FIELDS, type MonthField, type TaxMonth } from '../../../../server/tax/model.ts';

/** Gesamtbrutto, Steuer-Brutto und Minijob-Brutto bleiben leer, wenn sie fehlen: Eine 0 wäre dort eine falsche Angabe. */
const grossFields: MonthField[] = ['gross', 'taxableGross', 'miniGross'];
const deductionFields = MONTH_FIELDS.filter(field => !grossFields.includes(field));
const fill = (fields: MonthField[], value: (field: MonthField) => number) => Object.fromEntries(fields.map(field => [field, value(field)]));

/** Leere Abzüge erfasster Monate als 0 übernehmen, Bruttobeträge bleiben offen. */
export const fillZeros = (months: TaxMonth[]) => months.map(month => month.state === 'actual' || month.state === 'planned'
  ? { ...month, ...fill(deductionFields, field => month[field] ?? 0) } : month);

/** Ein Monat ohne Einkommen hat überall 0, sonst nimmt der Server ihn nicht an. */
export const withState = (month: TaxMonth, state: TaxMonth['state']): TaxMonth => ({
  ...month, state, ...(state === 'none' && fill([...grossFields, ...deductionFields], () => 0)),
});

/** Kalenderblatt: leere Felder vor dem Ersten (Woche beginnt am Montag) und die Tage des Monats. */
export function monthDays(year: number, month: number) {
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return { offset: (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7, days: Array.from({ length }, (_, index) => new Date(Date.UTC(year, month, index + 1)).toISOString().slice(0, 10)) };
}
