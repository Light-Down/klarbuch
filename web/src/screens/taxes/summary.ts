// Kennzahlen der Steuerseite. Die Steuer selbst rechnet der Server.
import type { Scenario, TaxParts, TaxResult } from '../../../../server/tax/model.ts';

const sumParts = (parts: TaxParts) => parts.incomeTax + parts.churchTax + parts.soli;
export const pickScenario = (result: TaxResult, id: string): Scenario => result.scenarios.find(item => item.id === id) ?? result.scenarios[0]!;

/** Kleinste und größte Nachzahlung aller Varianten, solange der Minijob ungeklärt ist. */
export function owedRange({ scenarios }: TaxResult) {
  const owed = scenarios.map(item => item.owed);
  return { low: Math.min(...owed), high: Math.max(...owed) };
}

export function summarize(result: TaxResult, scenario: Scenario) {
  const paid = sumParts(scenario.expectedPaid), tax = scenario.withBusiness.total;
  return { ...owedRange(result), paid, tax, cover: tax ? Math.min(100, Math.round(paid / tax * 100)) : 100, missing: Math.max(0, tax - paid) };
}

/** Zusätzliche Steuer auf den Mehrgewinn, mit dem `more` gerechnet wurde. */
export const marginalTax = (now: TaxResult, more: TaxResult, id: string) => Math.max(0, pickScenario(more, id).withBusiness.total - pickScenario(now, id).withBusiness.total);

type LedgerLine = { label: string; amount: number; kind?: 'minus' | 'sum' | 'total' };
/** Der Weg von Lohn und Gewinn bis zur Nachzahlung. Abzüge sind negativ. */
export function ledger(result: TaxResult, scenario: Scenario): LedgerLine[] {
  const { withBusiness: tax, owed } = scenario, lines: (LedgerLine | false)[] = [
    { label: 'Arbeitslohn (Steuer-Brutto)', amount: result.taxableGross },
    scenario.id === 'individual' && result.minijob > 0 && { label: 'Minijob', amount: result.minijob },
    { label: 'Werbungskosten', amount: scenario.employment - scenario.wages, kind: 'minus' },
    { label: 'Gewinn aus dem Geschäft', amount: result.profitBeforeAllowances },
    result.allowances.total > 0 && { label: 'Homeoffice und Handy/Internet anteilig', amount: -result.allowances.total, kind: 'minus' },
    { label: 'Vorsorge und Sonderausgaben', amount: -scenario.deductions, kind: 'minus' },
    tax.hardship > 0 && { label: 'Härteausgleich', amount: -tax.hardship, kind: 'minus' },
    { label: 'Zu versteuerndes Einkommen', amount: tax.taxable, kind: 'sum' },
    { label: 'Einkommensteuer', amount: tax.incomeTax },
    { label: 'Kirchensteuer', amount: tax.churchTax },
    tax.soli > 0 && { label: 'Solidaritätszuschlag', amount: tax.soli },
    { label: 'Steuer im Jahr', amount: tax.total, kind: 'sum' },
    { label: 'Schon vom Lohn abgezogen', amount: -sumParts(scenario.expectedPaid), kind: 'minus' },
    { label: owed >= 0 ? 'Nachzahlung' : 'Erstattung', amount: Math.abs(owed), kind: 'total' }
  ];
  return lines.filter(line => line !== false);
}
