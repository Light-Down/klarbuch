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

/** Anlage mit der Abschreibung des Jahres. */
export interface Asset {
  name: string; date: string; cost: number; business_percent: number; years: number; method: string; depreciation: number;
}
/** Geschäftszahlen aus der Jahresvorbereitung. pending und unassigned: Anschaffungen, über die noch zu entscheiden ist. */
export interface Business {
  preliminaryResult: number; income: number; operatingExpense: number; depreciation: number;
  pending?: unknown[]; unassigned?: unknown[]; assets?: Asset[];
}
export interface TaxParts { incomeTax: number; churchTax: number; soli: number }
export interface Burden extends TaxParts { taxable: number; hardship: number; total: number }
export interface Scenario {
  id: 'flat' | 'individual';
  wages: number;
  employment: number;
  retirement: number;
  basicHealth: number;
  healthDeduction: number;
  otherSpecial: number;
  deductions: number;
  withBusiness: Burden;
  withoutBusiness: Burden;
  additionalBusinessTax: number;
  /** Bisher gezahlt; expectedPaid rechnet geplante Monate mit. */
  paid: TaxParts;
  expectedPaid: TaxParts;
  balances: TaxParts;
  owed: number;
  reserve: number;
  remainingMonths: number;
  monthlyReserve: number;
}
export interface TaxResult {
  year: number;
  tariffYear: number;
  provisional: boolean;
  basicAllowance: number;
  gross: number;
  taxableGross: number;
  minijob: number;
  totalGrossIncome: number;
  actualGross: number;
  plannedGross: number;
  business: Business;
  profitBeforeAllowances: number;
  allowances: { homeOffice: number; shared: number; total: number };
  profit: number;
  missingMonths: number[];
  warnings: string[];
  complete: boolean;
  scenarios: Scenario[];
  sources: string[][];
}

export interface ElsterBooking { kind: 'booking'; date: string; description: string; category: string; amount: number; note: string }
export interface ElsterCalc { kind: 'calc'; label: string; calc: string; gross: number; share: number; amount: number }
export type ElsterDetail = ElsterBooking | ElsterCalc;
/** `entry` ist der Text für das Feld, auch „leer lassen“ oder „laut Bescheinigung“. Leer: gerechneter Wert oder selbst auszufüllen. */
export interface ElsterItem {
  key: string; line: number | null; field: string; amount: number | null; entry: string | null; hint: string; sum: boolean; details: ElsterDetail[];
}
export interface ElsterGroup { id: string; form: string; lead: string; items: ElsterItem[] }
export interface ElsterCheck { level: 'todo' | 'info'; title: string; text: string }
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

export interface PayrollEvidence {
  main: { period: string; gross: number; taxableGross: number; net: number; payout: number }[];
  minijob: { period: string; date: string; amount: number }[];
}
export interface Suggestions {
  openInvoices: { number: string; customer: string; open: number }[];
  income: number;
  recurring: { description: string; perMonth: number; months: number[]; amount: number }[];
  expense: number;
}
/** none: Beleg ohne Umsatzsteuer, unknown: kein ausgelesener Beleg, shown: Umsatzsteuer steht drauf. */
export interface ForeignService { vendor: string; gross: number; count: number; status: 'none' | 'unknown' | 'shown' }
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
export interface Reserve {
  month: string; year: number; provisional: boolean; carried: boolean; rate: number; scenario: Scenario['id']; uncertain: boolean;
  monthIncome: number; monthReserve: number; stillOpen: number; monthlyReserve: number; owed: number; complete: boolean;
  payments: { id: string; date: string; description: string; amount: number; reserve: number }[];
}
/** Antwort von /api/tax: Umsatz und Grenze nach § 19 UStG. */
export interface TurnoverLimit {
  year: number; current: number; previousRecorded: number; prior: number; limit: number; founding: boolean; reserve: number;
  status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok';
  config: { startYear?: number; priorTurnover?: number; estimatedTax?: number; paidAdvances?: number };
}
