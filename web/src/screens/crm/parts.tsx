// Kleine Bausteine, die sich Leads, Kunden und Verträge teilen.
import { useState, type ReactNode } from 'react';
import { api, useAction } from '../../api/client';
import { date, dateShort, dateTime, daysBetween, today } from '../../lib/format';
import { plannedDay } from '../../lib/planned';
import { setQuery } from '../../lib/router';
import { Button, Callout, ScreenTabs, SearchField, Segment, Status, type Tone } from '../../ui';
import { initials, isDue, overdueDays, replies, sourceNames, stageNames, type CrmInvoice, type Project, type Source, type Stage, type Sync } from './crm';
import { useAnswered } from './data';
import './crm.css';

const paths = {
  website: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  whatsapp: <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z" />,
  phone: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />,
  email: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  manual: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>,
  offer: <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />,
  contract: <><path d="M6 2h9l5 5v15H6z" /><path d="M14 2v6h6" /><path d="M8 17c1.5-2 2.5 1 4-1s2 1 3.5 0" /></>,
  accounting: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="M4 19.5V21h16" /></>,
  next: <path d="m9 6 6 6-6 6" />, plus: <path d="M12 5v14M5 12h14" />
};
export const CrmIcon = ({ name }: { name: keyof typeof paths }) => <svg className="crm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;

export const Avatar = ({ name, late }: { name: string; late?: boolean }) => <span className={late ? 'ko-avatar crm-avatar-late' : 'ko-avatar'} aria-hidden="true">{initials(name)}</span>;

const stageTones: Record<Stage, Tone> = { new: 'primary', contacted: 'warn', booked: 'info', completed: 'ok', archived: 'neutral' };
export const StageStatus = ({ stage }: { stage: Stage }) => <Status tone={stageTones[stage]}>{stageNames[stage]}</Status>;
export const SourceTag = ({ source }: { source: Source }) => <span className="crm-source"><CrmIcon name={source} />{sourceNames[source] ?? 'Manuell'}</span>;

export function followUpText(project: Project, day = today()) {
  if (!project.nextDate) return '';
  if (project.nextDate === day) return 'Wiedervorlage heute';
  return isDue(project, day) ? 'Wiedervorlage seit ' + dateShort(project.nextDate) : 'Wiedervorlage ' + date(project.nextDate);
}

const inBerlin = (iso: string) => iso.length === 10 ? iso : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
/** Zeitpunkt aus der Datenbank als Tag in Deutschland, z. B. „22.12.2026“. */
export const dayOf = (iso: string) => iso ? date(inBerlin(iso)) : '';
export function ago(iso: string) {
  if (!iso) return '';
  const days = daysBetween(inBerlin(iso), today());
  return days <= 0 ? 'heute' : days === 1 ? 'gestern' : days < 7 ? 'vor ' + days + ' Tagen' : dayOf(iso);
}

export function InvoiceStatus({ invoice, prefix = '' }: { invoice: CrmInvoice; prefix?: string }) {
  const late = overdueDays(invoice, today());
  const [tone, text]: [Tone, string] = !invoice.number ? ['neutral', plannedDay(invoice, invoice, today()) ? 'geplant' : 'Entwurf'] : invoice.status === 'cancelled' ? ['neutral', 'storniert'] : invoice.kind === 'cancellation' ? ['neutral', 'Storno']
    : late ? ['bad', 'überfällig seit ' + late + (late === 1 ? ' Tag' : ' Tagen')] : invoice.remaining > 0 ? ['warn', invoice.paidAmount > 0 ? 'teilbezahlt' : 'offen'] : ['ok', 'bezahlt'];
  return <Status tone={tone}>{prefix ? prefix + ' ' + text : text[0]!.toUpperCase() + text.slice(1)}</Status>;
}

type Person = Parameters<typeof replies>[0];
/** Antippbare Wege zum Antworten. project: neue Anfrage, die danach auf „In Kontakt“ gesetzt werden kann. compact zeigt nur den besten Weg. */
export function ReplyLinks({ person, project, compact }: { person: Person; project?: Project | undefined; compact?: boolean }) {
  const answered = useAnswered(), list = replies(person);
  return <>{(compact ? list.slice(0, 1) : list).map(reply => (
    <a key={reply.channel} className={'ko-btn ko-btn--secondary' + (compact ? ' crm-reply' : '')} href={reply.href} {...(reply.channel === 'whatsapp' && { target: '_blank', rel: 'noopener' })}
      aria-label={compact ? person.name + ' antworten: ' + reply.name : undefined} onClick={() => { if (project) void answered(project); }}>
      <CrmIcon name={reply.channel} /><span>{compact ? 'Antworten' : reply.name}</span>
    </a>
  ))}</>;
}

const areas = [['leads', 'Leads'], ['customers', 'Kunden'], ['contracts', 'Verträge']] as const;
/** Wechsel zwischen den drei Bereichen am Handy. */
export const CrmTabs = ({ current }: { current: (typeof areas)[number][0] }) => <ScreenTabs label="CRM" current={current} tabs={areas.map(([id, name]) => ({ id, name, to: 'crm/' + id }))} />;

interface FilterBarProps<T extends string> { label: string; param: string; standard: T; value: T; filters: (readonly [value: T, name: string, count: number])[]; placeholder: string; search: string }
/** Filter mit Anzahl und Suche über einer Liste. Beides steht in der Adresse, die Voreinstellung (standard) nicht. */
export const FilterBar = <T extends string>({ label, param, standard, value, filters, placeholder, search }: FilterBarProps<T>) => (
  <div className="filter-bar">
    <Segment label={label === 'Leads' ? 'Status' : label + ' filtern'} value={value} onValue={next => setQuery({ [param]: next === standard ? null : next })}
      options={filters.map(([key, name, count]) => [key, <>{name} <span className="ko-count">{count}</span></>] as const)} />
    <SearchField label={label + ' suchen'} placeholder={placeholder} value={search} onValue={q => setQuery({ q })} />
  </div>
);
/** Adresse der Akte zu einem Kunden oder Vorgang. Filter und Suche der Liste bleiben für den Rückweg stehen. */
export const fileLink = (screen: string, query: URLSearchParams, id?: string) => {
  const next = new URLSearchParams([...query].filter(([key]) => key !== 'id'));
  if (id) next.set('id', id);
  return screen + (next.size ? '?' + next : '');
};

/** Angaben als Liste: [Name, Wert, Klasse]. Zeilen ohne Wert entfallen. */
export const Details = ({ rows }: { rows: [name: string, value: ReactNode, className?: string][] }) => (
  <dl className="crm-details">{rows.map(([name, value, className]) => value && <div key={name}><dt>{name}</dt><dd className={className}>{value}</dd></div>)}</dl>
);

/** Stand des Abgleichs mit der Website. off: Hinweis, wenn er in dieser Umgebung nicht läuft. */
export function SyncState({ sync, off }: { sync: Sync; off: string }) {
  const run = useAction(async () => {
    const result = await api<{ ok?: boolean; skipped?: boolean; imported?: number; error?: string | null }>('local/crm/sync', { body: {} });
    if (result.error) throw Error(result.error);
    return result;
  }, { success: result => result.skipped ? 'Der Abgleich läuft gerade schon.' : result.imported ? (result.imported === 1 ? 'Ein neuer Vertrag übernommen.' : result.imported + ' neue Verträge übernommen.') : 'Abgeglichen. Alles ist aktuell.' });
  if (!sync.enabled) return <Callout>{off}</Callout>;
  const busy = run.busy || sync.running;
  return (
    <>
      {sync.error && <Callout tone="warn"><p>{sync.error}</p></Callout>}
      <div className="crm-sync"><span role="status">{busy ? 'Abgleich mit der Website läuft …' : sync.lastSync ? 'Website abgeglichen ' + (ago(sync.lastSync) === 'heute' ? 'heute um ' + dateTime(sync.lastSync).split(', ').pop() : dateTime(sync.lastSync)) : 'Noch nicht mit der Website abgeglichen'}{!sync.leadsEnabled && ' · Anfragen aus'}</span>
        <Button small busy={busy} onClick={() => void run.run()}>Jetzt abgleichen</Button></div>
    </>
  );
}

/** Zeigt lange Listen stückweise. */
export function Pieces<T>({ items, size = 50, children }: { items: T[]; size?: number; children: (shown: T[]) => ReactNode }) {
  const [count, setCount] = useState(size), rest = items.length - count;
  return <>{children(items.slice(0, count))}{rest > 0 && <div className="crm-more"><Button onClick={() => setCount(count + size)}>Mehr anzeigen ({rest})</Button></div>}</>;
}
