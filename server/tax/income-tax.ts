// Einkommensteuer für Einzelveranlagung ohne Kinder. Beträge in Cent.
// Jahresunabhängig: TAX_RULES enthält je Steuerjahr die amtlichen Werte. Fehlt ein Jahr (z. B. 2027, solange
// das Einkommensteuerreformgesetz 2027 nicht beschlossen ist), rechnet Klarbuch mit dem letzten bekannten Jahr
// (geltendes Recht) und zeigt einen Hinweis. Neues Jahr: Eintrag in TAX_RULES ergänzen, Tests erweitern.
import { fail, today } from '../app/common.ts';
import {
  ANNUAL_FIELDS, FIRST_TAX_YEAR, HOME_OFFICE_DAY, HOME_OFFICE_MAX, HOME_OFFICE_MAX_DAYS, MONTH_FIELDS,
  type AnnualField, type Burden, type Business, type MonthField, type PayrollField, type Scenario, type TaxInput, type TaxMonth, type TaxParts, type TaxResult,
} from './model.ts';

const TAX_SOURCES = [
  ['Einkommensteuertarif 2026', 'https://www.gesetze-im-internet.de/estg/__32a.html'],
  ['Werbungskosten', 'https://www.gesetze-im-internet.de/estg/__9a.html'],
  ['Vorsorge und gezahlte Kirchensteuer', 'https://www.gesetze-im-internet.de/estg/__10.html'],
  ['Sonderausgaben-Pauschbetrag', 'https://www.gesetze-im-internet.de/estg/__10c.html'],
  ['Härteausgleich', 'https://www.gesetze-im-internet.de/estdv_1955/__70.html'],
  ['Solidaritätszuschlag 2026 (BMF)', 'https://lsth.bundesfinanzministerium.de/lsth/2026/B-Anhaenge/Anhang-27/I/inhalt.html'],
  ['Kirchensteuer Hessen', 'https://kirchenrecht-ekhn.de/document/60491'],
  ['Altersvorsorge-Höchstbetrag 2026', 'https://www.steuerberechnung.bayern.de/Alterseinkuenfte-Rechner/2026/aekr_formular.asp?VLG=2'],
  ['Minijob-Besteuerung', 'https://magazin.minijob-zentrale.de/minijob-richtig-versteuern/'],
];
interface TaxRules { tariff(cent: number): number; soli(tax: number): number; basicAllowance: number; retirementMax: number }
const TAX_RULES: Record<number, TaxRules> = {
  2026: { tariff: incomeTax2026, soli: solidarity2026, basicAllowance: 1234800, retirementMax: 3082600 },
};
// Stand 10.12.2026: Regierungsentwurf Einkommensteuerreformgesetz 2027 (BT-Drs. 21/8235),
// Grundfreibetrag 12.564 €, noch nicht von Bundestag/Bundesrat beschlossen.
const PENDING: Record<number, string> = {
  2027: 'Für 2027 ist der neue Steuertarif noch nicht beschlossen. Gerechnet wird mit den Werten von 2026, also nach geltendem Recht. Geplant ist ein höherer Grundfreibetrag (12.564 €); die Steuer fiele dann etwas niedriger aus.',
};

const byField = <K extends string, V>(fields: readonly K[], value: (field: K) => V) =>
  Object.fromEntries(fields.map(field => [field, value(field)])) as Record<K, V>;

export const defaults = (year = FIRST_TAX_YEAR): TaxInput => ({
  version: 0, year, minijobTaxation: 'unknown', insurance: 'statutorySickpay', church: true, businessComplete: false,
  months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, state: 'missing', taxableGross: null, ...byField(MONTH_FIELDS, () => null) })),
  ...byField(ANNUAL_FIELDS, () => 0),
  employerPension: null, homeOfficeDays: 0, homeOfficeDates: [], sharedMonthly: 0, sharedPercent: 0, sharedMonths: 0,
});

const whole = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max;
/** Steuerjahre, mit denen Klarbuch rechnet. */
export function checkTaxYear(year: unknown) {
  if (!whole(year, 2100) || year < FIRST_TAX_YEAR) fail(`Steuerrechnungen gibt es ab ${FIRST_TAX_YEAR}.`);
}

/** Prüft eine Planung aus der Oberfläche oder einen gespeicherten Stand und gibt nur bekannte Felder zurück. */
export function validateTaxInput(value: any): TaxInput {
  const need = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
  const amount = (v: unknown) => {
    if (!whole(v, 999999900)) throw Error('Bitte Geldbeträge positiv in Cent und unter 10 Millionen Euro angeben.');
    return v;
  };
  const optional = (v: unknown) => v === null ? null : amount(v);
  const count = (v: unknown, max: number, message: string) => {
    if (!whole(v ?? 0, max)) throw Error(message);
    return Number(v ?? 0);
  };
  checkTaxYear(value?.year);
  const { year, minijobTaxation, insurance, church, businessComplete } = value, version = value.version ?? 0;
  need(
    ['unknown', 'flat', 'individual'].includes(minijobTaxation) && ['statutorySickpay', 'statutoryNoSickpay', 'privateBasic'].includes(insurance)
      && typeof church === 'boolean' && typeof businessComplete === 'boolean',
    'Bitte Steuerprofil und Kostenstand prüfen.',
  );
  need(whole(version, Number.MAX_SAFE_INTEGER), 'Bitte die gespeicherten Steuerdaten neu laden.');
  need(Array.isArray(value.months) && value.months.length === 12, 'Bitte genau zwölf Monate erfassen.');
  const months: TaxMonth[] = value.months.map((m: any, i: number) => {
    need(m.month === i + 1 && ['missing', 'actual', 'planned', 'none'].includes(m.state), 'Bitte Monatszuordnung und tatsächliche/geplante Werte prüfen.');
    const row: TaxMonth = { month: i + 1, state: m.state, ...byField(MONTH_FIELDS, k => optional(m[k])), taxableGross: optional(m.taxableGross ?? null) };
    need(
      row.taxableGross === null || (row.gross !== null && row.taxableGross <= row.gross),
      'Steuer-Brutto darf das Gesamtbrutto nicht übersteigen und benötigt ein Gesamtbrutto.',
    );
    need(m.state !== 'none' || [...MONTH_FIELDS, 'taxableGross' as const].every(k => !row[k]), 'Ein Monat ohne Einkommen darf keine Beträge enthalten.');
    return row;
  });
  // unionDues kam im Dezember 2026 dazu und fehlt in älteren Ständen.
  const annual = byField(ANNUAL_FIELDS, k => amount(k === 'unionDues' ? value[k] ?? 0 : value[k]));
  const employerPension = optional(value.employerPension);
  // Einzelne Homeoffice-Tage als Nachweis. Die Zahl bleibt maßgeblich, solange noch nicht jeder Tag ein Datum hat;
  // sie ist aber nie kleiner als die Liste (höchstens 210, mehr Tage bringen keine höhere Pauschale).
  const dates = value.homeOfficeDates ?? [];
  const valid = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number(x.slice(0, 4)) === year
    && new Date(x + 'T12:00:00Z').toJSON()?.slice(0, 10) === x;
  need(Array.isArray(dates) && dates.length <= 366 && dates.every(valid), `Homeoffice-Tage: bitte nur gültige Tage aus ${year} auswählen.`);
  const homeOfficeDates = [...new Set<string>(dates)].sort();
  const days = count(value.homeOfficeDays, HOME_OFFICE_MAX_DAYS, 'Homeoffice-Tage: bitte eine ganze Zahl von 0 bis 210.');
  return {
    year, version, minijobTaxation, insurance, church, businessComplete, months, ...annual, employerPension, homeOfficeDates,
    homeOfficeDays: Math.max(days, Math.min(HOME_OFFICE_MAX_DAYS, homeOfficeDates.length)),
    sharedMonthly: amount(value.sharedMonthly ?? 0),
    sharedPercent: count(value.sharedPercent, 100, 'Geschäftlicher Anteil: bitte 0 bis 100 %.'),
    sharedMonths: count(value.sharedMonths, 12, 'Monate: bitte 0 bis 12.'),
  };
}

export function incomeTax2026(cent: number) {
  const x = Math.floor(Math.max(0, cent) / 100);
  let tax = 0;
  if (x > 277825) tax = 0.45 * x - 19470.38;
  else if (x > 69878) tax = 0.42 * x - 11135.63;
  else if (x > 17799) {
    const z = (x - 17799) / 10000;
    tax = (173.10 * z + 2397) * z + 1034.87;
  } else if (x > 12348) {
    const y = (x - 12348) / 10000;
    tax = (914.51 * y + 1400) * y;
  }
  return Math.floor(tax) * 100;
}
export function solidarity2026(tax: number) {
  return tax <= 2035000 ? 0 : Math.floor(Math.min(tax * 0.055, (tax - 2035000) * 0.119) + 1e-7);
}
export function hardship(profit: number, employment: boolean) {
  if (!employment || profit <= 0 || profit >= 82000) return 0;
  return profit <= 41000 ? profit : 82000 - profit;
}

const sumOf = (months: TaxMonth[], key: MonthField) => months.reduce((sum, m) => sum + (m[key] ?? 0), 0);
const totalOf = (parts: TaxParts) => parts.incomeTax + parts.churchTax + parts.soli;
const byPart = (value: (part: keyof TaxParts) => number): TaxParts => ({ incomeTax: value('incomeTax'), churchTax: value('churchTax'), soli: value('soli') });
/** Woher die Zahlungen je Steuerart kommen: Hauptjob, Minijob über Steuerklasse, eigene Vorauszahlung. */
const CREDITS: Record<keyof TaxParts, [PayrollField, PayrollField, AnnualField]> = {
  incomeTax: ['wageTax', 'miniWageTax', 'advanceIncomeTax'],
  churchTax: ['churchTax', 'miniChurchTax', 'advanceChurchTax'],
  soli: ['soli', 'miniSoli', 'advanceSoli'],
};

/** month: laufender Monat für die Verteilung der Rücklage, sonst aus now. */
export function calculateTax(raw: unknown, business: Business, { month, now = new Date() }: { month?: number; now?: Date } = {}): TaxResult {
  const d = validateTaxInput(raw), warnings: string[] = [], warn = (when: unknown, text: string) => { if (when) warnings.push(text); };
  const tariffYear = Object.keys(TAX_RULES).map(Number).findLast(y => y <= d.year)!, rules = TAX_RULES[tariffYear], provisional = tariffYear !== d.year;
  const [thisYear, thisMonth] = today(now).split('-').map(Number);
  const current = month ?? (d.year < thisYear ? 12 : d.year > thisYear ? 1 : thisMonth);

  const actual = d.months.filter(m => m.state === 'actual'), planned = d.months.filter(m => m.state === 'planned'), missing = d.months.filter(m => m.state === 'missing');
  const included = [...actual, ...planned], sum = (key: MonthField) => sumOf(included, key);
  const gaps = included.some(m => MONTH_FIELDS.some(k => m[k] === null)), unsettled = Boolean(business.pending?.length || business.unassigned?.length);
  const missingMonths = missing.map(m => m.month);
  const gross = sum('gross'), minijob = sum('miniGross'), pension = sum('pension'), health = sum('health');
  const taxableGross = included.reduce((total, m) => total + (m.taxableGross ?? m.gross ?? 0), 0);
  // Der Arbeitgeberanteil zur Rente gilt als so hoch wie der eigene, solange nichts anderes angegeben ist.
  const employer = d.employerPension ?? pension;

  warn(provisional, PENDING[d.year] || `Für ${d.year} sind die Steuerwerte noch nicht hinterlegt. Gerechnet wird mit den Werten von ${tariffYear}.`);
  warn(missing.length, `Noch nicht erfasste Monate: ${missingMonths.join(', ')}. Die Beträge sind eine Teilrechnung, keine vollständige Jahresprognose.`);
  warn(gaps, 'In erfassten Monaten fehlen Beträge. Trage ausdrücklich 0 ein, wenn kein Abzug oder Minijob vorhanden ist.');
  warn(missing.some(m => MONTH_FIELDS.some(k => m[k])), 'Beträge in noch nicht erfassten Monaten werden nicht mitgerechnet.');
  warn(!d.businessComplete, 'Betriebskosten noch nicht als vollständig bestätigt. Ergänze fehlende oder erwartete Kosten; die Rücklage kann sonst zu hoch sein.');
  warn(unsettled, 'Anschaffungen oder Abschreibungen in der Buchhaltung sind noch ungeklärt.');
  warn(d.insurance === 'privateBasic', 'Bei privater Krankenversicherung nur den bescheinigten Basisanteil nach Erstattungen und Arbeitgeberzuschüssen eintragen.');
  warn(pension * 2 > rules.retirementMax && d.employerPension === null, 'Arbeitgeberanteil zur Rentenversicherung für die Höchstbetragsprüfung ergänzen.');
  warn(d.minijobTaxation === 'unknown' && minijob, 'Minijob-Besteuerung ungeklärt: beide Varianten sind Szenarien, kein feststehender Steuerbetrag.');
  warn(
    d.minijobTaxation === 'flat' && (sum('miniWageTax') || sum('miniChurchTax') || sum('miniSoli')),
    'Persönliche Minijob-Steuerabzüge sind bei pauschaler Besteuerung nicht anrechenbar und werden hier nicht berücksichtigt.',
  );

  const homeOffice = Math.min(HOME_OFFICE_MAX, d.homeOfficeDays * HOME_OFFICE_DAY);
  const shared = Math.round(d.sharedMonthly * d.sharedPercent / 100 * d.sharedMonths), allowances = { homeOffice, shared, total: homeOffice + shared };
  const profitBeforeAllowances = business.preliminaryResult + d.plannedIncome - d.plannedExpense - d.plannedDepreciation;
  const profit = profitBeforeAllowances - allowances.total;

  const scenario = (id: Scenario['id']): Scenario => {
    const individual = id === 'individual', wages = taxableGross + (individual ? minijob : 0);
    // Gewerkschaftsbeiträge zählen seit 2026 zusätzlich zum Pauschbetrag (§ 9a Satz 3 EStG).
    const employment = Math.max(0, wages - Math.max(123000, d.employmentExpenses) - d.unionDues);
    const retirement = Math.max(0, Math.min(rules.retirementMax, pension + employer + sum('miniPension')) - employer);
    const basicHealth = d.insurance === 'statutorySickpay' ? Math.round(health * 0.96) : health, basic = basicHealth + sum('care');
    const healthDeduction = Math.max(basic, Math.min(190000, basic + (health - basicHealth) + sum('unemployment') + d.otherInsurance));
    const credits = (months: TaxMonth[]) => byPart(part => {
      const [main, mini, advance] = CREDITS[part];
      return sumOf(months, main) + (individual ? sumOf(months, mini) : 0) + d[advance];
    });
    const paid = credits(actual), expectedPaid = credits(included);
    const paidChurch = expectedPaid.churchTax + d.extraChurchPaid - d.churchRefunds;
    const otherSpecial = Math.max(3600, d.otherSpecial + Math.max(0, paidChurch)), deductions = retirement + healthDeduction + otherSpecial + d.otherDeductions;
    const burden = (gain: number): Burden => {
      const relief = hardship(gain, wages > 0), taxable = Math.max(0, employment + gain - deductions + Math.max(0, -paidChurch) - relief);
      const incomeTax = rules.tariff(taxable), parts = { incomeTax, churchTax: d.church ? Math.round(incomeTax * 0.09) : 0, soli: rules.soli(incomeTax) };
      return { taxable, hardship: relief, ...parts, total: totalOf(parts) };
    };
    const withBusiness = burden(profit), withoutBusiness = burden(0), balances = byPart(part => withBusiness[part] - expectedPaid[part]);
    const owed = totalOf(balances), reserve = Math.max(0, owed - d.savedReserve), remainingMonths = Math.max(1, 13 - current);
    return {
      id, wages, employment, retirement, basicHealth, healthDeduction, otherSpecial, deductions, withBusiness, withoutBusiness,
      additionalBusinessTax: withBusiness.total - withoutBusiness.total, paid, expectedPaid, balances, owed, reserve, remainingMonths,
      monthlyReserve: Math.ceil(reserve / remainingMonths),
    };
  };
  return {
    year: d.year, tariffYear, provisional, basicAllowance: rules.basicAllowance, gross, taxableGross, minijob, totalGrossIncome: gross + minijob,
    actualGross: sumOf(actual, 'gross') + sumOf(actual, 'miniGross'), plannedGross: sumOf(planned, 'gross') + sumOf(planned, 'miniGross'),
    business, profitBeforeAllowances, allowances, profit, missingMonths, warnings,
    complete: !missing.length && !gaps && d.businessComplete && !unsettled,
    scenarios: d.minijobTaxation === 'unknown' ? [scenario('flat'), scenario('individual')] : [scenario(d.minijobTaxation)],
    sources: TAX_SOURCES,
  };
}
