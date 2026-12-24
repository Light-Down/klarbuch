// ELSTER-Hilfe: welcher Betrag in welche Anlage und Zeile gehört. Einzige Stelle für diese Zuordnung; Steuerseite,
// Excel-Export und PDF zeigen dasselbe Modell. Das Geschäft rechnet nur mit gebuchten Werten, nie mit Planwerten.
import { grossOf } from '../bank/match.ts';
import { ELSTER_LINES, EUER_COSTS, ITEM_TEXTS } from './elster-lines.ts';
import { down, german, money, plain, plural, up } from './format.ts';
import {
  HOME_OFFICE_DAY, HOME_OFFICE_MAX, SMALL_LIMIT, TRADE_TAX_ALLOWANCE,
  type Asset, type Elster, type ElsterBooking, type ElsterCalc, type ElsterCheck, type ElsterDetail, type ElsterItem, type ForeignService,
  type PayrollField, type TaxInput, type TaxResult,
} from './model.ts';

/** Buchung aus der Tabelle entries, soweit die Hilfe sie braucht. */
export interface Entry {
  date: string; type: string; description: string; category: string | null; amount: number; note: string | null; file_key?: string | null;
}
interface Source {
  /** Steuerplanung und Ergebnis. */
  input: TaxInput;
  result: TaxResult;
  /** Laufende Buchungen des Jahres (operating, nicht archiviert). */
  entries: Entry[];
  /** Anlagen mit Abschreibung des Jahres. */
  assets?: Asset[];
  purchases?: { amount: number }[];
  /** Buchungen vom 1. bis 10. Januar des Folgejahres. */
  january?: Entry[];
  foreign?: ForeignService[];
  taxNotes?: [name: string, hint: string][];
  /** JJJJ-MM-TT in Berlin. */
  today: string;
}

const total = (list: { amount: number }[]) => list.reduce((sum, x) => sum + x.amount, 0);
const present = <T>(list: (T | false | null | undefined | 0 | '')[]) => list.filter(Boolean) as T[];
const days = (count: number) => plural(count, 'Tag', 'Tage');

// „Büro & Telefon“, „Material & Waren“, „Fahrtkosten“ und „Miete“ verteilen sich im Vordruck auf mehrere Felder.
// Welches gilt, sagt die Beschreibung der Buchung.
const PHONE = /telefon|telekom|mobilfunk|handy(?:vertrag|tarif|rechnung|kosten|guthaben)|internet|\bdsl\b|glasfaser|vodafone|fraenk|lycamobile|lycatel|congstar|\bo2\b|1&1|1und1|aldi ?talk|simyo|freenet|klarmobil|prepaid|\bsim\b/i;
const CAR = /\bkm\b|kilometer|privatwagen|privatauto|eigene[mns]? auto/i;
// Geräte und Möbel, die allein nutzbar sind (§ 6 Abs. 2 EStG). Zubehör, das nur an einem anderen Gerät funktioniert, zählt nicht dazu.
const DEVICE = /schreibtisch|\btisch\b|stuhl|regal|\blampe|monitor|bildschirm|laptop|notebook|macbook|\bimac\b|\bmac ?mini\b|tablet|\bipad\b|computer|drucker|scanner|festplatte|\bssd\b|kamera(?!-?(?:zubeh|k[äa]fig|griff|tasche|gurt|akku))|\bdrohne|stativ|gimbal|mikrofon|kopfh[öo]rer|smartphone|\biphone\b/i;
const ACCESSORY = /zubeh[öo]r|\bgriff\b|handle|k[äa]fig|\bcage\b|\bkabel\b|adapter|ladeger[äa]t|netzteil|powerbank|\bh[üu]lle\b|tasche|papier|patrone|toner/i;
const MOVABLE = /leasing|kamera|objektiv|blitz|licht|technik|ger[äa]t|equipment|drohne|software/i;
const ROOM = /raum|lager|atelier|büro|studio(?!-?(?:licht|blitz|technik))/i;
const FUEL = /benzin|diesel|tanken|tankstelle|\bsprit\b/i;
// Eigene Felder im Vordruck, egal in welcher Kategorie die Buchung liegt.
const BY_TEXT: [key: string, pattern: RegExp][] = [
  ['hospitality', /bewirtung|geschäftsessen/i], ['advice', /steuerberat|buchführungs|rechtsanwalt|anwaltskosten/i], ['repair', /reparatur/i],
];
const BY_CATEGORY: Record<string, string | undefined> = {
  'Software & Abos': 'it', Werbung: 'advertising', 'Telefon & Internet': 'phone', Fortbildung: 'training', Reisekosten: 'travel',
  Versicherungen: 'insurance', Zahlungsgebühren: 'rest', Bankgebühren: 'rest', Fremdleistungen: 'subcontract',
};
export function euerKey(entry: Pick<Entry, 'description' | 'category'>) {
  const text = String(entry.description || ''), category = entry.category || 'Sonstiges', isDevice = DEVICE.test(text) && !ACCESSORY.test(text);
  const special = BY_TEXT.find(([, pattern]) => pattern.test(text));
  if (special && category !== 'Software & Abos') return special[0];
  if (category === 'Fahrtkosten') return CAR.test(text) ? 'privateCar' : 'otherTravel';
  if (category === 'Miete') return MOVABLE.test(text) && !ROOM.test(text) ? 'leasing' : 'rooms';
  if (category === 'Büro & Telefon' && PHONE.test(text)) return 'phone';
  if (['Büro & Telefon', 'Material & Waren', 'Material', 'Technik'].includes(category)) return isDevice ? 'gwg' : 'supplies';
  return BY_CATEGORY[category] || (isDevice ? 'gwg' : 'rest');
}

// Abgabe ohne Steuerberatung: 31. Juli des Folgejahres (§ 149 AO), am Wochenende der nächste Werktag (§ 108 Abs. 3 AO).
export function deadline(year: number) {
  const day = new Date(Date.UTC(year + 1, 6, 31));
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

// Betriebsmittel über 800 € netto dürfen nicht sofort abgezogen werden (§ 6 Abs. 2 EStG). 952 € sind 800 € plus 19 %.
const GWG_GROSS = 95200;

export function buildElster({ input, result, entries, assets = [], purchases = [], january = [], foreign = [], taxNotes = [], today }: Source): Elster {
  const { year, allowances: allowance } = result, lines = ELSTER_LINES[year], at = (form: string, key: string) => lines?.[form]?.[key] ?? null;
  /** Feld der Vordrucke. Name und Hinweis stehen in elster-lines.ts, more ersetzt einzelne Angaben. */
  const item = (form: string, key: string, amount: number | null, entry: string, more: Partial<ElsterItem> = {}): ElsterItem => {
    const [field = '', hint = ''] = ITEM_TEXTS[form]?.[key] ?? [];
    return { key, line: at(form, key), field, amount, entry: amount === 0 && !more.sum ? 'leer lassen' : entry, hint, sum: false, details: [], ...more };
  };
  /** Zeile ohne feste Stelle im Vordruck. */
  const note = (key: string, field: string, amount: number | null, hint: string) => item('', key, amount, '', { field, hint, entry: '' });
  const booking = (e: Entry): ElsterBooking =>
    ({ kind: 'booking', date: e.date, description: e.description, category: e.category || 'Sonstiges', amount: Math.abs(e.amount), note: e.note || '' });
  const income = entries.filter(e => e.type === 'income'), spent = entries.filter(e => e.type !== 'income');

  // ---- Anlage EÜR ----
  const fields = new Map<string, ElsterDetail[]>(), put = (key: string, detail: ElsterDetail) => fields.set(key, [...(fields.get(key) ?? []), detail]);
  for (const e of spent) put(euerKey(e), booking(e));
  const sharedCalc = `${money(input.sharedMonthly)} im Monat × ${input.sharedPercent} % × ${plural(input.sharedMonths, 'Monat', 'Monate')}`;
  const shared = { gross: input.sharedMonthly * input.sharedMonths, share: input.sharedPercent, amount: allowance.shared, calc: sharedCalc };
  if (allowance.shared) put('phone', { kind: 'calc', label: 'Handy und Internet (Pauschale aus der Steuerplanung)', ...shared });
  const written = assets.filter(a => a.depreciation > 0), linear: ElsterCalc[] = [];
  for (const a of written) {
    const use = a.method === 'immediate' ? 'sofort abgezogen' : `${plural(a.years, 'Jahr', 'Jahre')} Nutzungsdauer`;
    const calc = `Gekauft am ${german(a.date)}, ${use}${a.business_percent < 100 ? `, ${a.business_percent} % geschäftlich` : ''}`;
    const row: ElsterCalc = { kind: 'calc', label: a.name, calc, gross: a.cost, share: a.business_percent, amount: a.depreciation };
    if (a.method === 'immediate' && a.cost <= GWG_GROSS) put('gwg', row);
    else linear.push(row);
  }
  const cost = (key: string, details: ElsterDetail[], more?: Partial<ElsterItem>) => {
    const amount = total(details);
    return item('euer', key, amount, plain(amount), { details, ...more });
  };
  const costs = Object.entries(EUER_COSTS).filter(([key]) => fields.has(key)).map(([key, [field, hint]]) => {
    const details = fields.get(key)!, categories = new Set(details.flatMap(d => d.kind === 'booking' ? d.category : []));
    return cost(key, details, { field, hint: hint || [...categories].join(', ') });
  });
  if (linear.length) costs.push(cost('depreciation', linear));
  const homeGross = input.homeOfficeDays * HOME_OFFICE_DAY, homeCalc = `${days(input.homeOfficeDays)} × 6 €`;
  const dated = input.homeOfficeDates.length, undated = input.homeOfficeDays - dated;
  const homeHint = undated > 0 ? `. ${dated ? `Für ${days(undated)}` : 'Für alle Tage'} fehlt noch das Datum.` : '';
  if (allowance.homeOffice) {
    const calc = homeCalc + (homeGross > HOME_OFFICE_MAX ? ', gedeckelt auf 1.260 €' : '');
    const detail: ElsterCalc = { kind: 'calc', label: 'Homeoffice-Pauschale', calc, gross: homeGross, share: 100, amount: allowance.homeOffice };
    costs.push(cost('homeOffice', [detail], { hint: homeCalc + homeHint }));
  }
  costs.sort((a, b) => (a.line ?? 999) - (b.line ?? 999));
  const received = income.map(booking), earned = total(received), costSum = costs.reduce((sum, c) => sum + c.amount!, 0), profit = earned - costSum;
  const paidOut = total(spent.map(booking)) + total(purchases) + allowance.shared;
  const planned = input.plannedIncome || input.plannedExpense || input.plannedDepreciation ? ' Geplante Werte sind nicht enthalten.' : '';
  const euer = [
    item('euer', 'taxNumber', null, ''),
    item('euer', 'businessId', null, ''),
    item('euer', 'business', null, ''),
    item('euer', 'legalForm', null, 'Einzelgewerbetreibende(r)'),
    item('euer', 'incomeKind', null, 'Gewerbebetrieb'),
    item('euer', 'owner', null, 'Steuerpflichtige Person'),
    item('euer', 'property', null, 'Nein'),
    cost('income', received, { hint: `Alle Kundenzahlungen, die ${year} eingegangen sind` }),
    ...costs,
    item('euer', 'expenseSum', costSum, plain(costSum), { sum: true }),
    item('euer', 'profit', profit, plain(profit), {
      sum: true, hint: ITEM_TEXTS.euer.profit[1] + planned, ...(profit < 0 && { field: 'Steuerpflichtiger Verlust' }),
    }),
    item('euer', 'withdrawals', earned, plain(earned)),
    item('euer', 'deposits', paidOut, plain(paidOut)),
  ];

  // ---- Lohn und Vorsorge ----
  const used = input.months.filter(m => m.state === 'actual' || m.state === 'planned'), plannedMonths = used.filter(m => m.state === 'planned').length;
  const sum = (key: PayrollField) => used.reduce((all, m) => all + (m[key] ?? 0), 0);
  // Pauschal versteuerter Minijob: eigene Zeilen. Über die Steuerklasse steht er auf der Lohnsteuerbescheinigung und zählt normal mit.
  const withMini = input.minijobTaxation === 'individual', mini = (key: PayrollField) => withMini ? sum(key) : 0;
  const gross = result.taxableGross + mini('miniGross'), wageTax = sum('wageTax') + mini('miniWageTax'), soli = sum('soli') + mini('miniSoli');
  const churchTax = sum('churchTax') + mini('miniChurchTax'), employment = input.employmentExpenses, union = input.unionDues;
  // Noch kein Monat erfasst: Lohn kann es trotzdem geben. Dann die Felder zeigen, aber ohne Betrag.
  const noPayroll = !used.length && result.missingMonths.length > 0, hasWage = gross > 0 || noPayroll;
  const certified = (list: ElsterItem[]) => !noPayroll ? list
    : list.map(i => ['employment', 'union', 'otherInsurance'].includes(i.key) ? i : { ...i, amount: null, entry: 'laut Bescheinigung' });
  const n = present([
    item('n', 'gross', gross, down(gross)),
    item('n', 'wageTax', wageTax, plain(wageTax)),
    soli && item('n', 'soli', soli, plain(soli)),
    churchTax && item('n', 'churchTax', churchTax, plain(churchTax)),
    union && item('n', 'union', union, up(union)),
    employment > 123000 ? item('n', 'employment', employment, up(employment)) : item('n', 'employment', null, 'nichts eintragen', {
      hint: 'ELSTER zieht 1.230 € automatisch ab. Eintragen lohnt sich erst, wenn Arbeitsweg, Arbeitsmittel und Fortbildung zusammen darüber liegen.',
    }),
  ]);
  const pension = sum('pension') + mini('miniPension'), miniPension = withMini ? 0 : sum('miniPension'), employerLine = at('care', 'miniEmployerPension');
  const insured = (key: string, amount: number, more?: Partial<ElsterItem>) => item('care', key, amount, up(amount), more);
  const isPrivate = input.insurance === 'privateBasic', health = sum('health');
  const care = present([
    insured('pension', pension),
    miniPension && insured('miniPension', miniPension, {
      hint: `Dein eigener Anteil laut Minijob-Abrechnung. Den Arbeitgeberanteil dann in${employerLine ? ` Zeile ${employerLine}` : 's passende Feld'} eintragen.`,
    }),
    insured('employerPension', input.employerPension ?? pension, input.employerPension === null ? { hint: 'Nummer 22 a. Hier angenommen wie dein Anteil.' } : {}),
    insured(isPrivate ? 'privateHealth' : 'health', health),
    input.insurance === 'statutoryNoSickpay' && insured('noSickpay', health),
    insured(isPrivate ? 'privateCare' : 'care', sum('care')),
    insured('unemployment', sum('unemployment')),
    input.otherInsurance && insured('otherInsurance', input.otherInsurance),
  ]);
  const churchPaid = churchTax + input.extraChurchPaid + input.advanceChurchTax;
  const deduction = (key: string, field: string, amount: number | null, entry: string, hint = '') => item('special', key, amount, entry, { field, hint });
  const special = present([
    noPayroll && input.church
      ? deduction('church', 'Kirchensteuer, gezahlt', null, 'laut Bescheinigung', 'Nummer 6 der Lohnsteuerbescheinigung plus eigene Zahlungen')
      : churchPaid && deduction('church', 'Kirchensteuer, gezahlt', churchPaid, up(churchPaid), 'Vom Arbeitgeber einbehaltene Kirchensteuer plus eigene Zahlungen'),
    input.churchRefunds && deduction('church', 'Kirchensteuer, erstattet', input.churchRefunds, down(input.churchRefunds)),
    input.otherSpecial
      && deduction('other', 'Weitere Sonderausgaben, z. B. Spenden', input.otherSpecial, up(input.otherSpecial), 'In das passende Feld eintragen. Belege aufheben.'),
  ]);

  // ---- Umsatzsteuer (§ 19, § 13b UStG) ----
  const by = (status: ForeignService['status']) => foreign.filter(x => x.status === status), none = by('none'), unknown = by('unknown'), shown = by('shown');
  const grossSum = (list: ForeignService[]) => list.reduce((all, x) => all + x.gross, 0);
  const names = (list: ForeignService[]) => list.map(x => `${x.vendor} ${money(x.gross)}`).join(', ');
  const vatLine = (key: string, name: string) => at('vat', key) ? ` Zeile ${at('vat', key)}` : `s Feld für ${name}`;
  const vat = present([
    none.length && note('reverseCharge', 'Ausländische Anbieter ohne Umsatzsteuer auf dem Beleg', grossSum(none),
      `${names(none)}. Darauf schuldest du in der Regel 19 %, etwa ${money(Math.round(grossSum(none) * 0.19))}. `
      + `Sitzt der Anbieter in der EU, gehört der Betrag in${vatLine('eu', 'EU-Unternehmer')}, sonst in${vatLine('other', 'andere Leistungen')} der Umsatzsteuererklärung. `
      + 'Die gezahlte Steuer ist wieder eine Betriebsausgabe (Anlage EÜR, an das Finanzamt gezahlte Umsatzsteuer).'),
    unknown.length && note('reverseChargeOpen', 'Ausländische Anbieter, Beleg noch prüfen', grossSum(unknown),
      `${names(unknown)}. Schau auf der Rechnung nach, ob deutsche Umsatzsteuer ausgewiesen ist.`),
    shown.length && note('vatShown', 'Umsatzsteuer steht auf dem Beleg', null,
      `${[...new Set(shown.map(x => x.vendor))].join(', ')}. Ist es deutsche Umsatzsteuer (19 %), ist in der Regel nichts zu melden.`),
    !foreign.length && note('vatNone', 'Ausländische Anbieter', null, `In ${year} ist keiner der bekannten ausländischen Anbieter gebucht.`),
  ]);

  const trade = profit > TRADE_TAX_ALLOWANCE;
  const minijobHint = {
    flat: 'Pauschal versteuert, die Steuer hat der Arbeitgeber bezahlt. Gehört nicht in Anlage N.',
    individual: 'Läuft über deine Steuerklasse und ist in Anlage N schon enthalten.',
    unknown: 'Noch offen, ob pauschal versteuert. Nur dann gehört er nicht in die Erklärung.',
  };
  const groups = present([
    { id: 'euer', form: 'Anlage EÜR', items: euer, lead: 'Einnahmen-Überschuss-Rechnung für dein Geschäft. Felder ohne Betrag leer lassen, keine 0 eintragen.' },
    {
      id: 'g', form: 'Anlage G', lead: 'Einkünfte aus Gewerbebetrieb, weil du ein Gewerbe angemeldet hast. Ohne Cent.',
      items: [item('g', 'business', null, '', { key: 'gName' }), item('g', 'taxNumber', null, '', { key: 'gNumber' }), item('g', 'profit', profit, down(profit))],
    },
    hasWage && {
      id: 'n', form: 'Anlage N', items: certified(n),
      lead: 'Dein Lohn. Am einfachsten über „Bescheinigungen abrufen“ in ELSTER übernehmen und mit diesen Zahlen vergleichen.',
    },
    hasWage && {
      id: 'care', form: 'Anlage Vorsorgeaufwand', items: certified(care),
      lead: 'Sozialbeiträge aus dem Hauptjob. Kommen ebenfalls mit dem Abruf. Es gilt die Lohnsteuerbescheinigung. Ohne Cent.',
    },
    special.length && { id: 'special', form: 'Anlage Sonderausgaben', lead: 'Gezahlte Kirchensteuer und Spenden. Ohne Cent.', items: special },
    {
      id: 'vat', form: 'Umsatzsteuer', items: vat,
      lead: 'Als Kleinunternehmer gibst du normalerweise keine Umsatzsteuererklärung ab. Eine Ausnahme sind ausländische Anbieter, die keine Umsatzsteuer berechnen: Dann schuldest du sie selbst (§ 13b UStG) und meldest sie mit Voranmeldung und Umsatzsteuererklärung.',
    },
    {
      id: 'skip', form: 'Nicht eintragen', lead: 'Steht nicht in der Erklärung, aber gut zu wissen.',
      items: present([
        result.minijob && note('minijob', 'Minijob', result.minijob, minijobHint[input.minijobTaxation]),
        ...taxNotes.map(([name, hint], i) => note(`note${i}`, name, null, hint)),
        note('tradeTax', 'Gewerbesteuer', null, trade ? 'Gewinn über 24.500 €: Eine Gewerbesteuererklärung ist nötig.'
          : 'Gewinn unter dem Freibetrag von 24.500 €: keine Gewerbesteuer. Eine Gewerbesteuererklärung brauchst du nur, wenn das Finanzamt dich dazu auffordert.'),
      ]),
    },
  ]);

  // ---- Was vor dem Absenden noch zu klären ist ----
  const checks: ElsterCheck[] = [];
  const add = (level: ElsterCheck['level']) => (when: unknown, title: string, text: string) => { if (when) checks.push({ level, title, text }); };
  const todo = add('todo'), info = add('info'), over = today > `${year}-12-31`, keyed = spent.map(e => ({ e, key: euerKey(e), ...grossOf(e) }));
  const { pending = [], unassigned = [] } = result.business, undecided = pending.length + unassigned.length;
  todo(!over, 'Das Jahr läuft noch', `Das ist ein Zwischenstand. Erstelle die Ausfüllhilfe nach dem 31.12.${year} neu, wenn alle Zahlungen gebucht sind.`);
  todo(over && !input.businessComplete, 'Geschäftsausgaben bestätigen', 'Prüfe, ob alle Ausgaben gebucht sind, und setze dann den Haken „Alle Geschäftsausgaben sind gebucht“.');
  const bare = spent.filter(e => !e.file_key), listed = bare.slice(0, 6).map(e => `${german(e.date).slice(0, 6)} ${String(e.description).split(' · ')[0]} ${money(e.amount)}`);
  todo(bare.length, `${plural(bare.length, 'Ausgabe', 'Ausgaben')} ohne Beleg`,
    `Zusammen ${money(total(bare))}. Beim Finanzamt zählt der Beleg, nicht der Kontoauszug: ${listed.join(', ')}${bare.length > 6 ? ` und ${bare.length - 6} weitere.` : '.'}`);
  todo(undated > 0, `${plural(undated, 'Homeoffice-Tag', 'Homeoffice-Tage')} ohne Datum`, 'Das Finanzamt kann eine Liste der Tage verlangen. Trage sie im Homeoffice-Kalender ein. Zähle nur Tage, an denen du wirklich zu Hause fürs Geschäft gearbeitet hast.');
  todo(undecided, 'Anschaffungen noch offen',
    `Bei ${plural(undecided, 'Anschaffung', 'Anschaffungen')} fehlt die Entscheidung, ob sie sofort oder über mehrere Jahre abgezogen wird. Bis dahin fehlt der Betrag in der EÜR.`);
  const big = keyed.filter(x => x.gross > GWG_GROSS && ['gwg', 'supplies'].includes(x.key)), mixed = keyed.filter(x => x.share < 100 && x.key === 'gwg');
  todo(big.length, 'Teure Geräte aufteilen',
    `${big.map(x => `${x.e.description} ${money(x.gross)}`).join(', ')}: Über 800 € netto wird der Preis in der Regel auf mehrere Jahre verteilt. Erfasse den Kauf als Anlage.`);
  info(mixed.length, 'Teilweise privat genutzte Geräte',
    `${mixed.map(x => `${x.e.description} (${x.share} %)`).join(', ')}. Einen festen Prozentsatz gibt es im Gesetz nicht. Notiere kurz, wie du auf den Anteil kommst. `
    + (mixed.some(x => x.share < 10) ? 'Unter 10 % ist ein Abzug kaum haltbar.'
      : 'Klarbuch zieht den Anteil sofort ab. Genau genommen kann das Finanzamt eine Verteilung über die Nutzungsdauer verlangen.'));
  todo(allowance.shared && keyed.some(x => x.key === 'phone'), 'Handy und Internet doppelt?', 'Es sind Telefonkosten gebucht, und in der Steuerplanung steht zusätzlich eine monatliche Pauschale. Dieselben Verträge dürfen nur einmal zählen.');
  todo(none.length, 'Steuer für ausländische Anbieter klären', names(none) + ': Auf dem Beleg steht keine Umsatzsteuer. Dann schuldest du sie in der Regel selbst, auch als Kleinunternehmer. Nötig sind eine Voranmeldung für jedes Quartal mit solchen Rechnungen (bis zum 10. des Folgemonats) und eine Umsatzsteuererklärung. Versäumte Voranmeldungen holst du nach. Bist du unsicher, frage das Finanzamt, bevor du absendest.');
  todo(unknown.length, 'Rechnungen ausländischer Anbieter ansehen', names(unknown) + ': Steht deutsche Umsatzsteuer (19 %) auf der Rechnung, ist in der Regel nichts zu tun. Fehlt sie, schuldest du sie meist selbst und musst sie dem Finanzamt melden. Eine Zahlungsbestätigung von PayPal reicht zum Prüfen nicht.');
  todo(noPayroll, 'Lohn noch nicht erfasst', 'Ohne Lohnabrechnungen fehlen Anlage N und die Sozialbeiträge, und die Steuer lässt sich nicht schätzen. Hattest du keinen Lohn, setze die Monate auf „Kein Einkommen“.');
  const gaps = present([
    plannedMonths && `${plural(plannedMonths, 'Monat ist', 'Monate sind')} geplant`, result.missingMonths.length && plural(result.missingMonths.length, 'Monat fehlt', 'Monate fehlen'),
  ]);
  todo(!noPayroll && hasWage && gaps.length, 'Lohn noch nicht vollständig', `${gaps.join(', ')}. Nimm für die Erklärung die Lohnsteuerbescheinigung.`);
  todo(input.minijobTaxation === 'unknown' && result.minijob, 'Minijob klären', 'Prüfe auf der Abrechnung, ob der Arbeitgeber die Pauschsteuer zahlt. Nur dann bleibt der Minijob aus der Erklärung heraus.');
  todo(earned > SMALL_LIMIT, 'Kleinunternehmer-Grenze überschritten', 'Der Umsatz liegt über 25.000 €. Ab dem Folgejahr, im Gründungsjahr schon ab der Zahlung über der Grenze, fällt Umsatzsteuer an. Lass das vom Finanzamt oder einer Steuerberatung prüfen.');
  info(hasWage && !union, 'Gewerkschaft', 'Zahlst du einen Gewerkschaftsbeitrag, trage ihn in der Steuerplanung ein. Er zählt seit 2026 zusätzlich zur Pauschale von 1.230 €.');
  info(allowance.homeOffice, 'Welche Homeoffice-Tage zählen', 'Tage, an denen du überwiegend zu Hause gearbeitet hast und nicht an deiner festen Arbeitsstätte warst. Hast du fürs Geschäft dauerhaft keinen anderen Arbeitsplatz, zählen auch Tage, an denen du beim Hauptjob oder beim Kunden warst. Die 6 € und höchstens 1.260 € gelten für alle Tätigkeiten zusammen: Trage denselben Tag nicht noch einmal in Anlage N ein.');
  const expensiveNow = written.filter(a => a.method === 'immediate' && a.cost > GWG_GROSS);
  todo(expensiveNow.length, 'Sofort abgezogene teure Geräte prüfen',
    `${expensiveNow.map(a => `${a.name} ${money(a.cost)}`).join(', ')}: Über 800 € netto geht der sofortige Abzug nur bei Computern, Zubehör dafür und Software. Alles andere wird über die Nutzungsdauer verteilt.`);
  const registered = (fields.get('gwg') ?? []).filter(d => (d.kind === 'calc' ? d.gross : grossOf(d).gross) > 29750).map(d => d.kind === 'calc' ? d.label : d.description);
  info(registered.length, 'Verzeichnis für Geräte über 250 € netto', `Halte Kaufdatum und Preis in einer Liste fest: ${registered.join(', ')}.`);
  todo(fields.has('hospitality'), 'Bewirtung nur zu 70 %',
    `Von Geschäftsessen sind 70 % abziehbar. Gebucht und hier abgezogen ist der volle Betrag von ${money(total(fields.get('hospitality') ?? []))}. Der Gewinn wird in ELSTER deshalb etwas höher.`);
  todo(fields.has('privateCar') && spent.some(e => FUEL.test(e.description)), 'Benzin und Kilometer doppelt?', 'Mit 0,30 € je Kilometer ist das Benzin für dein privates Auto schon abgegolten. Beides zusammen geht nicht.');
  todo(input.otherDeductions, 'Weitere Abzüge selbst zuordnen',
    `In der Steuerplanung stehen ${money(input.otherDeductions)} weitere Abzüge. Klarbuch weiß nicht, in welches Feld sie gehören.`);
  todo(trade, 'Gewerbesteuer einplanen', 'Auf den Gewinn über 24.500 € fällt Gewerbesteuer an. Ein großer Teil wird auf die Einkommensteuer angerechnet. Beides ist in der Schätzung nicht enthalten.');
  info(true, 'Krankengeld, Elterngeld oder Arbeitslosengeld',
    `Solche Leistungen sind steuerfrei, erhöhen aber den Steuersatz. Hast du ${year} welche bekommen, gehören sie in den Hauptvordruck. Die Schätzung berücksichtigt sie nicht.`);
  info(income.some(e => /stripe/i.test(`${e.description} ${e.note || ''}`)) && !spent.some(e => e.category === 'Zahlungsgebühren'), 'Stripe-Gebühren', 'Als Einnahme zählt der volle Rechnungsbetrag, die Gebühr ist eine eigene Ausgabe. Gebucht ist noch keine Gebühr.');
  const newYear = [...entries.filter(e => e.date.slice(5) <= '01-10'), ...january].filter(e => e.type !== 'income');
  info(newYear.some(e => ['it', 'phone', 'insurance', 'rooms'].includes(euerKey(e))), 'Zahlungen Anfang Januar', 'Regelmäßige Kosten wie Miete oder Abos, die vom 1. bis 10. Januar bezahlt werden und um den Jahreswechsel fällig sind, gehören zu dem Jahr, für das sie gelten.');

  const { owed, withBusiness, paid } = result.scenarios[0];
  return {
    year, formYear: lines ? year : null, interim: !over, deadline: deadline(year), profit, earned, costs: costSum,
    estimate: noPayroll ? null : { owed, tax: withBusiness.total, paid: paid.incomeTax + paid.churchTax + paid.soli, open: result.scenarios.length > 1 },
    groups, checks, expenses: spent.map(e => ({ ...booking(e), field: EUER_COSTS[euerKey(e)][0] })), homeOfficeDates: input.homeOfficeDates,
    flat: present([
      allowance.homeOffice && {
        label: 'Homeoffice-Pauschale', gross: homeGross, share: null, amount: allowance.homeOffice, calc: `${homeCalc} (höchstens 1.260 € im Jahr)${homeHint}`,
      },
      allowance.shared && { label: 'Handy und Internet (Steuerplanung)', ...shared },
    ]),
    footer: `Stand ${german(today)}. Abgabe ohne Steuerberatung bis ${german(deadline(year))}. Belege nicht mitschicken, aber 8 Jahre aufheben, die EÜR und Aufzeichnungen 10 Jahre. Schätzung, keine Steuerberatung.`,
  };
}
