// Der Entwurf, wie ihn das Formular hält, und seine Übersetzung in die gespeicherten Rechnungsdaten und zurück.
import { invoiceData } from '../../../api/client.ts';
import type { Invoice } from '../../../api/types.ts';
import { addDays, daysBetween, today } from '../../../lib/format.ts';
import type { Brand, InvoiceKind } from './brands.ts';
import { advanceAmount, isValidAdvance, itemsTotal, lineTotal, numberInput, parseNumber, remainingAfter, type AdvanceMode, type Item } from './calc.ts';

export interface Sender { sender: string; address: string; taxId: string; iban: string; email: string }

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
  intro: string; note: string;
  /** Verweise, die das Formular nicht zeigt, aber beim Speichern erhalten muss. */
  links: Pick<StoredData, 'sourceAdvanceId' | 'crmProjectId' | 'originalNumber' | 'correctionReason' | 'sourceContractId' | 'sourceContractNumber'>;
}

export const maxLines = 50;
let lineCount = 0;
export const newLine = (item: Partial<Item> = {}): Line => ({ key: 'zeile-' + ++lineCount, description: item.description ?? '', quantity: numberInput(item.quantity ?? 1), unit: item.unit ?? 'Stück', price: item.price || null });
export const lineItem = (line: Line): Item => ({ description: line.description.trim(), quantity: parseNumber(line.quantity) ?? 0, unit: line.unit.trim(), price: line.price ?? 0 });
export const isBlank = (line: Line) => !line.description.trim() && !line.price;

export const advanceText = (brand: Brand | undefined) => brand?.invoiceDesign === 'true-love-v1' ? 'Anzahlung für die vereinbarte Hochzeitsbegleitung' : brand?.invoiceDesign === 'olenberg-media-v1' ? 'Anzahlung für den vereinbarten Auftrag' : 'Anzahlung für den vereinbarten Foto-Walk';

/** Vorschläge für Einleitung und Abschluss je Marke und Rechnungsart. */
export function textDefaults(brand: Brand | undefined, kind: InvoiceKind): { intro: string; note: string } {
  const wedding = brand?.invoiceDesign === 'true-love-v1', editorial = wedding || brand?.invoiceDesign === 'matchmaker-v1';
  let intro = brand?.invoiceIntro ?? '';
  if (editorial && kind === 'advance') intro = wedding ? 'Vielen Dank für euer Vertrauen. Wie vereinbart berechne ich euch folgende Anzahlung für eure Hochzeitsbegleitung.' : 'Vielen Dank für deine Buchung. Wie vereinbart berechne ich dir folgende Anzahlung.';
  if (editorial && kind === 'final') intro = wedding ? 'Vielen Dank für euer Vertrauen. Hier findet ihr die Abrechnung eurer Hochzeitsbegleitung. Eure bereits bezahlte Anzahlung wird unten berücksichtigt.' : 'Vielen Dank für dein Vertrauen. Hier findest du die Abrechnung der vereinbarten Leistungen. Bereits bezahlte Anzahlungen werden unten berücksichtigt.';
  if (brand?.invoiceDesign === 'olenberg-media-v1' && kind === 'advance') intro = 'Guten Tag,\nvielen Dank für Ihren Auftrag. Wie vereinbart berechne ich vorab eine Anzahlung.';
  if (brand?.invoiceDesign === 'olenberg-media-v1' && kind === 'final') intro = 'Guten Tag,\nhier ist die Abrechnung des gesamten Auftrags. Ihre bezahlte Anzahlung ist unten abgezogen.';
  return { intro, note: brand?.invoiceClosing ?? '' };
}

/** Wechselt Marke oder Rechnungsart. Vorgeschlagene Texte ziehen mit, eigene Texte bleiben stehen. */
export function changeSetup(draft: Draft, change: Partial<Pick<Draft, 'kind' | 'profileId'>>, brands: readonly Brand[]): Draft {
  const brandOf = (id: string) => brands.find(brand => brand.id === id);
  const next = { ...draft, ...change }, before = textDefaults(brandOf(draft.profileId), draft.kind), after = textDefaults(brandOf(next.profileId), next.kind);
  const swap = (text: string, old: string, fresh: string) => !text.trim() || text === old ? fresh : text;
  return {
    ...next,
    intro: swap(draft.intro, before.intro, after.intro), note: swap(draft.note, before.note, after.note),
    advance: { ...draft.advance, description: swap(draft.advance.description, advanceText(brandOf(draft.profileId)), advanceText(brandOf(next.profileId))) },
    plainAdvance: change.kind ? false : draft.plainAdvance
  };
}

/** Neues Rechnungsdatum. Ein Zahlungsziel aus den Vorschlägen zieht mit, ein frei gewähltes Datum bleibt. */
export const paymentTerms = [0, 7, 14, 30] as const;
export function changeDate(draft: Draft, date: string): Draft {
  const term = draft.date && draft.dueDate ? daysBetween(draft.date, draft.dueDate) : null;
  return { ...draft, date, dueDate: date && paymentTerms.some(days => days === term) ? addDays(date, term!) : draft.dueDate };
}

/** Formular aus gespeicherten Daten. `stored`: ein vorhandener Entwurf, sonst eine Vorlage für eine neue Rechnung. */
export function toDraft(data: StoredData, kind: InvoiceKind, sender: Partial<Sender>, stored: boolean): Draft {
  const basis = data.advanceBasis, day = today(), text = (key: keyof Sender) => data[key] ?? sender[key] ?? '';
  const links: Draft['links'] = {};
  for (const key of ['sourceAdvanceId', 'crmProjectId', 'originalNumber', 'correctionReason', 'sourceContractId', 'sourceContractNumber'] as const) if (data[key]) links[key] = data[key];
  return {
    kind, links,
    customer: data.customer ?? '', customerEmail: data.customerEmail ?? '', customerAddress: data.customerAddress ?? '',
    profileId: data.profileId ?? '',
    sender: { sender: text('sender'), address: text('address'), taxId: text('taxId'), iban: text('iban'), email: text('email') },
    lines: (basis?.items ?? data.items ?? [{}]).map(newLine),
    plainAdvance: stored && kind === 'advance' && !basis,
    advance: {
      mode: basis?.mode ?? 'euro', euro: basis?.mode === 'euro' ? basis.value : null, percent: basis?.mode === 'percent' ? numberInput(basis.value) : '',
      description: basis ? data.items?.[0]?.description ?? '' : advanceText(undefined)
    },
    advanceIds: data.advanceIds ?? [],
    date: data.date ?? day, serviceDate: data.serviceDate ?? day, dueDate: data.dueDate ?? addDays(data.date ?? day, 14),
    intro: data.intro ?? '', note: data.note ?? ''
  };
}

/** Inhalt einer vorhandenen Rechnung als Vorlage: ohne Nummer, Verweise und Verrechnung, mit heutigem Datum. */
export function copyOf(invoice: Invoice): { data: StoredData; kind: InvoiceKind } {
  const source = invoiceData(invoice) as StoredData, { customer, customerEmail, customerAddress, intro, note, profileId, items, advanceBasis, crmProjectId } = source;
  const picked = { customer, customerEmail, customerAddress, intro, note, profileId, items, advanceBasis, crmProjectId };
  const data = Object.fromEntries(Object.entries(picked).filter(([, value]) => value !== undefined)) as StoredData;
  return { data, kind: invoice.kind === 'cancellation' ? 'standard' : invoice.kind };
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
  const items = draft.lines.map(lineItem), trimmed = (text: string) => text.trim(), value = advanceValue(draft);
  const data: StoredData = {
    ...draft.links,
    sender: trimmed(draft.sender.sender), address: trimmed(draft.sender.address), taxId: trimmed(draft.sender.taxId), iban: trimmed(draft.sender.iban), email: trimmed(draft.sender.email),
    customer: trimmed(draft.customer), customerEmail: trimmed(draft.customerEmail), customerAddress: trimmed(draft.customerAddress),
    date: draft.date, serviceDate: draft.serviceDate, dueDate: draft.dueDate,
    intro: trimmed(draft.intro), note: trimmed(draft.note), profileId: draft.profileId,
    items, advanceIds: draft.kind === 'final' ? draft.advanceIds : []
  };
  if (usesBasis(draft) && value !== null) {
    const { mode } = draft.advance, total = itemsTotal(items), amount = advanceAmount(total, mode, value);
    data.advanceBasis = { items, mode, value, total, amount } as NonNullable<StoredData['advanceBasis']>;
    data.items = [{ description: trimmed(draft.advance.description), quantity: 1, unit: 'Pauschale', price: amount }];
  }
  return data;
}

export type Problems = Record<string, string>;
const isEmail = (text: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text);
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
