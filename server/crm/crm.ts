// Kunden: Anfragen und Vorgänge, dazu die Verträge, Rechnungen und E-Mails, die zu ihnen gehören.
import fs from 'node:fs';
import { fail, json, now, today, uuid, validDate } from '../app/common.ts';
import { worklogs, type Device } from '../app/worklog.ts';
import { decorateInvoice } from '../invoices/invoices.ts';
import { settingsStore } from '../store/secrets.ts';
import { sha, type Row, type Store } from '../store/storage.ts';

type Source = 'manual' | 'whatsapp' | 'phone' | 'email' | 'website' | 'offer' | 'contract' | 'accounting';
interface Project {
  id: string;
  contactId: string;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  package?: string;
  message?: string;
  date?: string;
  source: Source;
  stage: string;
  createdAt: string;
  updatedAt: string;
}
interface Contract {
  id: string;
  projectId: string;
  reference: string;
  date: string;
  withdrawn: boolean;
  withdrawal: string;
  invoiceId: string;
  source: string;
  profileId: string;
  email: string;
  assignmentOptions: string[];
}
/**
 * Angebot oder Galerie von der Website mit allem, was damit passiert ist. Ohne Namen und E-Mail-Adresse, nur mit deren
 * Prüfsumme: Die Website löscht sie bei nicht unterschriebenen Angeboten, in den Sicherungen von Klarbuch blieben sie stehen.
 */
interface Activity {
  id: string;
  kind: 'offer' | 'gallery';
  contractId: string | null;
  reference: string | null;
  emailHash: string | null;
  shootingDate: string;
  events: { type: ActivityType; at: string; device: Device | null; place: Place | null }[];
  /** Gespeicherter Vorgang dazu. Bleibt, auch wenn die Prüfsumme gelöscht ist. */
  projectId?: string;
}
const activityNames = {
  inquiry: 'Anfrage eingegangen',
  approved: 'Angebot freigegeben',
  sent: 'Angebot per E-Mail verschickt',
  link_copied: 'Link zum Angebot kopiert',
  gallery_created: 'Galerie erstellt',
  photos_exported: 'Fotos exportiert',
  photos_uploaded: 'Fotos in die Galerie hochgeladen',
};
type ActivityType = keyof typeof activityNames;
/** Wo man beim Freigeben war, auf der Website beantwortet. null: nicht beantwortet. */
export type Place = 'home' | 'away';
/** Eintrag im Verlauf. type ist die Art von der Website oder 'mail'; auto: von Klarbuch selbst verschickt. */
export interface CrmEvent {
  projectId?: string | null;
  type: ActivityType | 'mail';
  date: string;
  text: string;
  device: Device | null;
  place?: Place | null;
  state?: string;
  auto?: boolean;
}
const activityKey = 'crm/activity/';
const stages = ['new', 'contacted', 'booked', 'completed', 'archived'];
const manualSources = ['manual', 'whatsapp', 'phone', 'email'];
const normalize = (email: unknown) => String(email || '').trim().toLowerCase();
const isEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const contactId = (email: unknown, fallback: string) =>
  isEmail(normalize(email)) ? 'email-' + sha(normalize(email)) : 'record-' + fallback;
function field(value: unknown, max: number, required = false) {
  if (typeof value !== 'string' || [...value].length > max || value.includes('\0') || (required && !value.trim()))
    fail('Bitte die Eingaben prüfen.');
  return value.trim();
}

/** Der unterschriebene Vertrag im Original, vor jeder Ausgabe gegen seine Prüfsumme geprüft. */
export function contractCopy(store: Store, id: string) {
  const record: Row | null = settingsStore(store).get('contract-sync/contract/' + id);
  if (!record?.documentId || record.skipped) fail('Vertrag nicht gefunden.', 404);
  const doc = store.sqlite.prepare("SELECT * FROM documents WHERE id=? AND kind='contract'").get(record.documentId) as Row | undefined;
  const file = doc && store.filePath(doc.file_key);
  if (!file || !fs.existsSync(file)) fail('Das Vertragsoriginal fehlt.', 404);
  const bytes = fs.readFileSync(file);
  if (bytes.subarray(0, 5).toString() !== '%PDF-' || (record.pdfHash && sha(bytes) !== record.pdfHash))
    fail('Das Vertragsoriginal konnte nicht geprüft werden.', 409);
  return { record, bytes, filename: doc.name as string, created: doc.created as string };
}

interface Options {
  store: Store;
  origin: string;
  delivery: { send(input: Row, expected: string): Promise<unknown>; previewContract(id: string, input: Row): Promise<unknown> };
  contracts: { sync(): Promise<unknown>; status(): unknown };
}
export function createCrm({ store, origin, delivery, contracts }: Options) {
  const settings = settingsStore(store);
  const saveProject = (project: Project) => settings.set('crm/project/' + project.id, project);

  function importLead(lead: Row) {
    if (!lead || !/^[a-f0-9]{64}$/.test(lead.id) || !Number.isSafeInteger(lead.seq) || lead.seq < 1
      || !Number.isFinite(Date.parse(lead.createdAt))) fail('Ungültige Website-Anfrage.');
    const id = 'website-' + lead.id;
    if (!settings.get('crm/project/' + id)) saveProject(readLead(lead, 'website', id, lead.createdAt));
  }
  function readLead(input: Row, source: Source, id: string, createdAt: string): Project {
    const email = normalize(field(input.email || '', 254)), name = field(input.name, 120, true);
    if (email && source !== 'website' && !isEmail(email)) fail('Bitte eine gültige E-Mail-Adresse eingeben.');
    return {
      id,
      contactId: contactId(email, id),
      name,
      email,
      phone: field(input.phone || '', 80),
      package: field(input.package || '', 120),
      message: field(input.message || '', 3000),
      source,
      stage: 'new',
      createdAt,
      updatedAt: createdAt,
    };
  }

  /** Angebot oder Galerie von der Website. Es kommt immer der ganze Stand, er ersetzt den vorigen. */
  function importActivity(v: Row) {
    const matches = (value: unknown, pattern: RegExp) => value == null || (typeof value === 'string' && pattern.test(value));
    if (!v || !['offer', 'gallery'].includes(v.kind) || typeof v.id !== 'string' || !/^[a-f0-9]{32}$/.test(v.id)
      || !matches(v.contractId, /^[a-f0-9]{32}$/) || !matches(v.reference, /^[\w-]{1,60}$/) || !matches(v.emailHash, /^[a-f0-9]{64}$/)
      || !matches(v.shootingDate, /^\d{4}-\d{2}-\d{2}$/) || !Array.isArray(v.events) || v.events.length > 100
      || !v.events.every((e: Row) => e && Number.isFinite(Date.parse(e.at)))) fail('Ungültiger Eintrag zu einem Angebot oder einer Galerie.');
    if (v.test) return;
    const key = activityKey + v.kind + '-' + v.id, old: Activity | null = settings.get(key), hash: string | null = v.emailHash ?? null;
    const activity: Activity = {
      id: v.id,
      kind: v.kind,
      contractId: v.contractId ?? null,
      reference: v.reference ?? null,
      emailHash: hash,
      shootingDate: v.shootingDate ?? '',
      // Arten, die Klarbuch noch nicht kennt, übergehen statt den Abgleich anzuhalten.
      events: v.events.filter((e: Row) => Object.hasOwn(activityNames, e.type)).map((e: Row) => ({
        type: e.type, at: new Date(e.at).toISOString(), device: e.device === 'pc' || e.device === 'phone' ? e.device : null,
        place: e.place === 'home' || e.place === 'away' ? e.place : null,
      })),
    };
    const saved: Project[] = settings.list('crm/project/').map(({ key: _, ...project }) => project as Project);
    const projectId = old?.projectId ?? matching(saved, { ...activity, emailHash: hash ?? old?.emailHash ?? null })?.id;
    settings.set(key, { ...activity, ...(projectId && { projectId }) });
    const own = saved.find(p => p.id === 'offer-' + v.id);
    if (own && !hash && !activity.contractId) saveProject({ ...own, contactId: 'record-' + own.id });
  }
  /** Der passende Vorgang derselben Person, der neueste zuerst: beim Angebot ein laufender, bei der Galerie am liebsten der vom selben Tag. */
  function matching(projects: Project[], { kind, emailHash, shootingDate }: Activity) {
    if (!emailHash) return undefined;
    const own = projects.filter(p => p.contactId === 'email-' + emailHash && p.source !== 'offer')
      .filter(p => kind === 'gallery' || (!['contract', 'accounting'].includes(p.source) && ['new', 'contacted', 'booked'].includes(p.stage)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return (kind === 'gallery' && own.find(p => shootingDate && p.date === shootingDate)) || own[0];
  }

  /** Alles auf einmal. Verträge und Rechnungen ohne Vorgang bekommen hier einen eigenen, der nicht gespeichert wird. */
  async function snapshot() {
    const projects = new Map<string, Project>(settings.list('crm/project/').map(({ key, ...project }) => [project.id, project]));
    const all = store.sqlite.prepare('SELECT * FROM invoices ORDER BY created DESC').all()
      .map(row => ({ ...row, details: JSON.parse(String(row.data)) }) as Row)
      .filter(row => !row.details.draftDeletedAt);
    const byId = new Map(all.map(row => [row.id, row]));
    const docs: Row[] = settings.list('contract-sync/contract/').filter(c => c.documentId && !c.skipped);
    function ensure(id: string, values: Omit<Project, 'id' | 'contactId' | 'updatedAt'> & { contactId?: string }) {
      const project = projects.get(id) ?? { id, contactId: contactId(values.email, id), updatedAt: values.createdAt, ...values };
      projects.set(id, project);
      return project;
    }
    const activities: Activity[] = settings.list(activityKey).map(({ key, ...activity }) => activity as Activity);
    const contractList = docs.map((c): Contract => {
      const data = byId.get(c.invoiceId)?.details || {}, email: string = c.email || data.customerEmail || '';
      const possible = [...projects.values()].filter(p =>
        p.source !== 'accounting' && p.source !== 'contract' && isEmail(normalize(email)) && normalize(p.email) === normalize(email)
        && ['new', 'contacted', 'booked'].includes(p.stage));
      const assigned = settings.get('crm/contract/' + c.id)?.projectId, date = c.acceptedAt || c.importedAt;
      const values = {
        name: c.customer || data.customer || c.reference,
        email,
        address: c.address || data.customerAddress || '',
        package: c.package || data.advanceBasis?.items?.[0]?.description || data.items?.[0]?.description || '',
        date: c.appointmentDate || data.serviceDate || '',
        stage: c.withdrawn ? 'archived' : 'booked',
      };
      // Wurde schon am Angebot etwas notiert, führt der unterschriebene Vertrag diesen Vorgang fort.
      const offer = activities.find(a => a.kind === 'offer' && (a.contractId === c.id || (a.reference && a.reference === c.reference)));
      const continued = assigned ? undefined : projects.get('offer-' + offer?.id);
      if (continued) {
        const open = ['new', 'contacted'].includes(continued.stage);
        projects.set(continued.id, { ...continued, ...values, stage: open ? values.stage : continued.stage, contactId: contactId(email, continued.id) });
      }
      const project = projects.get(assigned) || projects.get(continued?.id ?? '') || ensure('contract-' + c.id, { ...values, source: 'contract', createdAt: date });
      return {
        id: c.id,
        projectId: project.id,
        reference: c.reference,
        date,
        withdrawn: !!c.withdrawn,
        withdrawal: c.withdrawal?.action || '',
        invoiceId: c.invoiceId || '',
        source: c.source || 'website',
        profileId: data.profileId || '',
        email: email || project.email,
        assignmentOptions: assigned || continued ? [] : possible.map(p => p.id),
      };
    });
    const contractProjects = new Map(contractList.map(c => [c.id, c.projectId]));
    /** Erste Teilrechnung je Zahlungsplan: Alle Teile gehören zu ihrem Vorgang. */
    const firstParts = new Map(all.filter(row => row.details.plan?.index === 1 && !row.parent_id).map(row => [row.details.plan.id, row.id]));
    /** Vorgang einer Rechnung: von Hand zugeordnet, über ihren Vertrag, über verbundene Rechnungen, sonst ein eigener. */
    function invoiceProject(row: Row, seen = new Set<string>()): string | null {
      if (seen.has(row.id)) return null;
      seen.add(row.id);
      const data = row.details;
      for (const id of [settings.get('crm/invoice/' + row.id)?.projectId, data.crmProjectId]) if (projects.has(id)) return id;
      const contractId = docs.findLast(c => c.invoiceId === row.id)?.id || data.sourceContractId
        || contractList.findLast(c => c.reference === data.sourceContractNumber)?.id;
      const linked = contractProjects.get(contractId);
      if (linked) return linked;
      const related = new Set([row.parent_id, data.sourceAdvanceId, firstParts.get(data.plan?.id), ...(data.advanceIds || [])].flatMap(id => byId.get(id) ?? [])
        .map(parent => invoiceProject(parent, new Set(seen))).filter(id => id !== null));
      if (related.size === 1) return [...related][0];
      return ensure('invoice-' + row.id, {
        name: data.customer || row.number || 'Rechnungsentwurf',
        email: data.customerEmail || '',
        address: data.customerAddress || '',
        date: data.serviceDate,
        source: 'accounting',
        stage: 'booked',
        createdAt: row.created || data.date,
      }).id;
    }
    const invoices = await Promise.all(all.map(async raw => {
      const row: Row = await decorateInvoice(store.DB, raw), { dueDate, date, historical } = raw.details;
      return {
        id: row.id,
        projectId: invoiceProject(raw),
        number: row.number,
        kind: row.kind,
        status: row.status,
        amount: row.total,
        remaining: row.remaining,
        paidAmount: row.paid_amount,
        directPaid: row.direct_paid,
        dueDate,
        date,
        serviceDate: raw.details.serviceDate || '',
        historical: !!historical,
      };
    }));
    const invoiceProjects = new Map(invoices.map(i => [i.id, i.projectId]));
    // Gerät beim Versand laut Arbeitstag, wenn an dem Tag nur von einem Gerät verschickt wurde.
    const logs = worklogs(store), sentFrom = (at: string) => {
      const log = logs.get(today(new Date(at))), devices = (['pc', 'phone'] as const).filter(device => log?.[device]?.send);
      return devices.length === 1 ? devices[0] : null;
    };
    const automatic = new Set(docs.map(c => c.autoDelivery?.token).filter(Boolean));
    const events: CrmEvent[] = settings.list('delivery/outbox/').filter(r => ['sent', 'failed', 'unknown'].includes(r.state)).map(r => {
      const date: string = r.sentAt || r.at, auto = r.mode === 'payment-confirmation' || automatic.has(r.id);
      const projectId = r.contractId ? contractProjects.get(r.contractId) : invoiceProjects.get(r.invoiceId);
      return { projectId, type: 'mail', date, text: r.subject, state: r.state, auto, device: auto ? null : sentFrom(date) };
    });
    for (const activity of activities) {
      const project = activityProject(activity), day = (at: string) => today(new Date(at));
      // Die Antwort nach der Freigabe gilt auch für den Versand am selben Tag.
      const placeOn = (at: string) => activity.events.findLast(e => e.place && day(e.at) === day(at))?.place ?? null;
      for (const { type, at, device, place } of activity.events)
        // Eine Anfrage über das Formular steht schon als Anfang im Verlauf.
        if (type !== 'inquiry' || project?.source !== 'website')
          events.push({ projectId: project?.id, type, date: at, text: activityNames[type], device, place: place ?? placeOn(at) });
    }
    /** Vorgang eines Angebots oder einer Galerie: über den Vertrag, wie gespeichert, über die Person, sonst nur beim Angebot ein eigener. */
    function activityProject(a: Activity) {
      const contract = contractList.find(c => c.id === a.contractId || (a.reference && c.reference === a.reference)), id = 'offer-' + a.id;
      const found = projects.get(contract?.projectId ?? '') ?? projects.get(id) ?? projects.get(a.projectId ?? '') ?? matching([...projects.values()], a);
      if (found || a.kind === 'gallery') return found;
      const contact = a.emailHash ? 'email-' + a.emailHash : 'record-' + id;
      const times = a.events.map(event => event.at).sort(), fresh = Date.parse(times.at(-1) ?? '') > Date.now() - 44 * 864e5;
      const known = [...projects.values()].find(p => p.contactId === contact && p.source !== 'offer');
      return ensure(id, {
        name: known?.name || ['Angebot', a.reference].filter(Boolean).join(' '),
        email: known?.email || '',
        date: a.shootingDate,
        source: 'offer',
        // Nach 44 Tagen ohne Unterschrift löscht die Website die Kundendaten, das Angebot ist dann erledigt.
        stage: a.emailHash || fresh ? 'contacted' : 'archived',
        createdAt: times[0] ?? now(),
        contactId: contact,
      });
    }
    const notes: Row[] = settings.list('crm/note/').map(({ key, ...note }) => note);
    const occupied = new Set([...contractList, ...invoices, ...notes].map(item => item.projectId));
    const visible = [...projects.values()].filter(p => !['contract', 'accounting'].includes(p.source) || occupied.has(p.id));
    const shootings = visible.flatMap(project => shootingDays(project).map(day => ({
      projectId: project.id, day, contract: contractList.some(c => c.projectId === project.id && !c.withdrawn),
    })));
    /** Gebuchte Shooting-Tage: laut Schluss- oder Einzelrechnung, sonst laut Vertrag, sonst laut Anzahlung. Nie aus offenen Angeboten. */
    function shootingDays({ id, date }: Project) {
      const billed = invoices.filter(i => i.projectId === id && i.number && i.status !== 'cancelled' && i.serviceDate);
      const days = (kinds: string[]) => [...new Set(billed.filter(i => kinds.includes(i.kind)).map(i => i.serviceDate))];
      const done = days(['final', 'standard']);
      if (done.length) return done;
      // Ist die Rechnung zum Vertrag storniert und keine neue da, findet das Shooting nicht statt.
      const active = contractList.some(c => c.projectId === id && !c.withdrawn && byId.get(c.invoiceId)?.status !== 'cancelled');
      return date && active ? [date] : days(['advance']);
    }
    return { projects: visible, contracts: contractList, invoices, notes, events, shootings, sync: contracts.status() };
  }

  function attachContract(doc: Contract, project: Project, source: Project) {
    settings.set('crm/contract/' + doc.id, { projectId: project.id });
    saveProject({
      ...project,
      stage: doc.withdrawn ? 'archived' : 'booked',
      address: project.address || source.address,
      date: project.date || source.date,
      package: source.package || project.package,
      updatedAt: now(),
    });
  }
  /** Ordnet einen neuen Vertrag der Anfrage zu, wenn es genau eine passende gibt und sie nur zu diesem Vertrag passt. */
  async function reconcileContracts() {
    const state = await snapshot(), used = new Set<string>();
    for (const doc of state.contracts) {
      const own = state.projects.find(p => p.id === doc.projectId);
      if (own?.source !== 'contract') {
        used.add(doc.projectId);
        continue;
      }
      if (doc.withdrawn || doc.assignmentOptions.length !== 1) continue;
      const project = state.projects.find(p => p.id === doc.assignmentOptions[0])!;
      const competing = state.contracts.filter(c => !c.withdrawn && c.assignmentOptions.includes(project.id));
      if (used.has(project.id) || competing.length !== 1 || project.createdAt > doc.date || !['new', 'contacted'].includes(project.stage))
        continue;
      attachContract(doc, project, own);
      used.add(project.id);
    }
  }

  async function route(request: Request) {
    const url = new URL(request.url), prefix = '/api/local/crm', { method } = request;
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) return null;
    const action = url.pathname.slice(prefix.length);
    if (method === 'GET' && action === '') return json(await snapshot());
    const [, contractId, contractAction] = action.match(/^\/contracts\/([a-f0-9]{32})\/(pdf|preview)$/) ?? [];
    if (method === 'GET' && contractAction === 'pdf') {
      const { bytes, filename } = contractCopy(store, contractId);
      const show = url.searchParams.has('download') ? 'attachment' : 'inline';
      return new Response(bytes, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${show}; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
        },
      });
    }
    if (method !== 'POST' || request.headers.get('Origin') !== origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const input = await request.json() as Row;
    if (action === '/sync') return json(await contracts.sync());
    if (action === '/send') return json(await delivery.send(input, 'contract'));
    if (contractAction === 'preview') return json(await delivery.previewContract(contractId, input));
    if (action === '/leads') {
      if (!manualSources.includes(input.source)) fail('Bitte eine gültige Quelle wählen.');
      const project = readLead(input, input.source, uuid(), now());
      saveProject(project);
      return json(project, 201);
    }
    const state = await snapshot(), project = state.projects.find(p => p.id === input.projectId);
    if (!project) fail('Vorgang nicht gefunden.', 404);
    if (action === '/project') {
      if (!stages.includes(input.stage)) fail('Bitte einen gültigen Status wählen.');
      const nextDate = field(input.nextDate || '', 10);
      if (nextDate && !validDate(nextDate)) fail('Bitte ein gültiges Datum für die Wiedervorlage angeben.');
      const updated = { ...project, stage: input.stage, nextDate, nextStep: field(input.nextStep || '', 250), updatedAt: now() };
      saveProject(updated);
      return json(updated);
    }
    if (action === '/notes') {
      const note = { id: uuid(), projectId: project.id, text: field(input.text, 3000, true), date: now() };
      settings.set('crm/note/' + note.id, note);
      return json(note, 201);
    }
    if (action === '/assign-contract') {
      const doc = state.contracts.find(c => c.id === input.id);
      if (!doc || project.id === 'contract-' + doc.id) fail('Bitte einen anderen Vorgang auswählen.');
      const source = state.projects.find(p => p.id === doc.projectId);
      if (source?.contactId !== project.contactId) fail('Der Vertrag gehört zu einer anderen Kundenakte.');
      attachContract(doc, project, source);
      return json({ ok: true });
    }
    if (action === '/assign-invoice') {
      if (!state.invoices.some(i => i.id === input.id)) fail('Rechnung nicht gefunden.', 404);
      saveProject(project);
      settings.set('crm/invoice/' + input.id, { projectId: project.id });
      return json({ ok: true });
    }
    fail('CRM-Aktion nicht gefunden.', 404);
  }
  return { route, importLead, importActivity, reconcileContracts, snapshot };
}
