// Der Entwurf, wie ihn das Formular hält, und seine Übersetzung in die gespeicherten Rechnungsdaten und zurück.
import { invoiceData } from '../../../api/client.ts';
import type { Invoice } from '../../../api/types.ts';
import { addDays, daysBetween, today } from '../../../lib/format.ts';
import { isEmail } from '../logic.ts';
import { wordingOf, type Brand, type InvoiceKind } from './brands.ts';
import { addMonths, advanceAmount, isValidAdvance, itemsTotal, lineTotal, numberInput, parseNumber, remainingAfter, type AdvanceMode, type Item } from './calc.ts';

const senderFields = ['sender', 'address', 'taxId', 'iban', 'email'] as const, links = ['sourceAdvanceId', 'crmProjectId', 'originalNumber', 'correctionReason', 'sourceContractId', 'sourceContractNumber', 'plan'] as const;
export type Sender = Record<typeof senderFields[number], string>;
const senderOf = (value: (key: typeof senderFields[number]) => string) => Object.fromEntries(senderFields.map(key => [key, value(key)])) as Sender;

/** Gespeicherte Rechnungsdaten, soweit der Editor sie kennt. */
export interface StoredData extends Partial<Sender> {
  customer?: string; customerEmail?: string; customerAddress?: string;
  date?: string; serviceDate?: string; dueDate?: string;
  intro?: string; note?: string; profileId?: string;
  items?: Item[];
  advanceIds?: string[];
  advanceBasis?: { items: Item[]; mode: AdvanceMode; value: number };
  sourceAdvanceId?: string; crmProjectId?: string;
  originalNumber?: string; correctionReason?: string; sourceContractId?: string; sourceContractNumber?: string;
  plan?: { id: string; index: number; count: number };
}

/** key hält die Zeile beim Sortieren zusammen, quantity bleibt Text, damit „1,“ beim Tippen stehen bleibt. */
export interface Line { key: string; description: string; quantity: string; unit: string; price: number | null }

export interface Draft {
  kind: InvoiceKind;
  customer: string; customerEmail: string; customerAddress: string;
  profileId: string;
  sender: Sender;
  lines: Line[];
  /** Ältere Anzahlungsentwürfe ohne Auftragsgrundlage: Die Positionen sind schon der Anzahlungsbetrag. */
  plainAdvance: boolean;
  advance: { mode: AdvanceMode; euro: number | null; percent: string; description: string };
  advanceIds: string[];
  date: string; serviceDate: string; dueDate: string;
  /** In so vielen Rechnungen wird bezahlt, eine je Monat ab dem Rechnungsdatum. 1: ganz gewöhnlich auf einmal. */
  parts: number;
  intro: string; note: string;
  /** Verweise, die das Formular nicht zeigt, aber beim Speichern erhalten muss. */
  links: Pick<StoredData, typeof links[number]>;
}

export const maxLines = 50;
let lineCount = 0;
export const newLine = (item: Partial<Item> = {}): Line => ({ key: 'zeile-' + ++lineCount, description: item.description ?? '', quantity: numberInput(item.quantity ?? 1), unit: item.unit ?? 'Stück', price: item.price || null });
export const lineItem = (line: Line): Item => ({ description: line.description.trim(), quantity: parseNumber(line.quantity) ?? 0, unit: line.unit.trim(), price: line.price ?? 0 });
export const isBlank = (line: Line) => !line.description.trim() && !line.price;

/** Vorschläge für Einleitung, Abschluss und Anzahlung je Marke und Rechnungsart. */
const suggestions = (brand: Brand | undefined, kind: InvoiceKind) => {
  const { intro, advance } = wordingOf(brand);
  return { intro: intro?.[kind] ?? brand?.invoiceIntro ?? '', note: brand?.invoiceClosing ?? '', advance };
};

/** Wechselt Marke oder Rechnungsart. Vorgeschlagene Texte ziehen mit, eigene Texte bleiben stehen. */
export function changeSetup(draft: Draft, change: Partial<Pick<Draft, 'kind' | 'profileId'>>, brands: readonly Brand[]): Draft {
  const next = { ...draft, ...change }, of = ({ profileId, kind }: Draft) => suggestions(brands.find(brand => brand.id === profileId), kind), before = of(draft), after = of(next);
  const swap = (text: string, key: keyof typeof before) => !text.trim() || text === before[key] ? after[key] : text;
  // Nur gewöhnliche Rechnungen lassen sich aufteilen.
  return changeParts({
    ...next, intro: swap(draft.intro, 'intro'), note: swap(draft.note, 'note'),
    advance: { ...draft.advance, description: swap(draft.advance.description, 'advance') }, plainAdvance: change.kind ? false : draft.plainAdvance
  }, next.kind === 'standard' ? next.parts : 1);
}

/** Neues Rechnungsdatum. Ein Zahlungsziel aus den Vorschlägen zieht mit, ein frei gewähltes Datum bleibt. */
export const paymentTerms = [0, 7, 14, 30] as const;
export function changeDate(draft: Draft, date: string): Draft {
  const term = draft.date && draft.dueDate ? daysBetween(draft.date, draft.dueDate) : null;
  return { ...draft, date, dueDate: date && paymentTerms.some(days => days === term) ? addDays(date, term!) : draft.dueDate };
}

/** Aufteilen auf mehrere Rechnungen: Die erste kommt am nächsten Monatsersten. Zurück auf eine Rechnung gilt wieder heute. */
export function changeParts(draft: Draft, parts: number): Draft {
  if (parts === draft.parts) return draft;
  const next = { ...draft, parts }, day = today();
  return parts > 1 && draft.parts > 1 ? next : changeDate(next, parts > 1 ? addMonths(day.slice(0, 8) + '01', 1) : day);
}

/** Formular aus gespeicherten Daten. `stored`: ein vorhandener Entwurf, sonst eine Vorlage für eine neue Rechnung. */
export function toDraft(data: StoredData, kind: InvoiceKind, sender: Partial<Sender>, stored: boolean): Draft {
  const basis = data.advanceBasis, day = today();
  return {
    kind, links: Object.fromEntries(links.filter(key => data[key]).map(key => [key, data[key]])),
    customer: data.customer ?? '', customerEmail: data.customerEmail ?? '', customerAddress: data.customerAddress ?? '',
    profileId: data.profileId ?? '',
    sender: senderOf(key => data[key] ?? sender[key] ?? ''),
    lines: (basis?.items ?? data.items ?? [{}]).map(newLine),
    plainAdvance: stored && kind === 'advance' && !basis,
    advance: {
      mode: basis?.mode ?? 'euro', euro: basis?.mode === 'euro' ? basis.value : null, percent: basis?.mode === 'percent' ? numberInput(basis.value) : '',
      description: basis ? data.items?.[0]?.description ?? '' : wordingOf(undefined).advance
    },
    advanceIds: data.advanceIds ?? [],
    date: data.date ?? day, serviceDate: data.serviceDate ?? day, dueDate: data.dueDate ?? addDays(data.date ?? day, 14), parts: 1,
    intro: data.intro ?? '', note: data.note ?? ''
  };
}

/** Inhalt einer vorhandenen Rechnung als Vorlage: ohne Nummer, Verweise und Verrechnung, mit heutigem Datum. */
export function copyOf(invoice: Invoice): { data: StoredData; kind: InvoiceKind } {
  const source = invoiceData(invoice) as StoredData, kept = ['customer', 'customerEmail', 'customerAddress', 'intro', 'note', 'profileId', 'items', 'advanceBasis', 'crmProjectId'] as const;
  return { data: Object.fromEntries(kept.filter(key => source[key] !== undefined).map(key => [key, source[key]])), kind: invoice.kind === 'cancellation' ? 'standard' : invoice.kind };
}

const usesBasis = (draft: Draft) => draft.kind === 'advance' && !draft.plainAdvance;
const advanceValue = (draft: Draft) => draft.advance.mode === 'euro' ? draft.advance.euro : parseNumber(draft.advance.percent);

export interface Sums {
  /** Summe der Positionen. */
  order: number;
  /** Betrag dieser Rechnung. */
  total: number;
  /** Nur bei Anzahlungen aus einem Auftrag, null solange kein gültiger Betrag gewählt ist. */
  advance: number | null;
  /** Abgezogene Anzahlungen einer Schlussrechnung. */
  credited: number;
  remaining: number;
}
export function sumsOf(draft: Draft, invoices: readonly Invoice[]): Sums {
  const order = itemsTotal(draft.lines.map(lineItem)), value = advanceValue(draft);
  const advance = usesBasis(draft) && value !== null && isValidAdvance(order, draft.advance.mode, value) ? advanceAmount(order, draft.advance.mode, value) : null;
  const chosen = draft.kind === 'final' ? draft.advanceIds.map(id => invoices.find(invoice => invoice.id === id)?.total ?? 0) : [];
  const total = usesBasis(draft) ? advance ?? 0 : order, remaining = remainingAfter(total, chosen);
  return { order, total, advance, credited: total - remaining, remaining };
}

/** Rechnungsdaten für Speichern und Vorschau. Die Marke setzt der Server ein. */
export function toData(draft: Draft): StoredData {
  const items = draft.lines.map(lineItem), value = advanceValue(draft);
  const data: StoredData = {
    ...draft.links,
    ...senderOf(key => draft.sender[key].trim()),
    customer: draft.customer.trim(), customerEmail: draft.customerEmail.trim(), customerAddress: draft.customerAddress.trim(),
    date: draft.date, serviceDate: draft.serviceDate, dueDate: draft.dueDate,
    intro: draft.intro.trim(), note: draft.note.trim(), profileId: draft.profileId,
    items, advanceIds: draft.kind === 'final' ? draft.advanceIds : []
  };
  if (usesBasis(draft) && value !== null) {
    const { mode } = draft.advance, total = itemsTotal(items), amount = advanceAmount(total, mode, value);
    data.advanceBasis = { items, mode, value, total, amount } as NonNullable<StoredData['advanceBasis']>;
    data.items = [{ description: draft.advance.description.trim(), quantity: 1, unit: 'Pauschale', price: amount }];
  }
  return data;
}

export type Problems = Record<string, string>;
/** Was vor dem Speichern noch fehlt, je Feld ein Satz. Reihenfolge wie im Formular. */
export function problemsOf(draft: Draft, sums: Sums): Problems {
  const problems: Problems = {};
  if (!draft.customer.trim()) problems.customer = 'Bitte den Empfänger eintragen.';
  if (draft.customerEmail.trim() && !isEmail(draft.customerEmail.trim())) problems.customerEmail = 'Bitte die E-Mail-Adresse prüfen.';
  for (const line of draft.lines) {
    const quantity = parseNumber(line.quantity);
    if (!line.description.trim()) problems[line.key + '-description'] = 'Bitte die Leistung beschreiben.';
    if (quantity === null || quantity <= 0 || quantity > 100000) problems[line.key + '-quantity'] = 'Bitte eine Menge wie 1 oder 1,5.';
    if (line.price === null ? draft.lines.length === 1 : line.price < 0 || line.price > 999999900) problems[line.key + '-price'] = 'Bitte den Preis prüfen.';
    else if (lineTotal(lineItem(line)) > 999999900) problems[line.key + '-price'] = 'Der Betrag ist zu hoch.';
  }
  if (!Object.keys(problems).some(key => key.startsWith('zeile-')) && sums.order <= 0) problems.total = 'Der Gesamtbetrag muss größer als 0 sein.';
  else if (draft.parts > 1 && sums.order < draft.parts) problems.total = 'Der Betrag ist zu klein für so viele Teilrechnungen.';
  if (usesBasis(draft)) {
    if (sums.advance === null) problems.advance = 'Bitte eine positive Anzahlung bis zum vollständigen Auftragspreis wählen.';
    if (!draft.advance.description.trim()) problems.advanceDescription = 'Bitte die Anzahlung beschreiben.';
  }
  if (sums.remaining < 0) problems.advanceIds = 'Die gewählten Anzahlungen sind höher als der Rechnungsbetrag.';
  if (!draft.date) problems.date = 'Bitte das Rechnungsdatum wählen.';
  if (!draft.serviceDate) problems.serviceDate = 'Bitte das Leistungsdatum wählen.';
  if (!draft.dueDate) problems.dueDate = 'Bitte wählen, bis wann bezahlt werden soll.';
  else if (draft.date && draft.dueDate < draft.date) problems.dueDate = 'Die Fälligkeit liegt vor dem Rechnungsdatum.';
  return problems;
}

/** Vollständig bezahlte Anzahlungen, die noch in keiner anderen ausgestellten Schlussrechnung stecken. Gewählte bleiben sichtbar. */
export function advanceChoices(invoices: readonly Invoice[], ownId: string | null, chosen: readonly string[], customer: string) {
  const used = new Set(invoices.filter(row => row.id !== ownId && row.number && row.kind === 'final' && row.status !== 'cancelled').flatMap(row => invoiceData(row).advanceIds ?? []));
  const mine = (row: Invoice) => invoiceData(row).customer.trim() === customer.trim();
  return invoices.filter(row => row.kind === 'advance')
    .map(invoice => ({ invoice, available: !!invoice.number && invoice.status !== 'cancelled' && invoice.direct_paid === invoice.total && !used.has(invoice.id) }))
    .filter(choice => choice.available || chosen.includes(choice.invoice.id))
    .sort((a, b) => Number(mine(b.invoice)) - Number(mine(a.invoice)));
}
