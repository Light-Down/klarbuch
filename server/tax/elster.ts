// @ts-nocheck
// ELSTER-Hilfe: welcher Betrag in welche Anlage und Zeile gehört. Einzige Stelle für diese Zuordnung; Steuerseite,
// Excel-Export und PDF zeigen dasselbe Modell. Das Geschäft rechnet nur mit gebuchten Werten, nie mit Planwerten.
import { grossOf } from '../bank/match.ts';
import { HOME_OFFICE_DAY, HOME_OFFICE_MAX } from './income-tax.ts';
import { ELSTER_LINES, EUER_FIELDS } from './elster-lines.ts';

const money = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(c / 100);
const german = d => d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4);
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const total = list => list.reduce((s, x) => s + x.amount, 0);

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
const BY_TEXT = [['hospitality', /bewirtung|geschäftsessen/i], ['advice', /steuerberat|buchführungs|rechtsanwalt|anwaltskosten/i], ['repair', /reparatur/i]];
const BY_CATEGORY = {
  'Software & Abos': 'it', 'Werbung': 'advertising', 'Telefon & Internet': 'phone', 'Fortbildung': 'training', 'Reisekosten': 'travel',
  'Versicherungen': 'insurance', 'Zahlungsgebühren': 'rest', 'Bankgebühren': 'rest', 'Fremdleistungen': 'subcontract'
};
const isDevice = text => DEVICE.test(text) && !ACCESSORY.test(text);
export function euerKey(entry) {
  const text = String(entry.description || ''), category = entry.category || 'Sonstiges';
  const special = BY_TEXT.find(([, re]) => re.test(text)); if (special && category !== 'Software & Abos') return special[0];
  if (category === 'Fahrtkosten') return CAR.test(text) ? 'privateCar' : 'otherTravel';
  if (category === 'Miete') return MOVABLE.test(text) && !ROOM.test(text) ? 'leasing' : 'rooms';
  if (['Büro & Telefon', 'Material & Waren', 'Material', 'Technik'].includes(category)) {
    if (category === 'Büro & Telefon' && PHONE.test(text)) return 'phone';
    return isDevice(text) ? 'gwg' : 'supplies';
  }
  if (!BY_CATEGORY[category] && isDevice(text)) return 'gwg';
  return BY_CATEGORY[category] || 'rest';
}

// Abgabe ohne Steuerberatung: 31. Juli des Folgejahres (§ 149 AO), am Wochenende der nächste Werktag (§ 108 Abs. 3 AO).
export function deadline(year) {
  const d = new Date(Date.UTC(year + 1, 6, 31));
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// So stehen die Beträge in ELSTER: Anlage EÜR und Steuerabzüge mit Cent, die übrigen Anlagen in vollen Euro.
// Gerundet wird zugunsten der steuerpflichtigen Person: Einnahmen ab, Abzüge auf.
const plain = c => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(c / 100);
const euros = n => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(n);
const down = c => euros(Math.floor(c / 100)), up = c => euros(Math.ceil(c / 100));

// Betriebsmittel über 800 € netto dürfen nicht sofort abgezogen werden (§ 6 Abs. 2 EStG). 952 € sind 800 € plus 19 %.
const GWG_GROSS = 95200;

const homeText = input => {
  const list = input.homeOfficeDates || [], open = input.homeOfficeDays - list.length;
  return open > 0 ? (list.length ? 'Für ' + plural(open, 'Tag', 'Tage') : 'Für alle Tage') + ' fehlt noch das Datum.' : '';
};

// input/result: Steuerplanung und Ergebnis. entries: laufende Buchungen des Jahres (operating, nicht archiviert).
// assets: Anlagen mit Abschreibung des Jahres. foreign: Liste aus server/tax/foreign-services.ts. today: JJJJ-MM-TT in Berlin.
export function buildElster({ input, result, entries, assets = [], purchases = [], january = [], foreign = [], taxNotes = [], today }) {
  const year = result.year, lines = ELSTER_LINES[year] || {}, at = (part, key) => lines[part]?.[key] ?? null;
  const booking = e => ({ kind: 'booking', date: e.date, description: e.description, category: e.category || 'Sonstiges', amount: Math.abs(e.amount), note: e.note || '' });
  const income = entries.filter(e => e.type === 'income'), spent = entries.filter(e => e.type !== 'income');
  const flatMini = input.minijobTaxation === 'flat', scenario = result.scenarios[0], allowance = result.allowances;

  // ---- Anlage EÜR ----
  const fields = new Map(), field = key => { if (!fields.has(key)) fields.set(key, []); return fields.get(key); };
  for (const e of spent) field(euerKey(e)).push(booking(e));
  if (allowance.shared) field('phone').push({ kind: 'calc', label: 'Handy und Internet (Pauschale aus der Steuerplanung)', calc: money(input.sharedMonthly) + ' im Monat × ' + input.sharedPercent + ' % × ' + plural(input.sharedMonths, 'Monat', 'Monate'), gross: input.sharedMonthly * input.sharedMonths, share: input.sharedPercent, amount: allowance.shared });
  const written = assets.filter(a => a.depreciation > 0);
  const assetRow = a => ({ kind: 'calc', label: a.name, calc: 'Gekauft am ' + german(a.date) + ', ' + (a.method === 'immediate' ? 'sofort abgezogen' : plural(a.years, 'Jahr', 'Jahre') + ' Nutzungsdauer') + (a.business_percent < 100 ? ', ' + a.business_percent + ' % geschäftlich' : ''), gross: a.cost, share: a.business_percent, amount: a.depreciation });
  const small = a => a.method === 'immediate' && a.cost <= GWG_GROSS;
  for (const a of written.filter(small)) field('gwg').push(assetRow(a));
  const linear = written.filter(a => !small(a)).map(assetRow);
  const hints = {
    gwg: 'Geräte und Möbel, die man allein nutzen kann, bis 800 € netto je Stück',
    supplies: 'Zubehör und Verbrauchsmaterial', hospitality: 'Nur 70 % sind abziehbar. Der Rest gehört in dieselbe Zeile als nicht abziehbar.', privateCar: 'Gefahrene Kilometer × 0,30 €. Eine Fahrtenliste aufheben.'
  };
  const costs = Object.keys(EUER_FIELDS).filter(k => fields.has(k)).map(key => {
    const details = fields.get(key), categories = [...new Set(details.filter(d => d.kind === 'booking').map(d => d.category))];
    return { key, line: at('euer', key), field: EUER_FIELDS[key], amount: total(details), hint: hints[key] || categories.join(', '), details };
  });
  if (linear.length) costs.push({ key: 'depreciation', line: at('euer', 'depreciation'), field: 'AfA auf bewegliche Wirtschaftsgüter', amount: total(linear), hint: 'Übertrag aus der Anlage AVEÜR. Dort trägst du jedes Gerät mit Kaufpreis und Abschreibung ein.', details: linear });
  if (allowance.homeOffice) costs.push({ key: 'homeOffice', line: at('euer', 'homeOffice'), field: 'Tagespauschale', amount: allowance.homeOffice, hint: [plural(input.homeOfficeDays, 'Tag', 'Tage') + ' × 6 €', homeText(input)].filter(Boolean).join('. '),
    details: [{ kind: 'calc', label: 'Homeoffice-Pauschale', calc: plural(input.homeOfficeDays, 'Tag', 'Tage') + ' × 6 €' + (input.homeOfficeDays * HOME_OFFICE_DAY > HOME_OFFICE_MAX ? ', gedeckelt auf 1.260 €' : ''), gross: input.homeOfficeDays * HOME_OFFICE_DAY, share: 100, amount: allowance.homeOffice }] });
  costs.sort((a, b) => (a.line ?? 999) - (b.line ?? 999));
  const earned = total(income.map(booking)), costSum = total(costs), profit = earned - costSum;
  const paidOut = total(spent.map(booking)) + purchases.reduce((s, p) => s + p.amount, 0) + allowance.shared;
  const choice = (key, name, entry, hint = '') => ({ key, line: at('euer', key), field: name, amount: null, entry, hint });
  const euer = [
    choice('taxNumber', 'Steuernummer', '', 'Dieselbe wie in der Einkommensteuererklärung. Fehlt sie noch, vergibt sie das Finanzamt nach dem Fragebogen zur steuerlichen Erfassung.'),
    choice('businessId', 'Wirtschafts-Identifikationsnummer', '', 'Nur falls du schon eine bekommen hast'),
    choice('business', 'Art des Betriebs', '', 'So wie in deiner Gewerbeanmeldung'),
    choice('legalForm', 'Rechtsform des Betriebs', 'Einzelgewerbetreibende(r)', 'In ELSTER steht das in einer Auswahlliste.'), choice('incomeKind', 'Einkunftsart', 'Gewerbebetrieb'),
    choice('owner', 'Betriebsinhaber', 'Steuerpflichtige Person'),
    choice('property', 'Grundstücke entnommen oder veräußert?', 'Nein', 'Pflichtangabe'),
    { key: 'income', line: at('euer', 'income'), field: 'Betriebseinnahmen als umsatzsteuerlicher Kleinunternehmer', amount: earned, hint: 'Alle Kundenzahlungen, die ' + year + ' eingegangen sind', details: income.map(booking) },
    ...costs,
    { key: 'expenseSum', line: at('euer', 'expenseSum'), field: 'Summe Betriebsausgaben', amount: costSum, hint: 'Rechnet ELSTER aus. Nur vergleichen.', sum: true },
    { key: 'profit', line: at('euer', 'profit'), field: profit < 0 ? 'Steuerpflichtiger Verlust' : 'Steuerpflichtiger Gewinn', amount: profit, hint: 'Rechnet ELSTER aus. Muss mit dieser Zahl übereinstimmen.' + (input.plannedIncome || input.plannedExpense || input.plannedDepreciation ? ' Geplante Werte sind nicht enthalten.' : ''), sum: true },
    { key: 'withdrawals', line: at('euer', 'withdrawals'), field: 'Entnahmen', amount: earned, hint: 'Gilt ohne eigenes Geschäftskonto: Alle Einnahmen zählen als entnommen. Mit Geschäftskonto trägst du ein, was du auf dein Privatkonto überwiesen hast. Ändert die Steuer nicht.' },
    { key: 'deposits', line: at('euer', 'deposits'), field: 'Einlagen', amount: paidOut, hint: 'Gilt ohne eigenes Geschäftskonto: Alle bezahlten Ausgaben zählen als eingelegt. Mit Geschäftskonto trägst du ein, was du privat dazugegeben hast. Ändert die Steuer nicht.' }
  ].map(i => ({ ...i, entry: i.entry ?? (i.amount === 0 && !i.sum ? 'leer lassen' : plain(i.amount)) }));

  // ---- Lohn und Vorsorge ----
  const used = input.months.filter(m => ['actual', 'planned'].includes(m.state)), sum = k => used.reduce((s, m) => s + (m[k] ?? 0), 0);
  const withMini = !flatMini && input.minijobTaxation === 'individual', wage = k => sum(k) + (withMini ? sum('mini' + k[0].toUpperCase() + k.slice(1)) : 0);
  const plannedMonths = used.filter(m => m.state === 'planned').length;
  const item = (part, key, name, amount, entry, hint = '') => ({ key, line: at(part, key), field: name, amount, entry: amount === 0 ? 'leer lassen' : entry, hint });
  const gross = result.taxableGross + (withMini ? sum('miniGross') : 0), employment = Math.max(0, input.employmentExpenses), union = input.unionDues || 0;
  // Noch kein Monat erfasst: Lohn kann es trotzdem geben. Dann die Felder zeigen, aber ohne Betrag.
  const noPayroll = !used.length && result.missingMonths.length > 0, hasWage = gross > 0 || noPayroll;
  const wageItems = list => noPayroll ? list.map(i => ['employment', 'union', 'otherInsurance'].includes(i.key) ? i : { ...i, amount: null, entry: 'laut Bescheinigung' }) : list;
  const n = [
    item('n', 'gross', 'Bruttoarbeitslohn', gross, down(gross), 'Nummer 3 der Lohnsteuerbescheinigung'),
    item('n', 'wageTax', 'Lohnsteuer', wage('wageTax'), plain(wage('wageTax')), 'Nummer 4'),
    wage('soli') ? item('n', 'soli', 'Solidaritätszuschlag', wage('soli'), plain(wage('soli')), 'Nummer 5') : null,
    wage('churchTax') ? item('n', 'churchTax', 'Kirchensteuer des Arbeitnehmers', wage('churchTax'), plain(wage('churchTax')), 'Nummer 6') : null,
    union ? item('n', 'union', 'Beiträge zu Berufsverbänden (Gewerkschaft)', union, up(union), 'Zählt seit 2026 zusätzlich zur Pauschale von 1.230 €. Name der Gewerkschaft dazuschreiben.') : null,
    employment > 123000 ? item('n', 'employment', 'Werbungskosten', employment, up(employment), 'Liegt über der Pauschale von 1.230 €. Einzeln in die passenden Felder eintragen (Arbeitsweg, Arbeitsmittel, Fortbildung).')
      : item('n', 'employment', 'Werbungskosten', null, 'nichts eintragen', 'ELSTER zieht 1.230 € automatisch ab. Eintragen lohnt sich erst, wenn Arbeitsweg, Arbeitsmittel und Fortbildung zusammen darüber liegen.')
  ].filter(Boolean);
  // Pauschal versteuerter Minijob: eigene Zeilen. Über die Steuerklasse steht er auf der Lohnsteuerbescheinigung und zählt normal mit.
  const pension = sum('pension') + (withMini ? sum('miniPension') : 0), employer = input.employerPension ?? pension, miniPension = withMini ? 0 : sum('miniPension');
  const isPrivate = input.insurance === 'privateBasic', health = sum('health');
  const care = [
    item('care', 'pension', 'Arbeitnehmeranteil zur gesetzlichen Rentenversicherung', pension, up(pension), 'Nummer 23 a'),
    miniPension ? item('care', 'miniPension', 'Beiträge zur Rentenversicherung aus dem Minijob', miniPension, up(miniPension), 'Dein eigener Anteil laut Minijob-Abrechnung. Den Arbeitgeberanteil dann in' + (at('care', 'miniEmployerPension') ? ' Zeile ' + at('care', 'miniEmployerPension') : 's passende Feld') + ' eintragen.') : null,
    item('care', 'employerPension', 'Arbeitgeberanteil zur gesetzlichen Rentenversicherung', employer, up(employer), 'Nummer 22 a' + (input.employerPension === null ? '. Hier angenommen wie dein Anteil.' : '')),
    ...(isPrivate ? [item('care', 'privateHealth', 'Private Krankenversicherung, Basisbeitrag', health, up(health), 'Laut Bescheinigung deiner Versicherung, ohne Wahlleistungen'), item('care', 'privateCare', 'Private Pflegeversicherung', sum('care'), up(sum('care')), 'Laut Bescheinigung deiner Versicherung')]
      : [item('care', 'health', 'Beiträge zur Krankenversicherung', health, up(health), 'Nummer 25'),
        input.insurance === 'statutoryNoSickpay' ? item('care', 'noSickpay', 'Darin enthaltene Beiträge ohne Anspruch auf Krankengeld', health, up(health), 'Ohne diesen Eintrag kürzt das Finanzamt den Beitrag um 4 %.') : null,
        item('care', 'care', 'Beiträge zur Pflegeversicherung', sum('care'), up(sum('care')), 'Nummer 26')]),
    item('care', 'unemployment', 'Beiträge zur Arbeitslosenversicherung', sum('unemployment'), up(sum('unemployment')), 'Nummer 27'),
    input.otherInsurance ? item('care', 'otherInsurance', 'Unfall-, Haftpflicht- und Risikoversicherungen', input.otherInsurance, up(input.otherInsurance), 'Beiträge zur Berufsunfähigkeitsversicherung gehören in die Zeile darüber.') : null
  ].filter(Boolean);
  const churchPaid = wage('churchTax') + input.extraChurchPaid + input.advanceChurchTax;
  const special = [
    noPayroll && input.church ? { ...item('special', 'church', 'Kirchensteuer, gezahlt', null, 'laut Bescheinigung', 'Nummer 6 der Lohnsteuerbescheinigung plus eigene Zahlungen') } : churchPaid ? item('special', 'church', 'Kirchensteuer, gezahlt', churchPaid, up(churchPaid), 'Vom Arbeitgeber einbehaltene Kirchensteuer plus eigene Zahlungen') : null,
    input.churchRefunds ? item('special', 'church', 'Kirchensteuer, erstattet', input.churchRefunds, down(input.churchRefunds)) : null,
    input.otherSpecial ? item('special', 'other', 'Weitere Sonderausgaben, z. B. Spenden', input.otherSpecial, up(input.otherSpecial), 'In das passende Feld eintragen. Belege aufheben.') : null
  ].filter(Boolean);

  // ---- Umsatzsteuer (§ 19, § 13b UStG) ----
  const by = s => foreign.filter(x => x.status === s), none = by('none'), unknown = by('unknown'), shown = by('shown');
  const sumGross = l => l.reduce((s, x) => s + x.gross, 0), names = l => l.map(x => x.vendor + ' ' + money(x.gross)).join(', ');
  const vat = [
    none.length ? { key: 'reverseCharge', line: null, field: 'Ausländische Anbieter ohne Umsatzsteuer auf dem Beleg', amount: sumGross(none), entry: '', hint: names(none) + '. Darauf schuldest du in der Regel 19 %, etwa ' + money(Math.round(sumGross(none) * .19)) + '. Sitzt der Anbieter in der EU, gehört der Betrag in' + (at('vat', 'eu') ? ' Zeile ' + at('vat', 'eu') : 's Feld für EU-Unternehmer') + ', sonst in' + (at('vat', 'other') ? ' Zeile ' + at('vat', 'other') : 's Feld für andere Leistungen') + ' der Umsatzsteuererklärung. Die gezahlte Steuer ist wieder eine Betriebsausgabe (Anlage EÜR, an das Finanzamt gezahlte Umsatzsteuer).' } : null,
    unknown.length ? { key: 'reverseChargeOpen', line: null, field: 'Ausländische Anbieter, Beleg noch prüfen', amount: sumGross(unknown), entry: '', hint: names(unknown) + '. Schau auf der Rechnung nach, ob deutsche Umsatzsteuer ausgewiesen ist.' } : null,
    shown.length ? { key: 'vatShown', line: null, field: 'Umsatzsteuer steht auf dem Beleg', amount: null, entry: '', hint: [...new Set(shown.map(x => x.vendor))].join(', ') + '. Ist es deutsche Umsatzsteuer (19 %), ist in der Regel nichts zu melden.' } : null,
    !foreign.length ? { key: 'vatNone', line: null, field: 'Ausländische Anbieter', amount: null, entry: '', hint: 'In ' + year + ' ist keiner der bekannten ausländischen Anbieter gebucht.' } : null
  ].filter(Boolean);

  const trade = profit <= 2450000;
  const groups = [
    { id: 'euer', form: 'Anlage EÜR', lead: 'Einnahmen-Überschuss-Rechnung für dein Geschäft. Felder ohne Betrag leer lassen, keine 0 eintragen.', items: euer },
    { id: 'g', form: 'Anlage G', lead: 'Einkünfte aus Gewerbebetrieb, weil du ein Gewerbe angemeldet hast. Ohne Cent.', items: [
      { key: 'gName', line: at('g', 'business'), field: 'Bezeichnung des Gewerbes', amount: null, entry: '', hint: 'Gleicher Text wie „Art des Betriebs“ in der EÜR' },
      { key: 'gNumber', line: at('g', 'taxNumber'), field: 'Steuernummer', amount: null, entry: '', hint: 'Dieselbe wie in der EÜR' },
      item('g', 'profit', 'Gewinn als Einzelunternehmer', profit, down(profit), 'Gleicher Betrag wie der Gewinn aus der EÜR')] },
    ...(hasWage ? [
      { id: 'n', form: 'Anlage N', lead: 'Dein Lohn. Am einfachsten über „Bescheinigungen abrufen“ in ELSTER übernehmen und mit diesen Zahlen vergleichen.', items: wageItems(n) },
      { id: 'care', form: 'Anlage Vorsorgeaufwand', lead: 'Sozialbeiträge aus dem Hauptjob. Kommen ebenfalls mit dem Abruf. Es gilt die Lohnsteuerbescheinigung. Ohne Cent.', items: wageItems(care) }] : []),
    ...(special.length ? [{ id: 'special', form: 'Anlage Sonderausgaben', lead: 'Gezahlte Kirchensteuer und Spenden. Ohne Cent.', items: special }] : []),
    { id: 'vat', form: 'Umsatzsteuer', lead: 'Als Kleinunternehmer gibst du normalerweise keine Umsatzsteuererklärung ab. Eine Ausnahme sind ausländische Anbieter, die keine Umsatzsteuer berechnen: Dann schuldest du sie selbst (§ 13b UStG) und meldest sie mit Voranmeldung und Umsatzsteuererklärung.', items: vat },
    { id: 'skip', form: 'Nicht eintragen', lead: 'Steht nicht in der Erklärung, aber gut zu wissen.', items: [
      ...(result.minijob ? [{ key: 'minijob', field: 'Minijob', amount: result.minijob, hint: flatMini ? 'Pauschal versteuert, die Steuer hat der Arbeitgeber bezahlt. Gehört nicht in Anlage N.' : input.minijobTaxation === 'individual' ? 'Läuft über deine Steuerklasse und ist in Anlage N schon enthalten.' : 'Noch offen, ob pauschal versteuert. Nur dann gehört er nicht in die Erklärung.' }] : []),
      ...taxNotes.map(([name, hint], i) => ({ key: 'note' + i, field: name, amount: null, hint })),
      { key: 'tradeTax', field: 'Gewerbesteuer', amount: null, hint: trade ? 'Gewinn unter dem Freibetrag von 24.500 €: keine Gewerbesteuer. Eine Gewerbesteuererklärung brauchst du nur, wenn das Finanzamt dich dazu auffordert.' : 'Gewinn über 24.500 €: Eine Gewerbesteuererklärung ist nötig.' }
    ].map(i => ({ line: null, entry: '', ...i })) }
  ].map(g => ({ ...g, items: g.items.map(i => ({ hint: '', sum: false, details: [], ...i })) }));

  // ---- Was vor dem Absenden noch zu klären ist ----
  const checks = [], todo = (title, text) => checks.push({ level: 'todo', title, text }), info = (title, text) => checks.push({ level: 'info', title, text });
  const over = today > year + '-12-31';
  if (!over) todo('Das Jahr läuft noch', 'Das ist ein Zwischenstand. Erstelle die Ausfüllhilfe nach dem 31.12.' + year + ' neu, wenn alle Zahlungen gebucht sind.');
  if (over && !input.businessComplete) todo('Geschäftsausgaben bestätigen', 'Prüfe, ob alle Ausgaben gebucht sind, und setze dann den Haken „Alle Geschäftsausgaben sind gebucht“.');
  const bare = spent.filter(e => !e.file_key);
  if (bare.length) todo(plural(bare.length, 'Ausgabe', 'Ausgaben') + ' ohne Beleg', 'Zusammen ' + money(total(bare)) + '. Beim Finanzamt zählt der Beleg, nicht der Kontoauszug: ' + bare.slice(0, 6).map(e => german(e.date).slice(0, 6) + ' ' + String(e.description).split(' · ')[0] + ' ' + money(e.amount)).join(', ') + (bare.length > 6 ? ' und ' + (bare.length - 6) + ' weitere.' : '.'));
  const homeOpen = input.homeOfficeDays - (input.homeOfficeDates || []).length;
  if (homeOpen > 0) todo(plural(homeOpen, 'Homeoffice-Tag', 'Homeoffice-Tage') + ' ohne Datum', 'Das Finanzamt kann eine Liste der Tage verlangen. Trage sie im Homeoffice-Kalender ein. Zähle nur Tage, an denen du wirklich zu Hause fürs Geschäft gearbeitet hast.');
  if (result.business.pending?.length || result.business.unassigned?.length) todo('Anschaffungen noch offen', 'Bei ' + plural((result.business.pending?.length || 0) + (result.business.unassigned?.length || 0), 'Anschaffung', 'Anschaffungen') + ' fehlt die Entscheidung, ob sie sofort oder über mehrere Jahre abgezogen wird. Bis dahin fehlt der Betrag in der EÜR.');
  const big = spent.map(e => ({ e, ...grossOf(e) })).filter(x => x.gross > GWG_GROSS && ['gwg', 'supplies'].includes(euerKey(x.e)));
  if (big.length) todo('Teure Geräte aufteilen', big.map(x => x.e.description + ' ' + money(x.gross)).join(', ') + ': Über 800 € netto wird der Preis in der Regel auf mehrere Jahre verteilt. Erfasse den Kauf als Anlage.');
  const mixed = spent.map(e => ({ e, ...grossOf(e) })).filter(x => x.share < 100 && euerKey(x.e) === 'gwg');
  if (mixed.length) info('Teilweise privat genutzte Geräte', mixed.map(x => x.e.description + ' (' + x.share + ' %)').join(', ') + '. Einen festen Prozentsatz gibt es im Gesetz nicht. Notiere kurz, wie du auf den Anteil kommst. ' + (mixed.some(x => x.share < 10) ? 'Unter 10 % ist ein Abzug kaum haltbar.' : 'Klarbuch zieht den Anteil sofort ab. Genau genommen kann das Finanzamt eine Verteilung über die Nutzungsdauer verlangen.'));
  if (allowance.shared && spent.some(e => euerKey(e) === 'phone')) todo('Handy und Internet doppelt?', 'Es sind Telefonkosten gebucht, und in der Steuerplanung steht zusätzlich eine monatliche Pauschale. Dieselben Verträge dürfen nur einmal zählen.');
  if (none.length) todo('Steuer für ausländische Anbieter klären', names(none) + ': Auf dem Beleg steht keine Umsatzsteuer. Dann schuldest du sie in der Regel selbst, auch als Kleinunternehmer. Nötig sind eine Voranmeldung für jedes Quartal mit solchen Rechnungen (bis zum 10. des Folgemonats) und eine Umsatzsteuererklärung. Versäumte Voranmeldungen holst du nach. Bist du unsicher, frage das Finanzamt, bevor du absendest.');
  if (unknown.length) todo('Rechnungen ausländischer Anbieter ansehen', names(unknown) + ': Steht deutsche Umsatzsteuer (19 %) auf der Rechnung, ist in der Regel nichts zu tun. Fehlt sie, schuldest du sie meist selbst und musst sie dem Finanzamt melden. Eine Zahlungsbestätigung von PayPal reicht zum Prüfen nicht.');
  if (noPayroll) todo('Lohn noch nicht erfasst', 'Ohne Lohnabrechnungen fehlen Anlage N und die Sozialbeiträge, und die Steuer lässt sich nicht schätzen. Hattest du keinen Lohn, setze die Monate auf „Kein Einkommen“.');
  else if (hasWage && (plannedMonths || result.missingMonths.length)) todo('Lohn noch nicht vollständig', [plannedMonths ? plural(plannedMonths, 'Monat ist', 'Monate sind') + ' geplant' : '', result.missingMonths.length ? plural(result.missingMonths.length, 'Monat fehlt', 'Monate fehlen') : ''].filter(Boolean).join(', ') + '. Nimm für die Erklärung die Lohnsteuerbescheinigung.');
  if (input.minijobTaxation === 'unknown' && result.minijob) todo('Minijob klären', 'Prüfe auf der Abrechnung, ob der Arbeitgeber die Pauschsteuer zahlt. Nur dann bleibt der Minijob aus der Erklärung heraus.');
  if (earned > 2500000) todo('Kleinunternehmer-Grenze überschritten', 'Der Umsatz liegt über 25.000 €. Ab dem Folgejahr, im Gründungsjahr schon ab der Zahlung über der Grenze, fällt Umsatzsteuer an. Lass das vom Finanzamt oder einer Steuerberatung prüfen.');
  if (hasWage && !union) info('Gewerkschaft', 'Zahlst du einen Gewerkschaftsbeitrag, trage ihn in der Steuerplanung ein. Er zählt seit 2026 zusätzlich zur Pauschale von 1.230 €.');
  if (allowance.homeOffice) info('Welche Homeoffice-Tage zählen', 'Tage, an denen du überwiegend zu Hause gearbeitet hast und nicht an deiner festen Arbeitsstätte warst. Hast du fürs Geschäft dauerhaft keinen anderen Arbeitsplatz, zählen auch Tage, an denen du beim Hauptjob oder beim Kunden warst. Die 6 € und höchstens 1.260 € gelten für alle Tätigkeiten zusammen: Trage denselben Tag nicht noch einmal in Anlage N ein.');
  const expensiveNow = written.filter(a => a.method === 'immediate' && a.cost > GWG_GROSS);
  if (expensiveNow.length) todo('Sofort abgezogene teure Geräte prüfen', expensiveNow.map(a => a.name + ' ' + money(a.cost)).join(', ') + ': Über 800 € netto geht der sofortige Abzug nur bei Computern, Zubehör dafür und Software. Alles andere wird über die Nutzungsdauer verteilt.');
  const registered = (fields.get('gwg') || []).filter(d => (d.kind === 'calc' ? d.gross : grossOf(d).gross) > 29750);
  if (registered.length) info('Verzeichnis für Geräte über 250 € netto', 'Halte Kaufdatum und Preis in einer Liste fest: ' + registered.map(d => d.label || d.description).join(', ') + '.');
  if (fields.has('hospitality')) todo('Bewirtung nur zu 70 %', 'Von Geschäftsessen sind 70 % abziehbar. Gebucht und hier abgezogen ist der volle Betrag von ' + money(total(fields.get('hospitality'))) + '. Der Gewinn wird in ELSTER deshalb etwas höher.');
  if (fields.has('privateCar') && spent.some(e => FUEL.test(e.description))) todo('Benzin und Kilometer doppelt?', 'Mit 0,30 € je Kilometer ist das Benzin für dein privates Auto schon abgegolten. Beides zusammen geht nicht.');
  if (input.otherDeductions) todo('Weitere Abzüge selbst zuordnen', 'In der Steuerplanung stehen ' + money(input.otherDeductions) + ' weitere Abzüge. Klarbuch weiß nicht, in welches Feld sie gehören.');
  if (!trade) todo('Gewerbesteuer einplanen', 'Auf den Gewinn über 24.500 € fällt Gewerbesteuer an. Ein großer Teil wird auf die Einkommensteuer angerechnet. Beides ist in der Schätzung nicht enthalten.');
  info('Krankengeld, Elterngeld oder Arbeitslosengeld', 'Solche Leistungen sind steuerfrei, erhöhen aber den Steuersatz. Hast du ' + year + ' welche bekommen, gehören sie in den Hauptvordruck. Die Schätzung berücksichtigt sie nicht.');
  const stripe = income.filter(e => /stripe/i.test(e.description + ' ' + (e.note || '')));
  if (stripe.length && !spent.some(e => e.category === 'Zahlungsgebühren')) info('Stripe-Gebühren', 'Als Einnahme zählt der volle Rechnungsbetrag, die Gebühr ist eine eigene Ausgabe. Gebucht ist noch keine Gebühr.');
  if ([...entries.filter(e => e.date.slice(5) <= '01-10'), ...january].some(e => e.type !== 'income' && ['it', 'phone', 'insurance', 'rooms'].includes(euerKey(e)))) info('Zahlungen Anfang Januar', 'Regelmäßige Kosten wie Miete oder Abos, die vom 1. bis 10. Januar bezahlt werden und um den Jahreswechsel fällig sind, gehören zu dem Jahr, für das sie gelten.');

  const paidSum = Object.values(scenario.paid).reduce((s, x) => s + x, 0);
  return {
    year, formYear: ELSTER_LINES[year] ? year : null, interim: !over, deadline: deadline(year), profit, earned, costs: costSum,
    estimate: noPayroll ? null : { owed: scenario.owed, tax: scenario.withBusiness.total, paid: paidSum, open: result.scenarios.length > 1 },
    groups, checks, expenses: spent.map(e => ({ ...booking(e), field: EUER_FIELDS[euerKey(e)] })), homeOfficeDates: input.homeOfficeDates || [],
    flat: [
      allowance.homeOffice ? { label: 'Homeoffice-Pauschale', gross: input.homeOfficeDays * HOME_OFFICE_DAY, share: null, amount: allowance.homeOffice, calc: [plural(input.homeOfficeDays, 'Tag', 'Tage') + ' × 6 € (höchstens 1.260 € im Jahr)', homeText(input)].filter(Boolean).join('. ') } : null,
      allowance.shared ? { label: 'Handy und Internet (Steuerplanung)', gross: input.sharedMonthly * input.sharedMonths, share: input.sharedPercent, amount: allowance.shared, calc: money(input.sharedMonthly) + ' im Monat × ' + input.sharedPercent + ' % × ' + plural(input.sharedMonths, 'Monat', 'Monate') } : null
    ].filter(Boolean),
    footer: 'Stand ' + german(today) + '. Abgabe ohne Steuerberatung bis ' + german(deadline(year)) + '. Belege nicht mitschicken, aber 8 Jahre aufheben, die EÜR und Aufzeichnungen 10 Jahre. Schätzung, keine Steuerberatung.'
  };
}
