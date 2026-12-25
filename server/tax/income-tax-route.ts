// Steuerplanung über die Schnittstelle: laden, rechnen, speichern, laufende Rücklage und ELSTER-Hilfe als PDF.
import { audit, errorInfo, fail, json, today } from '../app/common.ts';
import { owner } from '../app/owner.ts';
import { renderPdf } from '../store/pdf.ts';
import { settingsStore } from '../store/secrets.ts';
import type { Store } from '../store/storage.ts';
import { elsterHtml } from './elster-pdf.ts';
import { buildElster, type Entry } from './elster.ts';
import { foreignServices } from './foreign-services.ts';
import { calculateTax, checkTaxYear, defaults, validateTaxInput } from './income-tax.ts';
import {
  FIRST_TAX_YEAR, HOME_OFFICE_MAX_DAYS, MONTH_FIELDS, toggleHomeDay,
  type Business, type MonthField, type PayrollEvidence, type Reserve, type Suggestions, type TaxInput, type TaxResult,
} from './model.ts';
import { validatePayrollEvidence } from './payroll-evidence.ts';

const PATH = '/api/local/income-tax', CARRIED = ['minijobTaxation', 'insurance', 'church', 'sharedMonthly', 'sharedPercent', 'employmentExpenses', 'unionDues'];
const amounts = (list: { amount: number }[]) => list.reduce((sum, x) => sum + x.amount, 0);

// Neues Steuerjahr ohne gespeicherte Planung: Profil (Minijob, Versicherung, Kirche, Handy/Internet) und den
// Durchschnitt der abgerechneten Lohnmonate des Vorjahres als „Geplant“ übernehmen. So stimmt die Rücklage
// schon im Januar ungefähr, bevor die erste Abrechnung des neuen Jahres da ist.
function carryOver(year: number, previous: any): { input: TaxInput; carriedFrom: number | null } {
  const profile = CARRIED.filter(key => previous?.[key] !== undefined).map(key => [key, previous[key]]);
  const input: TaxInput = { ...defaults(year), ...Object.fromEntries(profile) };
  const actual = (previous?.months ?? []).filter((m: any) => m.state === 'actual');
  if (!actual.length) return { input, carriedFrom: null };
  const average = (key: MonthField) => {
    const values: number[] = actual.map((m: any) => m[key]).filter((v: unknown) => v != null);
    return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  };
  const template = Object.fromEntries([...MONTH_FIELDS, 'taxableGross' as const].map(key => [key, average(key)])) as Record<MonthField, number | null>;
  if (template.taxableGross !== null && template.gross !== null) template.taxableGross = Math.min(template.taxableGross, template.gross);
  return { input: { ...input, months: input.months.map(m => ({ ...m, ...template, state: 'planned' })) }, carriedFrom: year - 1 };
}

function annotate(input: TaxInput, result: TaxResult, evidence: PayrollEvidence | null) {
  const paid = (evidence?.minijob ?? []).filter(r => r.period.startsWith(`${input.year}-`));
  const missing = paid.filter(r => !input.months[Number(r.period.slice(5)) - 1].miniGross).length;
  if (missing) {
    result.complete = false;
    result.warnings.push(`Für ${missing} belegte Minijob-Auszahlungen fehlt noch das Brutto. Diese Kontoeingänge werden noch nicht als steuerpflichtiges Einkommen mitgerechnet.`);
  }
  return result;
}

interface Options {
  store: Store;
  worker: { fetch(request: Request, env: Pick<Store, 'DB' | 'BUCKET'>): Promise<Response> };
  tempRoot: string;
  render?: (html: string, workDir: string) => Promise<Uint8Array>;
}
export function createIncomeTax({ store, worker, tempRoot, render = renderPdf }: Options) {
  const settings = settingsStore(store), all = (sql: string, ...values: string[]): any[] => store.sqlite.prepare(sql).all(...values);
  const evidence = (year: number): PayrollEvidence | null => settings.get(`payroll-evidence/${year}`);
  const stored = (year: number) => settings.get(`income-tax/${year}`);
  const load = (year: number) => {
    const input = stored(year);
    if (input) return { input, carriedFrom: null };
    // Bestätigte Homeoffice-Tage warten hier, bis die Planung zum ersten Mal gespeichert wird. Sie jetzt schon zu speichern,
    // würde die aus dem Vorjahr übernommenen Werte festschreiben.
    const carried = carryOver(year, stored(year - 1)), records: any[] = settings.list(`home-office/day/${year}-`);
    const homeOfficeDates: string[] = records.filter(r => r.state === 'yes').map(r => r.key.slice(-10));
    return { ...carried, input: { ...carried.input, homeOfficeDates, homeOfficeDays: Math.min(HOME_OFFICE_MAX_DAYS, homeOfficeDates.length) } };
  };
  /** count kann größer sein als die Liste: Die Anzahl lässt sich auch ohne einzelne Tage eintragen. */
  const homeDays = (year: number): { dates: string[]; count: number } => {
    const { homeOfficeDates = [], homeOfficeDays = 0 } = load(year).input;
    return { dates: homeOfficeDates, count: homeOfficeDays };
  };
  /** Trägt einen Homeoffice-Tag in die gespeicherte Planung ein oder nimmt ihn heraus. */
  async function setHomeDay(day: string, on: boolean) {
    const input = stored(Number(day.slice(0, 4)));
    if (input && validateTaxInput(input).homeOfficeDates.includes(day) !== on) await save(toggleHomeDay(validateTaxInput(input), day));
  }
  async function business(year: number): Promise<Business> {
    const response = await worker.fetch(new Request(`http://127.0.0.1:8789/api/annual-preparation?year=${year}`), { DB: store.DB, BUCKET: store.BUCKET });
    if (!response.ok) fail('Der Geschäftsgewinn konnte nicht geladen werden.', 503);
    return response.json() as Promise<Business>;
  }

  // Vorschläge für „Bis Jahresende anpassen“: offene Rechnungen und Abos, die im Rest des Jahres noch kommen.
  function suggestions(year: number): Suggestions {
    const openInvoices = all("SELECT i.number,i.total,i.data,COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id=i.id),0) paid FROM invoices i WHERE i.status IN ('open','partial','overdue','issued') AND i.number IS NOT NULL")
      .map(r => {
        let customer = '';
        try { customer = JSON.parse(r.data).customer || ''; } catch { /* Alte Rechnung ohne lesbare Daten: ohne Namen zeigen. */ }
        return { number: r.number, customer, open: Math.max(0, r.total - r.paid) };
      }).filter(r => r.open > 0);
    const [thisYear, thisMonth] = today().split('-').map(Number), first = year < thisYear ? 13 : year > thisYear ? 1 : thisMonth;
    const rows = all("SELECT date,amount,description FROM entries WHERE archived=0 AND type='expense' AND date LIKE ? AND COALESCE(classification,'operating')='operating' ORDER BY date", `${year}-%`);
    const recurring: Suggestions['recurring'] = [];
    for (const [description, list] of Map.groupBy(rows, r => r.description as string)) {
      const byMonth = [...Map.groupBy(list, r => Number(r.date.slice(5, 7)))], paid = byMonth.map(([month]) => month);
      const perMonth = Math.round(amounts(byMonth.slice(-3).flatMap(([, entries]) => entries)) / 3);
      const months = Array.from({ length: 13 - first }, (_, i) => first + i).filter(m => !paid.includes(m));
      if (paid.length >= 3 && months.length) recurring.push({ description, perMonth, months, amount: perMonth * months.length });
    }
    return { openInvoices, income: openInvoices.reduce((sum, r) => sum + r.open, 0), recurring, expense: amounts(recurring) };
  }

  // ELSTER-Hilfe zum selben Stand wie das Ergebnis. Nur laufende Betriebsbuchungen, wie in der Jahresvorbereitung.
  function elster(input: TaxInput, result: TaxResult) {
    const { year } = input;
    const rows: (Entry & { classification: string })[] = all("SELECT date,type,description,category,amount,note,file_key,classification FROM entries WHERE archived=0 AND classification IN ('operating','asset') AND date LIKE ? ORDER BY date,created", `${year}-%`);
    const january: Entry[] = all("SELECT date,type,description,category,amount,note FROM entries WHERE archived=0 AND classification='operating' AND date BETWEEN ? AND ?", `${year + 1}-01-01`, `${year + 1}-01-10`);
    return buildElster({
      input, result, january, entries: rows.filter(r => r.classification === 'operating'), purchases: rows.filter(r => r.classification === 'asset' && r.type === 'expense'),
      assets: result.business.assets, foreign: foreignServices(store.sqlite, year), taxNotes: owner.taxNotes, today: today(),
    });
  }

  // Steuerrücklage laufend: Satz = zusätzliche Steuer auf die nächsten 1.000 € Gewinn (Grenzsteuersatz inkl. Soli/Kirche).
  // Bei unklarer Minijob-Versteuerung zählt das vorsichtigere Szenario. Gilt für jede neue Einnahme.
  async function reserve(year: number, month: string): Promise<Reserve> {
    const input = validateTaxInput(load(year).input), gain = await business(year);
    const base = calculateTax(input, gain), more = calculateTax({ ...input, plannedIncome: input.plannedIncome + 100000 }, gain);
    const rows = base.scenarios.map((s, i) => ({ ...s, rate: Math.max(0, (more.scenarios[i].withBusiness.total - s.withBusiness.total) / 100000) }));
    const pick = rows.reduce((a, b) => b.rate > a.rate || (b.rate === a.rate && b.reserve > a.reserve) ? b : a), rate = Math.ceil(pick.rate * 100) / 100;
    const payments = all("SELECT id,date,description,amount FROM entries WHERE archived=0 AND type='income' AND COALESCE(classification,'operating')='operating' AND date LIKE ? ORDER BY date DESC,created DESC", `${month}-%`)
      .map(r => ({ ...r, reserve: Math.round(r.amount * rate) }) as Reserve['payments'][number]);
    const monthIncome = amounts(payments);
    return {
      month, year, provisional: base.provisional, carried: !stored(year), rate, scenario: pick.id, uncertain: new Set(rows.map(r => Math.round(r.rate * 100))).size > 1,
      monthIncome, monthReserve: Math.round(monthIncome * rate), payments, stillOpen: pick.reserve, monthlyReserve: pick.monthlyReserve, owed: pick.owed, complete: base.complete,
    };
  }

  async function save(input: TaxInput, imported?: PayrollEvidence) {
    const { year } = input, old = load(year).input;
    if (input.version !== (old.version ?? 0)) fail('Die Steuerplanung wurde inzwischen geändert. Bitte neu laden.', 409);
    input.version++;
    const put = (key: string, action: string, before: unknown, after: unknown, reason: string) => [
      store.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(after)),
      audit(store.DB, 'settings', key, action, before, after, reason),
    ];
    await store.DB.batch([
      ...put(`income-tax/${year}`, 'income_tax_update', old, input, 'Persönliche Jahresplanung; keine betrieblichen Buchungen.'),
      ...imported ? put(`payroll-evidence/${year}`, 'payroll_import', evidence(year), imported, 'Gehaltsabrechnungen und Minijob-Kontoeingänge; Netto nicht als Brutto angesetzt.') : [],
    ]);
  }

  async function route(request: Request) {
    const url = new URL(request.url), path = url.pathname, get = request.method === 'GET', sub = path.slice(PATH.length);
    if (!path.startsWith(PATH) || !['', '/calculate', '/reserve', '/elster.pdf'].includes(sub)) return null;
    // Rücklage: Jahr ergibt sich aus dem Monat (Standard: aktueller Monat in Berlin), ohne festes Jahr.
    const month = sub === '/reserve' ? url.searchParams.get('month') || today().slice(0, 7) : '';
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('Ungültiger Monat.');
    const year = Number(month.slice(0, 4) || url.searchParams.get('year') || today().slice(0, 4));
    // Vorjahr vor dem ersten Steuerjahr: nur die eingelesenen Abrechnungen zur Ansicht (liegen beim Folgejahr).
    if (year === FIRST_TAX_YEAR - 1 && !sub && get) return json({ payrollEvidence: evidence(FIRST_TAX_YEAR) });
    checkTaxYear(year);
    const calculate = async (input: TaxInput, imported?: PayrollEvidence) => annotate(input, calculateTax(input, await business(year)), imported ?? evidence(year));

    if (get && sub === '/reserve') return json(await reserve(year, month));
    if (get && sub !== '/calculate') {
      const input = validateTaxInput(load(year).input), result = await calculate(input);
      // PDF zum gespeicherten Stand.
      if (sub) {
        const headers = { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="ELSTER-Ausfuellhilfe-${year}.pdf"`, 'Cache-Control': 'no-store' };
        return new Response(await render(elsterHtml(elster(input, result)), tempRoot) as BodyInit, { headers });
      }
      return json({
        taxNotes: owner.taxNotes, foreignServices: foreignServices(store.sqlite, year), input, result, elster: elster(input, result),
        payrollEvidence: evidence(year), suggestions: suggestions(year), carriedFrom: load(year).carriedFrom,
      });
    }
    if (request.method !== 'POST' || sub === '/elster.pdf') fail('Methode nicht erlaubt.', 405);
    if (request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    let input: TaxInput, imported: PayrollEvidence | undefined;
    try {
      const raw: any = await request.json();
      input = validateTaxInput(raw);
      if (input.year !== year) fail('Das Steuerjahr passt nicht zur Anfrage.');
      if (raw.payrollEvidence !== undefined) {
        if (sub === '/calculate') fail('Nachweise nur zusammen mit einer gespeicherten Planung übernehmen.');
        imported = validatePayrollEvidence(raw.payrollEvidence);
      }
    } catch (e) { return fail(errorInfo(e).message!); }
    const result = await calculate(input, imported);
    if (sub === '/calculate') return json({ input, result, elster: elster(input, result) });
    await save(input, imported);
    return json({ input, result, elster: elster(input, result), payrollEvidence: evidence(year) });
  }
  return { route, homeDays, setHomeDay };
}
