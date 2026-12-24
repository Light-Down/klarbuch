// Kunden: Anfragen und Vorgänge, dazu die Verträge, Rechnungen und E-Mails, die zu ihnen gehören.
import fs from 'node:fs';
import { fail, json, now, uuid, validDate } from '../app/common.ts';
import { decorateInvoice } from '../invoices/invoices.ts';
import { settingsStore } from '../store/secrets.ts';
import { sha, type Row, type Store } from '../store/storage.ts';

type Source = 'manual' | 'whatsapp' | 'phone' | 'email' | 'website' | 'contract' | 'accounting';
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

  /** Alles auf einmal. Verträge und Rechnungen ohne Vorgang bekommen hier einen eigenen, der nicht gespeichert wird. */
  async function snapshot() {
    const projects = new Map<string, Project>(settings.list('crm/project/').map(({ key, ...project }) => [project.id, project]));
    const all = store.sqlite.prepare('SELECT * FROM invoices ORDER BY created DESC').all()
      .map(row => ({ ...row, details: JSON.parse(String(row.data)) }) as Row)
      .filter(row => !row.details.draftDeletedAt);
    const byId = new Map(all.map(row => [row.id, row]));
    const docs: Row[] = settings.list('contract-sync/contract/').filter(c => c.documentId && !c.skipped);
    function ensure(id: string, values: Omit<Project, 'id' | 'contactId' | 'updatedAt'>) {
      const project = projects.get(id) ?? { id, ...values, contactId: contactId(values.email, id), updatedAt: values.createdAt };
      projects.set(id, project);
      return project;
    }
    const contractList = docs.map((c): Contract => {
      const data = byId.get(c.invoiceId)?.details || {}, email: string = c.email || data.customerEmail || '';
      const possible = [...projects.values()].filter(p =>
        p.source !== 'accounting' && p.source !== 'contract' && isEmail(normalize(email)) && normalize(p.email) === normalize(email)
        && ['new', 'contacted', 'booked'].includes(p.stage));
      const assigned = settings.get('crm/contract/' + c.id)?.projectId, date = c.acceptedAt || c.importedAt;
      const project = projects.get(assigned) || ensure('contract-' + c.id, {
        name: c.customer || data.customer || c.reference,
        email,
        address: c.address || data.customerAddress || '',
        package: c.package || data.advanceBasis?.items?.[0]?.description || data.items?.[0]?.description || '',
        date: c.appointmentDate || data.serviceDate || '',
        source: 'contract',
        stage: c.withdrawn ? 'archived' : 'booked',
        createdAt: date,
      });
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
        assignmentOptions: assigned ? [] : possible.map(p => p.id),
      };
    });
    const contractProjects = new Map(contractList.map(c => [c.id, c.projectId]));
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
      const related = new Set([row.parent_id, data.sourceAdvanceId, ...(data.advanceIds || [])].flatMap(id => byId.get(id) ?? [])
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
        historical: !!historical,
      };
    }));
    const invoiceProjects = new Map(invoices.map(i => [i.id, i.projectId]));
    const events = settings.list('delivery/outbox/').filter(r => ['sent', 'failed', 'unknown'].includes(r.state)).map(r => ({
      projectId: r.contractId ? contractProjects.get(r.contractId) : invoiceProjects.get(r.invoiceId),
      date: r.sentAt || r.at,
      text: r.subject,
      state: r.state,
    }));
    const notes: Row[] = settings.list('crm/note/').map(({ key, ...note }) => note);
    const occupied = new Set([...contractList, ...invoices, ...notes].map(item => item.projectId));
    const visible = [...projects.values()].filter(p => !['contract', 'accounting'].includes(p.source) || occupied.has(p.id));
    return { projects: visible, contracts: contractList, invoices, notes, events, sync: contracts.status() };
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
  return { route, importLead, reconcileContracts };
}
