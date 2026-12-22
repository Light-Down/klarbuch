// Editor für Rechnungsentwürfe. Lädt alles Nötige, dann übernimmt das Formular (Form.tsx).
import { useEffect, useRef, useState } from 'react';
import { api, useApi, useRead } from '../../../api/client';
import type { Invoice } from '../../../api/types';
import { navigate } from '../../../lib/router';
import { Button, Callout, Empty, Link, Loaded, PageHead, Skeleton } from '../../../ui';
import { useBrands, type InvoiceKind } from './brands';
import { useCrm } from './CustomerPicker';
import { changeSetup, copyOf, toDraft, type Draft, type Sender, type StoredData } from './draft';
import { Form } from './Form';
import './editor.css';

const kinds: readonly string[] = ['standard', 'advance', 'final'];
const isDay = (day: string | undefined): day is string => /^\d{4}-\d{2}-\d{2}$/.test(day ?? '');

/**
 * Neue Rechnung (id null) oder Entwurf bearbeiten.
 * query: customer (Vorgangs-Id aus dem CRM), kind, copy (Rechnungs-Id als Vorlage), advance (Anzahlung, zu der die Schlussrechnung gehört).
 */
export default function Editor({ id, query }: { id: string | null; query: URLSearchParams }) {
  const advance = id ? null : query.get('advance');
  const title = id ? 'Rechnungsentwurf bearbeiten' : 'Neue Rechnung';
  if (advance) return <FromAdvance key={advance} advance={advance} title={title} />;
  if (id) return <Existing id={id} title={title} />;
  // Der Schlüssel enthält nur, was das Formular füllt: Ein anderer Reiter in der Adresse darf nichts zurücksetzen.
  return <Fresh key={[query.get('customer'), query.get('kind'), query.get('copy')].join('|')} title={title} query={query} />;
}

/**
 * Baut die Vorbelegung einmal, sobald alles geladen ist, und hält sie dann fest. Lädt danach etwas neu (auch nach einem
 * Fehler), bleibt das Formular mit den Eingaben stehen.
 */
function useOnce<T>(ready: boolean, make: () => T): T | null {
  const kept = useRef<{ value: T } | null>(null);
  if (ready && !kept.current) kept.current = { value: make() };
  return kept.current?.value ?? null;
}

/** Vorhandener Entwurf. */
function Existing({ id, title }: { id: string; title: string }) {
  const invoices = useRead('invoices'), brands = useBrands(), sender = useApi<Partial<Sender>>('sender');
  const invoice = invoices.data?.find(row => row.id === id), [searched, setSearched] = useState(false), missing = !!invoices.data && !invoice && !searched, { refetch } = invoices;
  // Gerade erst angelegt, die Liste im Zwischenspeicher kennt ihn noch nicht: einmal frisch nachsehen.
  useEffect(() => { if (missing) void refetch().finally(() => setSearched(true)); }, [missing, refetch]);
  const stored = invoice ? JSON.parse(invoice.data) as StoredData & { draftDeletedAt?: string } : null;
  const initial = useOnce(!!invoice && !invoice.number && !brands.isPending && !sender.isPending, () => toDraft(stored!, invoice!.kind as InvoiceKind, sender.data ?? {}, true));
  if (missing) return <><PageHead title={title} /><Skeleton lines={8} /></>;
  if (invoices.data === undefined) return <><PageHead title={title} /><Loaded query={invoices} lines={8}>{() => <Skeleton lines={8} />}</Loaded></>;
  if (!invoice) return <><PageHead title={title} /><Empty title="Diesen Entwurf gibt es nicht mehr."><Link to="invoices" kind="secondary">Zu den Rechnungen</Link></Empty></>;
  if (invoice.number) return <><PageHead title={invoice.number} /><Empty title="Diese Rechnung ist schon ausgestellt."><p>Ausgestellte Rechnungen bleiben unverändert. Für eine Korrektur stornierst du sie und erstellst einen Ersatz.</p><Link to={'invoices/' + id} kind="secondary">Rechnung öffnen</Link></Empty></>;
  if (stored?.draftDeletedAt) return <><PageHead title={title} /><Empty title="Dieser Entwurf liegt im Papierkorb."><p>Stelle ihn in der Rechnungsliste wieder her, dann kannst du ihn bearbeiten.</p><Link to="invoices" kind="secondary">Zu den Rechnungen</Link></Empty></>;
  return initial ? <Form title={title} invoice={invoice} initial={initial} /> : <><PageHead title={title} /><Skeleton lines={8} /></>;
}

/** Neue Rechnung, wahlweise mit Kunde aus dem CRM oder nach einer Vorlage. */
function Fresh({ title, query }: { title: string; query: URLSearchParams }) {
  const customer = query.get('customer'), copy = query.get('copy'), wanted = query.get('kind');
  const crm = useCrm(!!customer), invoices = useRead('invoices'), brands = useBrands(), sender = useApi<Partial<Sender>>('sender');
  const start = useOnce(!sender.isPending && !brands.isPending && !(customer && crm.isPending) && !(copy && invoices.isPending), () => {
    const kind = kinds.includes(wanted ?? '') ? wanted as InvoiceKind : null, profiles = brands.data?.profiles ?? [];
    const template = copy ? invoices.data?.find(row => row.id === copy) : undefined, project = customer ? crm.data?.projects.find(row => row.id === customer) : undefined;
    let notice: string | null = null, draft: Draft;
    if (copy && !template) notice = 'Die Vorlage wurde nicht gefunden. Du startest mit einer leeren Rechnung.';
    if (customer && !project) notice = 'Die Kundenakte konnte nicht geladen werden. Trage den Kunden bitte unten ein.';
    if (template) { const from = copyOf(template); draft = toDraft(from.data, kind ?? from.kind, sender.data ?? {}, false); }
    else draft = toDraft(project ? {
      crmProjectId: project.id, customer: project.name, customerEmail: project.email ?? '', customerAddress: project.address ?? '',
      ...(isDay(project.date) && { serviceDate: project.date }), profileId: profiles.find(brand => brand.invoiceDesign === 'matchmaker-v1')?.id ?? ''
    } : {}, kind ?? 'standard', sender.data ?? {}, false);
    return { draft: changeSetup(draft, {}, profiles), notice };
  });
  return start ? <Form title={title} invoice={null} initial={start.draft} notice={start.notice} /> : <><PageHead title={title} /><Skeleton lines={8} /></>;
}

/** Schlussrechnung zu einer bezahlten Anzahlung. Den Inhalt legt der Server fest, auch ob es schon einen Entwurf gibt. */
function FromAdvance({ advance, title }: { advance: string; title: string }) {
  const brands = useBrands(), sender = useApi<Partial<Sender>>('sender');
  const [data, setData] = useState<StoredData | null>(null), [problem, setProblem] = useState<string | null>(null), asked = useRef(false);
  const initial = useOnce(!!data && !brands.isPending && !sender.isPending, () => changeSetup(toDraft(data!, 'final', sender.data ?? {}, false), {}, brands.data?.profiles ?? []));
  const load = async () => {
    setProblem(null);
    try {
      const answer = await api<{ draft: Invoice | null; data?: StoredData }>('local/invoices/' + encodeURIComponent(advance) + '/final-draft', { body: {} });
      if (answer.draft) void navigate('invoices/' + answer.draft.id + (answer.draft.number ? '' : '/edit'), { replace: true, force: true });
      else setData(answer.data ?? {});
    } catch (error) { setProblem(error instanceof Error ? error.message : 'Das hat nicht geklappt.'); }
  };
  useEffect(() => { if (!asked.current) { asked.current = true; void load(); } }, []);
  if (problem) return <><PageHead title={title} /><Callout tone="bad"><p>{problem}</p><div className="actions"><Button onClick={() => void load()}>Erneut versuchen</Button><Link to="invoices" kind="ghost">Zu den Rechnungen</Link></div></Callout></>;
  return initial ? <Form title={title} invoice={null} initial={initial} notice="Bitte die restlichen Auftragsleistungen ergänzen." /> : <><PageHead title={title} /><Skeleton lines={8} /></>;
}
