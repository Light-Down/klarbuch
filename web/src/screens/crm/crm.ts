// Regeln des CRM ohne React: Beträge je Kunde, Fälligkeiten, Gruppen, Links zum Antworten.
// Beträge sind ganze Cent, Tage 'JJJJ-MM-TT'. Der heutige Tag wird immer übergeben (day).
import { daysBetween } from '../../lib/format.ts';

export type Stage = 'new' | 'contacted' | 'booked' | 'completed' | 'archived';
export type Source = 'manual' | 'whatsapp' | 'phone' | 'email' | 'website' | 'offer' | 'contract' | 'accounting';
/** Ein Vorgang, z. B. ein Shooting. Mehrere Vorgänge mit derselben contactId sind ein Kunde. */
export interface Project {
  id: string; contactId: string; name: string; email?: string; phone?: string; address?: string; package?: string; message?: string;
  source: Source; stage: Stage; date?: string; nextDate?: string; nextStep?: string; createdAt: string; updatedAt: string;
}
export interface CrmInvoice {
  id: string; projectId: string; number: string | null; kind: 'standard' | 'advance' | 'final' | 'cancellation'; status: 'draft' | 'open' | 'partial' | 'paid' | 'cancelled';
  amount: number; remaining: number; paidAmount: number; directPaid: number; dueDate?: string; date?: string; serviceDate?: string; historical: boolean;
}
export interface Contract {
  id: string; projectId: string; reference: string; date: string; withdrawn: boolean; withdrawal: string; invoiceId: string; source: string; profileId: string; email: string;
  /** Vorgänge, denen der Vertrag noch zugeordnet werden kann. */
  assignmentOptions: string[];
}
export interface Note { id: string; projectId: string; text: string; date: string }
/** Was zu einem Vorgang passiert ist: Schritt auf der Website oder E-Mail. state nur bei E-Mails; auto: von Klarbuch selbst verschickt. */
export interface CrmEvent { projectId?: string; type: string; date: string; text: string; device: 'pc' | 'phone' | null; place?: 'home' | 'away' | null; state?: 'sent' | 'failed' | 'unknown'; auto?: boolean }
export interface Sync { enabled: boolean; leadsEnabled: boolean; running: boolean; error: string | null; lastSync: string | null }
export interface Crm { projects: Project[]; invoices: CrmInvoice[]; contracts: Contract[]; notes: Note[]; events: CrmEvent[];
  /** Gebuchte Shooting-Tage, auch künftige. Ohne Vertrag ist es der Leistungstag der Rechnung. */
  shootings: { projectId: string; day: string; contract: boolean }[]; sync: Sync }

export const stageNames: Record<Stage, string> = { new: 'Neu', contacted: 'In Kontakt', booked: 'Gebucht', completed: 'Abgeschlossen', archived: 'Archiviert' };
export const stages = Object.keys(stageNames) as Stage[];
export const sourceNames: Record<Source, string> = { manual: 'Manuell', whatsapp: 'WhatsApp', phone: 'Telefon', email: 'Direktmail', website: 'Matchmaker-Formular', offer: 'Matchmaker-Angebot', contract: 'Matchmaker-Vertrag', accounting: 'Buchhaltung' };
export const kindNames: Record<CrmInvoice['kind'], string> = { standard: 'Rechnung', advance: 'Anzahlung', final: 'Schlussrechnung', cancellation: 'Storno' };

export const isClosed = (project: Project) => project.stage === 'completed' || project.stage === 'archived';

/** Zählt als berechnet: ausgestellt, nicht storniert, kein Storno. */
export const isBilled = (invoice: CrmInvoice) => Boolean(invoice.number) && invoice.status !== 'cancelled' && invoice.status !== 'draft' && invoice.kind !== 'cancellation';
export const overdueDays = (invoice: CrmInvoice, day: string) => isBilled(invoice) && invoice.remaining > 0 && invoice.dueDate && invoice.dueDate < day ? daysBetween(invoice.dueDate, day) : 0;
export function totals(invoices: CrmInvoice[]) {
  const billed = invoices.filter(isBilled), sum = (value: (invoice: CrmInvoice) => number) => billed.reduce((all, invoice) => all + value(invoice), 0);
  return { billed: sum(invoice => invoice.amount), open: sum(invoice => invoice.remaining), paid: sum(invoice => invoice.amount - invoice.remaining) };
}

/** Wiedervorlage ist erreicht und der Vorgang läuft noch. */
export const isDue = (project: Project, day: string) => Boolean(project.nextDate) && project.nextDate! <= day && !isClosed(project);
export const isLead = (project: Project) => project.source !== 'contract' && project.source !== 'accounting';

export interface Customer {
  /** contactId der Vorgänge. */
  id: string; name: string; email: string; phone: string; address: string; stage: Stage; since: string; last: string;
  /** Zuletzt bewegter Vorgang zuerst. */
  projects: Project[]; invoices: CrmInvoice[]; billed: number; open: number; paid: number; late: boolean;
}

/** Letzte Bewegung je Vorgang: Änderung, Notiz oder E-Mail. */
export function lastActivity(crm: Crm): Map<string, string> {
  const last = new Map(crm.projects.map(project => [project.id, project.updatedAt || project.createdAt || '']));
  for (const { projectId, date } of [...crm.notes, ...crm.events]) if (projectId && last.has(projectId) && date > last.get(projectId)!) last.set(projectId, date);
  return last;
}

export function customers(crm: Crm, day: string): Customer[] {
  const last = lastActivity(crm), groups = new Map<string, Project[]>(), invoices = new Map<string, CrmInvoice[]>();
  const add = <T>(map: Map<string, T[]>, key: string, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  for (const project of crm.projects) add(groups, project.contactId, project);
  for (const invoice of crm.invoices) add(invoices, invoice.projectId, invoice);
  return [...groups].map(([id, list]) => {
    const projects = list.sort((a, b) => last.get(b.id)!.localeCompare(last.get(a.id)!)), own = projects.flatMap(project => invoices.get(project.id) ?? []);
    const value = (key: 'name' | 'email' | 'phone' | 'address') => projects.find(project => project[key])?.[key] ?? '';
    return {
      id, projects, invoices: own, name: value('name') || 'Ohne Namen', email: value('email'), phone: value('phone'), address: value('address'), stage: projects[0]!.stage,
      since: projects.map(project => project.createdAt).filter(Boolean).sort()[0] ?? '', last: last.get(projects[0]!.id)!,
      ...totals(own), late: own.some(invoice => overdueDays(invoice, day) > 0)
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
/** Findet den Kunden über seine Id oder über die Id eines Vorgangs. */
export const findCustomer = (list: Customer[], id: string) => list.find(customer => customer.id === id || customer.projects.some(project => project.id === id));

export const matches = (search: string, ...parts: (string | undefined)[]) => { const text = search.trim().toLowerCase(); return !text || parts.filter(Boolean).join(' ').toLowerCase().includes(text); };

export type LeadFilter = 'open' | 'all' | Stage;
export const inFilter = (project: Project, filter: LeadFilter) => filter === 'all' || (filter === 'open' ? !isClosed(project) : project.stage === filter);
export function leadGroups(leads: Project[], day: string): { title: string; leads: Project[] }[] {
  const rest = leads.filter(lead => !isDue(lead, day));
  return [
    { title: 'Wiedervorlage fällig', leads: leads.filter(lead => isDue(lead, day)) },
    { title: 'Neu', leads: rest.filter(lead => lead.stage === 'new') },
    { title: 'Laufend', leads: rest.filter(lead => lead.stage === 'contacted' || lead.stage === 'booked') },
    { title: 'Erledigt', leads: rest.filter(isClosed) }
  ].filter(group => group.leads.length);
}

export const initials = (name: string) => name.replace(/&|\bund\b/g, ' ').split(/\s+/).map(word => word[0] ?? '').filter(letter => /\p{L}/u.test(letter)).slice(0, 2).join('').toUpperCase() || '?';

/** Telefonnummer im internationalen Format ohne Plus. Nummern ohne Vorwahl gelten als deutsch. null, wenn es keine Nummer ist. */
export function internationalPhone(phone: string): string | null {
  const plain = phone.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  const digits = plain.startsWith('+') ? plain.slice(1) : plain.startsWith('00') ? plain.slice(2) : plain.startsWith('0') ? '49' + plain.slice(1) : plain;
  return /^\d{8,15}$/.test(digits) ? digits : null;
}
export type Channel = 'email' | 'phone' | 'whatsapp';
export interface Reply { channel: Channel; name: string; href: string }
/** Wege zum Antworten. Der Weg, über den die Anfrage kam, steht vorn. */
export function replies({ name, email, phone, package: wish, source }: { name: string; email?: string; phone?: string; package?: string; source?: Source }): Reply[] {
  const number = phone ? internationalPhone(phone) : null, hello = 'Hallo ' + (name.trim().split(/\s+/)[0] ?? '') + ',\n\n', list: Reply[] = [];
  if (email) list.push({ channel: 'email', name: 'E-Mail', href: 'mailto:' + encodeURIComponent(email).replace('%40', '@') + '?subject=' + encodeURIComponent(wish ? 'Deine Anfrage: ' + wish : 'Deine Anfrage') + '&body=' + encodeURIComponent(hello) });
  if (number) list.push({ channel: 'whatsapp', name: 'WhatsApp', href: 'https://wa.me/' + number + '?text=' + encodeURIComponent(hello) }, { channel: 'phone', name: 'Anrufen', href: 'tel:+' + number });
  return list.sort((a, b) => Number(b.channel === source) - Number(a.channel === source));
}

/** Was mit der Rechnung beim Widerruf passiert ist (server/crm/contract-sync.ts). */
export const withdrawalNotes: Record<string, { text: string; problem?: boolean }> = {
  cancelled: { text: 'Die Anzahlungsrechnung wurde automatisch storniert.' },
  already_cancelled: { text: 'Die Rechnung war schon storniert.' },
  draft_trashed: { text: 'Der Rechnungsentwurf liegt im Papierkorb.' },
  manual: { text: 'Die Rechnung war von Hand angelegt und wurde nicht automatisch geändert. Bitte prüfen.', problem: true },
  failed: { text: 'Die automatische Stornierung ist fehlgeschlagen. Bitte die Rechnung von Hand stornieren.', problem: true }
};
export type ContractFilter = 'all' | 'signed' | 'withdrawn' | 'assign';
export const contractFilters: Record<ContractFilter, { name: string; test: (contract: Contract) => boolean }> = {
  all: { name: 'Alle', test: () => true },
  signed: { name: 'Unterschrieben', test: contract => !contract.withdrawn },
  withdrawn: { name: 'Widerrufen', test: contract => contract.withdrawn },
  assign: { name: 'Zuordnen', test: contract => contract.assignmentOptions.length > 0 }
};
