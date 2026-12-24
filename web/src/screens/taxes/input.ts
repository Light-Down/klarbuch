// Änderungen an der Steuerplanung ohne React: Homeoffice-Tage und Lohnmonate.
import type { MonthField, TaxInput, TaxMonth } from './types.ts';

export const HOME_OFFICE_MAX_DAYS = 210;
/** Gesamtbrutto, Steuer-Brutto und Minijob-Brutto bleiben leer, wenn sie fehlen: Eine 0 wäre dort eine falsche Angabe. */
export const grossFields: MonthField[] = ['gross', 'taxableGross', 'miniGross'];
export const deductionFields: MonthField[] = ['wageTax', 'churchTax', 'soli', 'pension', 'health', 'care', 'unemployment', 'miniWageTax', 'miniChurchTax', 'miniSoli', 'miniPension'];

/**
 * Trägt einen Homeoffice-Tag ein oder nimmt ihn heraus. Hatten schon alle Tage ein Datum, zählt die Anzahl mit.
 * Sonst bekommt nur einer der alten Tage sein Datum, und die Anzahl bleibt.
 */
export function toggleHomeDay(input: TaxInput, day: string): TaxInput {
  const dates = new Set(input.homeOfficeDates), total = input.homeOfficeDays, complete = total === Math.min(HOME_OFFICE_MAX_DAYS, dates.size);
  if (!dates.delete(day)) dates.add(day);
  return { ...input, homeOfficeDates: [...dates].sort(), homeOfficeDays: complete || dates.size > total ? Math.min(HOME_OFFICE_MAX_DAYS, dates.size) : total };
}

/** Leere Abzüge erfasster Monate als 0 übernehmen, Bruttobeträge bleiben offen. */
export const fillZeros = (months: TaxMonth[]) => months.map(month => month.state === 'actual' || month.state === 'planned'
  ? { ...month, ...Object.fromEntries(deductionFields.map(field => [field, month[field] ?? 0])) } : month);

/** Ein Monat ohne Einkommen hat überall 0, sonst nimmt der Server ihn nicht an. */
export const withState = (month: TaxMonth, state: TaxMonth['state']): TaxMonth => state === 'none'
  ? { ...month, state, ...Object.fromEntries([...grossFields, ...deductionFields].map(field => [field, 0])) } : { ...month, state };

/** Kalenderblatt: leere Felder vor dem Ersten (Woche beginnt am Montag) und die Tage des Monats. */
export function monthDays(year: number, month: number) {
  const pad = (value: number) => String(value).padStart(2, '0'), length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return { offset: (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7, days: Array.from({ length }, (_, index) => year + '-' + pad(month + 1) + '-' + pad(index + 1)) };
}
