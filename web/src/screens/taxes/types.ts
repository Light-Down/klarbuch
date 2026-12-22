// Antworten von /api/local/income-tax und /api/tax. Beträge in Cent.
export type MonthState = 'missing' | 'actual' | 'planned' | 'none';
export type MonthField = 'gross' | 'taxableGross' | 'wageTax' | 'churchTax' | 'soli' | 'pension' | 'health' | 'care' | 'unemployment' | 'miniGross' | 'miniWageTax' | 'miniChurchTax' | 'miniSoli' | 'miniPension';
export type TaxMonth = { month: number; state: MonthState } & Record<MonthField, number | null>;
export type AnnualField = 'plannedIncome' | 'plannedExpense' | 'plannedDepreciation' | 'employmentExpenses' | 'otherSpecial' | 'otherDeductions' | 'otherInsurance' | 'extraChurchPaid' | 'churchRefunds' | 'advanceIncomeTax' | 'advanceChurchTax' | 'advanceSoli' | 'savedReserve';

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
  /** Gewerkschaftsbeitrag. Fehlt, solange der Server das Feld nicht kennt. */
  unionDues?: number;
} & Record<AnnualField, number>;

export interface TaxParts { incomeTax: number; churchTax: number; soli: number }
export interface Burden extends TaxParts { taxable: number; hardship: number; total: number }
export interface Scenario {
  id: 'flat' | 'individual';
  wages: number;
  employment: number;
  deductions: number;
  withBusiness: Burden;
  withoutBusiness: Burden;
  additionalBusinessTax: number;
  expectedPaid: TaxParts;
  owed: number;
  reserve: number;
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
  actualGross: number;
  business: { income: number; operatingExpense: number; depreciation: number };
  profitBeforeAllowances: number;
  allowances: { homeOffice: number; shared: number; total: number };
  profit: number;
  warnings: string[];
  complete: boolean;
  scenarios: Scenario[];
}

export type ElsterDetail =
  | { kind: 'booking'; date: string; description: string; category: string; amount: number; note: string }
  | { kind: 'calc'; label: string; calc: string; gross: number; share: number; amount: number };
export type ElsterBooking = Extract<ElsterDetail, { kind: 'booking' }>;
/** `entry` ist der Text für das Feld, auch „leer lassen“ oder „laut Bescheinigung“. Leer: gerechneter Wert oder selbst auszufüllen. */
export interface ElsterItem { key: string; line: number | string | null; field: string; amount: number | null; entry: string | null; hint: string; sum?: boolean; details?: ElsterDetail[] }
export interface Elster {
  year: number;
  /** Jahr des Vordrucks, zu dem die Zeilennummern gehören. null: für dieses Jahr sind noch keine Zeilen hinterlegt. */
  formYear: number | null;
  /** Das Jahr läuft noch. */
  interim: boolean;
  groups: { id: string; form: string; lead: string; items: ElsterItem[] }[];
  checks: { level: 'todo' | 'info'; title: string; text: string }[];
  /** Jede Ausgabe mit dem ELSTER-Feld, in dem sie gelandet ist. */
  expenses: (ElsterBooking & { field: string })[];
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
export interface ForeignService { vendor: string; gross: number; count: number; status: 'none' | 'unknown' | 'shown' }
export interface TaxData {
  input: TaxInput;
  result: TaxResult;
  payrollEvidence: PayrollEvidence | null;
  suggestions: Suggestions;
  foreignServices: ForeignService[];
  carriedFrom: number | null;
  elster?: Elster;
}
export interface Reserve { month: string; rate: number; monthIncome: number; monthReserve: number; uncertain: boolean; payments: { id: string; date: string; description: string; amount: number; reserve: number }[] }

export interface TurnoverLimit {
  current: number;
  previousRecorded: number;
  limit: number;
  founding: boolean;
  status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok';
  config: { startYear?: number; priorTurnover?: number; estimatedTax?: number; paidAdvances?: number };
}
