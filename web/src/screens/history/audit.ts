// Lesbare Texte und Stände für die Historie. Die Tabellen sind unverändert aus workspace.js übernommen, der Test
// (tests/neu/historie.mjs) vergleicht sie mit der alten Ansicht. Ohne React und ohne eigene Importe.

export interface AuditItem { id: string; entity: string; entity_id: string; action: string; reason: string | null; created: string; has_before: 0 | 1; has_after: 0 | 1; subject: string | null }
export type Snapshot = Record<string, unknown>;
type Words = Record<string, string>;

const auditActionLabels: Words = {create:'Erfasst',correct:'Korrigiert',void:'Storniert',create_draft:'Entwurf erstellt',delete_draft:'Entwurf gelöscht',restore_draft:'Entwurf wiederhergestellt',edit_draft:'Entwurf bearbeitet',issue:'Rechnung ausgestellt',payment:'Zahlung',refund:'Rückzahlung',cancel:'Rechnung storniert',cancel_document:'Stornodokument',replacement_draft:'Ersatzentwurf',upload:'Beleg hochgeladen',update:'Einstellung geändert',save:'Gespeichert',asset_assignment:'Anlage zugeordnet',archive:'Anlage archiviert',payment_correction:'Zahlung korrigiert',void_error:'Fehlerhafte Zahlung storniert',void_payment_error:'Zahlungsbuchung storniert',receipt:'Zahlung erfasst',attach_stripe_evidence:'Stripe-Gebührennachweis angehängt',sent:'E-Mail versendet',failed:'Versand fehlgeschlagen',unknown:'Versandergebnis unklar',prepared:'Versand vorbereitet',queued:'Versand eingereiht',sending:'Versand gestartet',import:'Importiert',import_contract:'Vertrag übernommen',auto_send_blocked:'Automatischer Versand angehalten',auto_send_deposit:'Anzahlungsrechnung automatisch versendet',withdrawal:'Widerruf erfasst',historical_income:'Alte Einnahme nachgetragen',historical_receipt:'Alte Zahlung nachgetragen',historical_reconstruction:'Alte Rechnung nachgetragen',logo_render_fix:'Logo-Darstellung korrigiert',income_tax_update:'Steuerplanung geändert',payroll_import:'Gehaltsabrechnungen importiert'};
const auditEntityLabels: Words = {entry:'Buchung',invoice:'Rechnung',payment:'Zahlung',asset:'Anlage',document:'Beleg',settings:'Einstellung',delivery:'E-Mail-Versand',payment_link:'Zahlungslink',brand_profile:'Marke & E-Mail',mailbox:'Postfach',contract_sync:'Vertrag',online_sync:'Online-Abgleich',invoice_pdf_display:'Rechnungs-PDF',stripe:'Stripe'};
const auditSpecial: Words = {'payment_link:create':'Zahlungslink erstellt','brand_profile:save':'Marke gespeichert','mailbox:save':'Postfach gespeichert','mailbox:delete':'Postfach gelöscht','stripe:import':'Stripe-Zahlungen übernommen'};
const auditWords: Words = {invoice:'Rechnung',payment:'Zahlung',contract:'Vertrag',deletion:'Löschung',fee_evidence:'Gebührennachweis'};
const fieldLabels: Words = {description:'Beschreibung',name:'Bezeichnung',date:'Datum',serviceDate:'Leistungsdatum',dueDate:'Fällig am',type:'Art',classification:'Zuordnung',amount:'Betrag',total:'Gesamtbetrag',cost:'Anschaffungskosten',category:'Kategorie',note:'Notiz',number:'Rechnungsnummer',kind:'Art',status:'Status',customer:'Kunde',customerAddress:'Kundenanschrift',sender:'Absender',address:'Absenderanschrift',taxId:'Steuernummer / USt-IdNr.',file_name:'Beleg',business_percent:'Betrieblicher Anteil (%)',years:'Nutzungsdauer (Jahre)',method:'Behandlung',archived:'Storniert / archiviert',startYear:'Gründungsjahr',priorTurnover:'Vorjahresumsatz',estimatedTax:'Geschätzte Steuern',paidAdvances:'Steuervorauszahlungen',agreedAmount:'Vereinbarter Betrag',transferredAmount:'Abgeführter Betrag',to:'Empfänger',to2:'Zweiter Empfänger',subject:'Betreff',state:'Versandstatus',statusText:'Ergebnis',sentAt:'Gesendet am',error:'Hinweis',invoiceNumber:'Rechnungsnummer',reference:'Vertrag'};
const fieldWords: Words = {income:'Einnahme',expense:'Ausgabe',operating:'Betrieblich',asset:'Anlage',private:'Privat',draft:'Entwurf',open:'Offen',partial:'Teilbezahlt',paid:'Bezahlt',cancelled:'Storniert',standard:'Rechnung',advance:'Anzahlung',final:'Schlussrechnung',cancellation:'Stornorechnung',receipt:'Zahlung',refund:'Rückzahlung',linear:'Lineare Abschreibung',immediate:'Geprüfter Sofortabzug',pending:'Noch prüfen',sent:'Gesendet',failed:'Fehlgeschlagen',unknown:'Unklar · bitte im Postfach prüfen',prepared:'Vorbereitet',queued:'Eingereiht',sending:'Wird gesendet'};
const amountFields = ['amount','total','cost','priorTurnover','estimatedTax','paidAdvances','agreedAmount','transferredAmount'];
const dayFields = ['date', 'serviceDate', 'dueDate'];

const humanCode = (code: string) => { const text = String(code || '').replace(/[_-]+/g, ' ').trim(); return text ? text[0]!.toUpperCase() + text.slice(1) : 'Änderung'; };
export const auditAction = ({ entity, action }: Pick<AuditItem, 'entity' | 'action'>) => auditSpecial[entity + ':' + action] || auditActionLabels[action]
  || (action.startsWith('apply_') ? 'Online übernommen: ' + (auditWords[action.slice(6)] || humanCode(action.slice(6))) : humanCode(action));
export const auditEntity = (entity: string) => auditEntityLabels[entity] || humanCode(entity);
/** Wie wichtig eine Änderung ist: Storno und Löschung, Korrektur, Ausstellung und Versand. */
export const auditTone = (name: string): 'bad' | 'warn' | 'primary' | 'neutral' => /storn|lösch|widerruf/i.test(name) ? 'bad' : /korr|geändert|bearbeitet/i.test(name) ? 'warn' : /ausgestellt|bezahlt|versend/i.test(name) ? 'primary' : 'neutral';

/** Worum es geht. Technische Kennungen werden gekürzt, internal enthält dann die vollständige. */
export function auditSubject({ subject, entity_id }: Pick<AuditItem, 'subject' | 'entity_id'>): { name: string; internal: string | null } {
  const text = String(subject || entity_id || ''), plan = text.match(/^(tax|income-tax|payroll-evidence)[:/](\d{4})$/);
  const raw = plan ? ({ tax: 'Kleinunternehmer-Grenzen', 'income-tax': 'Steuerplanung', 'payroll-evidence': 'Gehaltsnachweise' } as Words)[plan[1]!] + ' ' + plan[2] : text === 'sender' ? 'Absender' : text.replace(/^month:(\d{4})-(\d{2})$/, 'Absprachen $2/$1');
  return /^[\w:.-]{20,}$/.test(raw) ? { name: 'Kennung ' + raw.replace(/^(stripe|payment|invpay|online)[-:_]/, '').slice(0, 8) + '…', internal: raw } : { name: raw, internal: null };
}

/** Auswahl in der Historie: welche Arten von Vorgängen gehören zusammen. */
export const auditGroups = {
  buchungen: { name: 'Buchungen', entities: ['entry'] },
  rechnungen: { name: 'Rechnungen', entities: ['invoice', 'payment', 'payment_link', 'invoice_pdf_display', 'stripe', 'contract_sync', 'online_sync'] },
  versand: { name: 'Versand', entities: ['delivery'] },
  anlagen: { name: 'Anlagen', entities: ['asset'] },
  belege: { name: 'Belege', entities: ['document'] },
  einstellungen: { name: 'Einstellungen', entities: ['settings', 'brand_profile', 'mailbox'] }
} as const;
export type AuditGroup = keyof typeof auditGroups;

export function auditMatches(item: AuditItem, group: AuditGroup | 'alle', search: string) {
  if (group !== 'alle' && !(auditGroups[group].entities as readonly string[]).includes(item.entity)) return false;
  const text = [auditAction(item), auditEntity(item.entity), auditSubject(item).name, item.subject, item.entity_id, item.reason].join(' ').toLowerCase();
  return search.toLowerCase().split(/\s+/).every(word => text.includes(word));
}

export interface SnapshotField { key: string; label: string; kind: 'money' | 'day' | 'text'; /** Cent bei money, Tag bei day, sonst fertiger Text. */ value: string | number }
export interface SnapshotItem { description: string; quantity: number; unit: string; price: number }

/** Bei Rechnungen und Vorlagen steckt ein Teil der Angaben als JSON in data. */
function unfold(value: Snapshot): Snapshot {
  if (!value.data) return value;
  try { return { ...JSON.parse(typeof value.data === 'string' ? value.data : JSON.stringify(value.data)) as Snapshot, ...value }; } catch { return value; }
}
/** Die beschrifteten Angaben eines gespeicherten Stands. */
export function snapshotFields(value: Snapshot | null): SnapshotField[] {
  if (!value) return [];
  const all = unfold(value);
  return Object.entries(fieldLabels).filter(([key]) => all[key] !== undefined && all[key] !== null && all[key] !== '').map(([key, label]) => {
    const raw = all[key];
    if (amountFields.includes(key)) return { key, label, kind: 'money', value: Number(raw) };
    if (key === 'archived') return { key, label, kind: 'text', value: raw ? 'Ja' : 'Nein' };
    if (dayFields.includes(key) && /^\d{4}-\d{2}-\d{2}$/.test(String(raw))) return { key, label, kind: 'day', value: String(raw) };
    return { key, label, kind: 'text', value: fieldWords[String(raw)] || String(raw) };
  });
}
export const snapshotItems = (value: Snapshot | null) => { const items = value && unfold(value).items; return Array.isArray(items) ? items as SnapshotItem[] : []; };
/** Hatte dieser Stand einen eigenen Originalbeleg? Rechnungs-PDFs gehören zur Rechnung. */
export const snapshotFile = (value: Snapshot | null) => typeof value?.file_key === 'string' && !!value.file_key && !value.file_key.startsWith('invoice:');

/** Vorher und Nachher nebeneinander. changed sagt, ob sich die Angabe unterscheidet. */
export function snapshotDiff(before: Snapshot | null, after: Snapshot | null) {
  const old = snapshotFields(before), now = snapshotFields(after);
  return Object.keys(fieldLabels).flatMap(key => {
    const a = old.find(field => field.key === key), b = now.find(field => field.key === key), any = b ?? a;
    return any ? [{ key, label: any.label, before: a ?? null, after: b ?? null, changed: a?.value !== b?.value }] : [];
  });
}
