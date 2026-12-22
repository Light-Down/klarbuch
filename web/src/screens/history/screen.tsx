// Historie: jede Änderung mit Zeit, Grund und Vorher/Nachher. history?art=rechnungen&q=…
import { keepPreviousData } from '@tanstack/react-query';
import { useDeferredValue, useMemo, useState } from 'react';
import type { ScreenProps } from '..';
import { useApi } from '../../api/client';
import { date, euro, plural } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Card, Empty, Loaded, PageHead, SearchField, Segment } from '../../ui';
import { auditAction, auditEntity, auditGroups, auditMatches, auditSubject, auditTone, snapshotDiff, snapshotFile, snapshotItems, type AuditGroup, type AuditItem, type Snapshot, type SnapshotField } from './audit';
import './history.css';

const step = 50, firstLoad = 200, berlin = 'Europe/Berlin';
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { timeZone: berlin, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { timeZone: berlin, hour: '2-digit', minute: '2-digit' });
const isGroup = (text: string | null): text is AuditGroup => !!text && Object.hasOwn(auditGroups, text);

export default function History({ query }: ScreenProps) {
  const art = query.get('art'), group = isGroup(art) ? art : 'alle', search = query.get('q') ?? '', wanted = useDeferredValue(search.trim());
  const [limit, setLimit] = useState(step), filtered = group !== 'alle' || !!wanted;
  // Erst die neuesten 200. Der Rest kommt nur, wenn gesucht, gefiltert oder weitergeblättert wird.
  const complete = filtered || limit > firstLoad;
  const audit = useApi<AuditItem[]>(complete ? 'audit' : 'audit?limit=' + (firstLoad + 1), { placeholderData: keepPreviousData });
  const found = useMemo(() => (audit.data ?? []).filter(item => auditMatches(item, group, wanted)), [audit.data, group, wanted]);
  const days = useMemo(() => {
    const out: { day: string; items: AuditItem[] }[] = [];
    for (const item of found.slice(0, limit)) { const day = dayOf(item.created), last = out.at(-1); if (last?.day === day) last.items.push(item); else out.push({ day, items: [item] }); }
    return out;
  }, [found, limit]);
  const change = (next: Record<string, string | null>) => { setLimit(step); setQuery(next); };
  return <>
    <PageHead title="Historie" lead="Jede Änderung mit Zeit, Grund und vorherigem Stand." more={[{ name: 'Jahresübersicht', to: 'report', kind: 'ghost' }, { name: 'Aktualisieren', busy: audit.isFetching, onSelect: () => void audit.refetch() }]} />
    <div className="stack">
      <div className="filter-bar">
        <Segment label="Art der Änderung" value={group} onValue={value => change({ art: value === 'alle' ? null : value })} options={[['alle', 'Alle'], ...Object.entries(auditGroups).map(([key, item]) => [key as AuditGroup, item.name] as const)]} />
        <SearchField label="Historie durchsuchen" placeholder="Name, Nummer oder Grund …" value={search} onValue={value => change({ q: value })} />
      </div>
      <Loaded query={audit} lines={8}>{all => !all.length ? <Card><Empty title="Noch keine Änderungen"><p>Sobald du etwas erfasst oder korrigierst, steht es hier.</p></Empty></Card>
        : audit.isPlaceholderData ? <p className="ko-muted" role="status">Ältere Einträge werden geladen …</p>
        : !found.length ? <Card><Empty title="Nichts gefunden"><Button small onClick={() => change({ q: null, art: null })}>Filter zurücksetzen</Button></Empty></Card>
        : <>
          {filtered && <p className="ko-muted" role="status">{plural(found.length, 'Eintrag', 'Einträge')} gefunden</p>}
          {days.map(({ day, items }) => <section key={day}><h2 className="history-day">{day}</h2><Card flush><ul className="history-list">{items.map(item => <Entry key={item.id} item={item} />)}</ul></Card></section>)}
          {limit >= found.length && !filtered && <p className="ko-subtle">Änderungen vor Einführung der Historie lassen sich nicht nachträglich herstellen.</p>}
          {limit < found.length && <div className="history-more"><Button onClick={() => setLimit(limit + step)}>Mehr anzeigen</Button></div>}
        </>}</Loaded>
    </div>
  </>;
}

function Entry({ item }: { item: AuditItem }) {
  const [open, setOpen] = useState(false), name = auditAction(item), subject = auditSubject(item);
  return (
    <li className={'history-item history-' + auditTone(name)}>
      <button type="button" className="history-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="history-pin" aria-hidden="true" />
        <span className="history-text"><span><strong>{name}</strong> · {auditEntity(item.entity)}</span>
          {subject.name && <span className="history-subject">{subject.name}</span>}
          {item.reason && <span className="history-reason">„{item.reason}“</span>}</span>
        <time className="history-time num" dateTime={item.created}>{timeOf(item.created)}</time>
      </button>
      {open && <div className="history-detail">
        {subject.internal && <p className="ko-subtle history-id">Interne Kennung: {subject.internal}</p>}
        <Detail item={item} />
      </div>}
    </li>
  );
}

const show = (field: SnapshotField) => field.kind === 'money' ? euro(Number(field.value)) : field.kind === 'day' ? date(String(field.value)) : String(field.value);
const parse = (text: string | null) => text ? JSON.parse(text) as Snapshot : null;

function Detail({ item }: { item: AuditItem }) {
  const detail = useApi<AuditItem & { before_json: string | null; after_json: string | null }>('audit/' + encodeURIComponent(item.id), { staleTime: Infinity }), [all, setAll] = useState(false);
  return <Loaded query={detail} lines={2}>{data => {
    const before = parse(data.before_json), after = parse(data.after_json), both = !!before && !!after, rows = snapshotDiff(before, after), changed = rows.filter(row => row.changed);
    const shown = both && !all ? changed : rows, itemsBefore = snapshotItems(before), itemsAfter = snapshotItems(after), itemsChanged = JSON.stringify(itemsBefore) !== JSON.stringify(itemsAfter);
    const files = ([['before', before, 'Früheren Beleg öffnen'], ['after', after, 'Beleg öffnen']] as const).filter(([, value]) => snapshotFile(value));
    return <>
      {!rows.length ? <p>Erfassung dokumentiert.</p> : <>
        {!both && <h3>{before ? 'Letzter Stand' : 'Neu erfasst'}</h3>}
        {both && !shown.length && !itemsChanged && <p className="ko-muted">Keine sichtbare Angabe hat sich geändert.</p>}
        {shown.length > 0 && <dl className="history-fields">{both && <div className="history-columns" aria-hidden="true"><span /><span>Vorher</span><span>Nachher</span></div>}
          {shown.map(row => <div key={row.key} className={both ? 'history-pair' : undefined}><dt>{row.label}</dt>
            {both ? row.changed ? <><dd className="history-old"><span className="visually-hidden">Vorher: </span>{row.before ? show(row.before) : 'Leer'}</dd><dd className="history-new"><span className="visually-hidden">Nachher: </span>{row.after ? show(row.after) : 'Leer'}</dd></> : <dd className="history-same">{show(row.after!)}</dd>
              : <dd>{show((row.after ?? row.before)!)}</dd>}</div>)}</dl>}
      </>}
      {both ? (itemsChanged || all) && <><Items title="Positionen vorher" items={itemsBefore} /><Items title="Positionen nachher" items={itemsAfter} /></> : <Items title="Positionen" items={before ? itemsBefore : itemsAfter} />}
      <div className="actions">
        {both && rows.length > changed.length && <Button small kind="ghost" onClick={() => setAll(!all)}>{all ? 'Nur Änderungen anzeigen' : 'Alle Angaben anzeigen'}</Button>}
        {files.map(([side, , text]) => <a key={side} className="ko-btn ko-btn--secondary ko-btn--sm" href={'/api/audit-file/' + encodeURIComponent(item.id) + '/' + side} target="_blank" rel="noopener">{text}</a>)}
      </div>
    </>;
  }}</Loaded>;
}

const Items = ({ title, items }: { title: string; items: ReturnType<typeof snapshotItems> }) => items.length > 0 && (
  <div><h3>{title}</h3><ul className="history-items">{items.map((item, index) => <li key={index}><span>{item.description} · {item.quantity} {item.unit}</span><span className="num">{euro(item.price)}</span></li>)}</ul></div>
);
