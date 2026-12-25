// Steuerplanung und ELSTER-Hilfe: Datenform und feste Werte für Server und Oberfläche. Beträge in Cent.
// Ohne Importe, damit web/ die Datei laden kann.

/** Klarbuch rechnet ab 2026. Für das Jahr davor gibt es nur eingelesene Abrechnungen. */
export const FIRST_TAX_YEAR = 2026;
// Homeoffice-Tagespauschale (§ 4 Abs. 5 Satz 1 Nr. 6c EStG): 6 € je Tag, höchstens 1.260 € im Jahr.
export const HOME_OFFICE_DAY = 600, HOME_OFFICE_MAX = 126000, HOME_OFFICE_MAX_DAYS = 210;
/** Freibetrag der Gewerbesteuer für Einzelunternehmer. */
export const TRADE_TAX_ALLOWANCE = 2450000;
/** Umsatzgrenzen nach § 19 UStG: im Vorjahr (im Gründungsjahr schon laufend) und im laufenden Jahr. */
export const SMALL_LIMIT = 2500000, CURRENT_LIMIT = 10000000;

export const MONTH_FIELDS = [
  'gross', 'wageTax', 'churchTax', 'soli', 'pension', 'health', 'care', 'unemployment',
  'miniGross', 'miniWageTax', 'miniChurchTax', 'miniSoli', 'miniPension',
] as const;
export const ANNUAL_FIELDS = [
  'plannedIncome', 'plannedExpense', 'plannedDepreciation', 'employmentExpenses', 'unionDues', 'otherSpecial', 'otherDeductions',
  'otherInsurance', 'extraChurchPaid', 'churchRefunds', 'advanceIncomeTax', 'advanceChurchTax', 'advanceSoli', 'savedReserve',
] as const;

export type PayrollField = (typeof MONTH_FIELDS)[number];
export type MonthField = PayrollField | 'taxableGross';
export type AnnualField = (typeof ANNUAL_FIELDS)[number];
export type MonthState = 'missing' | 'actual' | 'planned' | 'none';
export type TaxMonth = { month: number; state: MonthState } & Record<MonthField, number | null>;
export type TaxInput = {
  version: number;
  year: number;
  minijobTaxation: 'unknown' | 'flat' | 'individual';
  insurance: 'statutorySickpay' | 'statutoryNoSickpay' | 'privateBasic';
  church: boolean;
  businessComplete: boolean;
  months: TaxMonth[];
  employerPension: number | null;
  homeOfficeDays: number;
  homeOfficeDates: string[];
  sharedMonthly: number;
  sharedPercent: number;
  sharedMonths: number;
} & Record<AnnualField, number>;

type Numbers<Field extends string> = Record<Field, number>;
/** Anlage mit der Abschreibung des Jahres. */
export type Asset = { name: string; date: string; method: string } & Numbers<'cost' | 'business_percent' | 'years' | 'depreciation'>;
/** Geschäftszahlen aus der Jahresvorbereitung. pending und unassigned: Anschaffungen, über die noch zu entscheiden ist. */
export type Business = Numbers<'preliminaryResult' | 'income' | 'operatingExpense' | 'depreciation'> & {
  pending?: unknown[]; unassigned?: unknown[]; assets?: Asset[];
};
export type TaxParts = Numbers<'incomeTax' | 'churchTax' | 'soli'>;
export type Burden = TaxParts & Numbers<'taxable' | 'hardship' | 'total'>;
export type Scenario = {
  id: 'flat' | 'individual';
  withBusiness: Burden;
  withoutBusiness: Burden;
  /** Bisher gezahlt; expectedPaid rechnet geplante Monate mit. */
  paid: TaxParts;
  expectedPaid: TaxParts;
  balances: TaxParts;
} & Numbers<'wages' | 'employment' | 'retirement' | 'basicHealth' | 'healthDeduction' | 'otherSpecial' | 'deductions'>
  & Numbers<'additionalBusinessTax' | 'owed' | 'reserve' | 'remainingMonths' | 'monthlyReserve'>;
export type TaxResult = {
  provisional: boolean;
  business: Business;
  allowances: Numbers<'homeOffice' | 'shared' | 'total'>;
  missingMonths: number[];
  warnings: string[];
  complete: boolean;
  scenarios: Scenario[];
  sources: string[][];
} & Numbers<'year' | 'tariffYear' | 'basicAllowance' | 'gross' | 'taxableGross' | 'minijob' | 'totalGrossIncome'>
  & Numbers<'actualGross' | 'plannedGross' | 'profitBeforeAllowances' | 'profit'>;

export type ElsterBooking = { kind: 'booking'; note: string; amount: number } & Record<'date' | 'description' | 'category', string>;
export type ElsterCalc = { kind: 'calc'; label: string; calc: string } & Numbers<'gross' | 'share' | 'amount'>;
export type ElsterDetail = ElsterBooking | ElsterCalc;
/** `entry` ist der Text für das Feld, auch „leer lassen“ oder „laut Bescheinigung“. Leer: gerechneter Wert oder selbst auszufüllen. */
export type ElsterItem = { key: string; line: number | null; field: string; amount: number | null; entry: string | null } & {
  hint: string; sum: boolean; details: ElsterDetail[];
};
export type ElsterGroup = { id: string; form: string; lead: string; items: ElsterItem[] };
export type ElsterCheck = { level: 'todo' | 'info'; title: string; text: string };
export interface Elster {
  year: number;
  /** Jahr des Vordrucks, zu dem die Zeilennummern gehören. null: für dieses Jahr sind noch keine Zeilen hinterlegt. */
  formYear: number | null;
  /** Das Jahr läuft noch. */
  interim: boolean;
  deadline: string;
  profit: number;
  earned: number;
  costs: number;
  /** null, solange der Lohn fehlt. open: Minijob noch ungeklärt. */
  estimate: { owed: number; tax: number; paid: number; open: boolean } | null;
  groups: ElsterGroup[];
  checks: ElsterCheck[];
  /** Jede Ausgabe mit dem ELSTER-Feld, in dem sie gelandet ist. */
  expenses: (ElsterBooking & { field: string })[];
  homeOfficeDates: string[];
  flat: { label: string; gross: number; share: number | null; amount: number; calc: string }[];
  footer: string;
}

export type PayrollEvidence = {
  main: ({ period: string } & Numbers<'gross' | 'taxableGross' | 'net' | 'payout'>)[];
  minijob: { period: string; date: string; amount: number }[];
};
export type Suggestions = Numbers<'income' | 'expense'> & {
  openInvoices: { number: string; customer: string; open: number }[];
  recurring: { description: string; perMonth: number; months: number[]; amount: number }[];
};
/** none: Beleg ohne Umsatzsteuer, unknown: kein ausgelesener Beleg, shown: Umsatzsteuer steht drauf. */
export type ForeignService = { vendor: string; gross: number; count: number; status: 'none' | 'unknown' | 'shown' };
/** Antwort von GET /api/local/income-tax. */
export interface TaxData {
  taxNotes: [name: string, hint: string][];
  foreignServices: ForeignService[];
  input: TaxInput;
  result: TaxResult;
  elster: Elster;
  payrollEvidence: PayrollEvidence | null;
  suggestions: Suggestions;
  carriedFrom: number | null;
}
/** Antwort von GET /api/local/income-tax/reserve. */
export type Reserve = Record<'provisional' | 'carried' | 'uncertain' | 'complete', boolean> & {
  month: string;
  scenario: Scenario['id'];
  payments: { id: string; date: string; description: string; amount: number; reserve: number }[];
} & Numbers<'year' | 'rate' | 'monthIncome' | 'monthReserve' | 'stillOpen' | 'monthlyReserve' | 'owed'>;
/** Antwort von /api/tax: Umsatz und Grenze nach § 19 UStG. */
export type TurnoverLimit = Numbers<'year' | 'current' | 'previousRecorded' | 'prior' | 'limit' | 'reserve'> & {
  founding: boolean;
  status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok';
  config: Partial<Numbers<'startYear' | 'priorTurnover' | 'estimatedTax' | 'paidAdvances'>>;
};

/**
 * Trägt einen Homeoffice-Tag ein oder nimmt ihn heraus. Hatten schon alle Tage ein Datum, zählt die Anzahl mit.
 * Sonst bekommt nur einer der alten Tage sein Datum, und die Anzahl bleibt.
 */
export function toggleHomeDay(input: TaxInput, day: string): TaxInput {
  const dates = new Set(input.homeOfficeDates), total = input.homeOfficeDays, complete = total === Math.min(HOME_OFFICE_MAX_DAYS, dates.size);
  if (!dates.delete(day)) dates.add(day);
  return { ...input, homeOfficeDates: [...dates].sort(), homeOfficeDays: complete || dates.size > total ? Math.min(HOME_OFFICE_MAX_DAYS, dates.size) : total };
}

export type HomeDayState = 'open' | 'yes' | 'no';
/** device null: Gerät unbekannt oder ohne Bedeutung. */
export type HomeDayReason = { text: string; device: 'pc' | 'phone' | null; place?: 'home' | 'away' | null };
/** Vorgeschlagener oder entschiedener Homeoffice-Tag. hint: suggest schlägt ihn vor, ask fragt nach dem Ort, none zählt von sich aus nicht. */
export type HomeDay = { day: string; state: HomeDayState; reasons: HomeDayReason[]; hint: 'suggest' | 'ask' | 'none' };
