// Rechnungen: Summen, Aufgaben, Liste mit Filter und Suche. Regeln in logic.ts, Aktionen in actions.tsx.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useApi, useRead } from '../../api/client';
import { date, dateTime, euro, plural, today } from '../../lib/format';
import { navigate, setQuery } from '../../lib/router';
import { Button, Callout, Card, Dialog, Empty, Kpi, KpiRow, Link, Loaded, Menu, Meter, PageHead, SearchField, Segment, Select, useWide } from '../../ui';
import { stepLabel, useInvoiceActions } from './actions';
import './invoices.css';
import { active, buildItems, can, days, deletedDrafts, groupName, inYear, kindName, nextStep, search, todos, totals, type Group, type Item, type Row, type Step } from './logic';
import { Icon, ItemIcon, StateBadge } from './parts';
import { StripeNotice } from './stripe';

const HistoricalDialog = lazy(() => import('./HistoricalDialog'));
type Actions = ReturnType<typeof useInvoiceActions>;
const groups = ['draft', 'open', 'paid', 'cancelled'] as const;
const detail = (item: Item) => 'invoices/' + encodeURIComponent(item.row.id);
const pageSize = 50;

export default function List({ query }: { query: URLSearchParams }) {
  const invoices = useRead('invoices'), actions = useInvoiceActions(), [dialog, setDialog] = useState<'trash' | 'historical' | null>(null);
  // Aus den Einstellungen heraus direkt zum Nachtragen.
  const nachtragen = query.get('nachtragen') === '1';
  useEffect(() => { if (nachtragen) { setDialog('historical'); setQuery({ nachtragen: null }); } }, [nachtragen]);
  return (
    <div className="stack">
      <PageHead title="Rechnungen" more={[
        { name: 'Gelöschte Entwürfe', onSelect: () => setDialog('trash') },
        { name: 'Alte Rechnung nachtragen', onSelect: () => setDialog('historical') },
        { name: 'Absenderdaten', to: 'settings?bereich=absender' }
      ]}><Link to="invoices/new" kind="primary">Neue Rechnung</Link></PageHead>
      <Loaded query={invoices} lines={8}>{rows => <Content rows={rows} query={query} actions={actions} />}</Loaded>
      {dialog === 'trash' && <Trash rows={invoices.data ?? []} actions={actions} onClose={() => setDialog(null)} />}
      {dialog === 'historical' && <Suspense><HistoricalDialog rows={invoices.data ?? []} onClose={() => setDialog(null)} /></Suspense>}
      {actions.dialog}
    </div>
  );
}

function Content({ rows, query, actions }: { rows: Row[]; query: URLSearchParams; actions: Actions }) {
  const day = today(), thisYear = day.slice(0, 4), wide = useWide();
  const all = useMemo(() => active(buildItems(rows, day)), [rows, day]);
  const year = query.get('jahr') || thisYear, wanted = query.get('zustand') as Group | null, group = wanted && groups.includes(wanted) ? wanted : 'all', text = query.get('q') ?? '';
  const items = useMemo(() => inYear(all, year), [all, year]), sums = useMemo(() => totals(items), [items]), tasks = useMemo(() => todos(all), [all]);
  const shown = useMemo(() => search(items, group, text), [items, group, text]), [limit, setLimit] = useState(pageSize);
  useEffect(() => setLimit(pageSize), [group, text, year]);
  const years = [...new Set([thisYear, ...(year === 'alle' ? [] : [year]), ...all.map(item => item.data.date.slice(0, 4))])].sort().reverse();
  const elsewhere = year === 'alle' ? 0 : totals(all).open - sums.open, visible = shown.slice(0, limit);
  const count = (key: Group | 'all') => key === 'all' ? items.length : items.filter(item => item.group === key).length;
  const filters = (['all', ...groups] as const).filter(key => key === 'all' || key === group || count(key) > 0).map(key => [key, <>{key === 'all' ? 'Alle' : groupName[key]} <span className="ko-count">{count(key)}</span></>] as const);
  const period = year === 'alle' ? '' : ' ' + year;
  return <>
    <TaxNotice year={thisYear} />
    <StripeNotice rows={rows} />
    <div className="inv-kpis"><KpiRow>
      <Kpi label="Noch offen" value={<span className={sums.open ? 'inv-warn' : undefined}>{euro(sums.open)}</span>} foot={sums.openCount ? plural(sums.openCount, 'Rechnung wartet', 'Rechnungen warten') + ' auf Zahlung' : 'Alles bezahlt'} />
      <Kpi label="Überfällig" value={<span className={sums.overdue ? 'inv-bad' : undefined}>{euro(sums.overdue)}</span>} foot={sums.overdueCount ? plural(sums.overdueCount, 'Rechnung', 'Rechnungen') + ' über dem Zahlungsziel' : 'Nichts überfällig'} />
      <Kpi label={'Erhalten' + period} value={<span className={sums.received > 0 ? 'num--pos' : undefined}>{euro(sums.received)}</span>} foot={sums.billed ? <>{sums.percent} % von {euro(sums.billed)} berechnet<Meter value={sums.percent} max={100} label={sums.percent + ' Prozent erhalten'} /></> : 'Noch nichts berechnet'} />
    </KpiRow></div>
    {elsewhere > 0 && <Callout><p>Aus anderen Jahren sind noch {euro(elsewhere)} offen.</p><Button small onClick={() => setQuery({ jahr: 'alle', zustand: 'open' })}>Alle offenen zeigen</Button></Callout>}
    {tasks.length > 0 && <Tasks tasks={tasks} actions={actions} />}
    <Card flush className="inv-list">
      <div className="inv-tools">
        <Segment label="Rechnungen filtern" value={group} onValue={value => setQuery({ zustand: value === 'all' ? null : value })} options={filters} />
        <SearchField label="Rechnungen durchsuchen" placeholder="Kunde, Nummer" value={text} onValue={value => setQuery({ q: value })} />
        <Select label={<span className="visually-hidden">Jahr</span>} value={year} onValue={value => setQuery({ jahr: value === thisYear ? null : value })} options={[...years.map(value => [value, value] as const), ['alle', 'Alle Jahre']]} />
      </div>
      {!shown.length
        ? items.length
          ? <Empty title="Nichts gefunden"><p>Keine Rechnung passt zu Filter oder Suche.</p><Button onClick={() => setQuery({ zustand: null, q: null })}>Filter zurücksetzen</Button></Empty>
          : <Empty title="Noch keine Rechnungen"><p>{year === 'alle' ? 'Lege mit „Neue Rechnung“ die erste an.' : 'In ' + year + ' gibt es noch keine Rechnung. Lege mit „Neue Rechnung“ die erste an.'}</p></Empty>
        : wide ? <Table items={visible} actions={actions} /> : <Rows items={visible} />}
      {shown.length > limit && <div className="inv-more"><Button onClick={() => setLimit(limit + pageSize)}>Mehr anzeigen</Button><span className="ko-subtle">{limit} von {shown.length}</span></div>}
    </Card>
  </>;
}

/** Steht die Kleinunternehmer-Prüfung aus oder ist sie überschritten, betrifft das neue Rechnungen. */
function TaxNotice({ year }: { year: string }) {
  const status = useApi<{ status: string }>('tax?year=' + year).data?.status;
  if (status === 'unconfigured') return <Callout><p>Bitte die Kleinunternehmer-Grenzen einrichten und deinen Status prüfen.</p><Link to="taxes" kind="secondary" small>Zur Steuerseite</Link></Callout>;
  if (status === 'ineligible' || status === 'exceeded') return <Callout tone="bad"><p>Kleinunternehmergrenze überschritten: Neue Rechnungen mit Kleinunternehmer-Hinweis sind gesperrt, bis die steuerliche Situation geklärt ist. Reguläre Umsatzsteuer wird hier noch nicht unterstützt.</p><Link to="taxes" kind="secondary" small>Zur Steuerseite</Link></Callout>;
  return null;
}

function StepButton({ step, item, actions, kind = 'secondary' }: { step: Step; item: Item; actions: Actions; kind?: 'secondary' | 'ghost' }) {
  const busy = actions.busyId === item.row.id;
  return <Button small kind={kind} busy={busy} onClick={() => void actions.run(step, item)}>{stepLabel(step, item, busy)}</Button>;
}

function Tasks({ tasks, actions }: { tasks: ReturnType<typeof todos>; actions: Actions }) {
  const [all, setAll] = useState(false), limit = 4;
  return (
    <Card title={<>Zu erledigen <span className="ko-count">{tasks.length}</span></>}>
      <ul className="inv-tasks">{(all ? tasks : tasks.slice(0, limit)).map(({ type, item }) => {
        const { row, data } = item, name = <Link to={detail(item)}><strong>{data.customer}</strong></Link>, number = <span className="ko-mono">{row.number}</span>;
        return (
          <li key={row.id}>
            {type === 'final' ? <span className="ko-todo__icon"><Icon name="flag" /></span> : <ItemIcon item={item} />}
            <div className="ko-todo__text">
              {type === 'late' ? <>{name} schuldet noch {euro(item.remaining)} aus {number}.<small>Seit {days(item.lateDays)} überfällig, fällig war der {date(data.dueDate)}.</small></>
                : type === 'draft' ? <>{name}: {row.kind === 'standard' ? 'Rechnung' : row.kind === 'advance' ? 'Anzahlungsrechnung' : 'Schlussrechnung'} über {euro(row.total)} ist noch ein Entwurf.{data.sourceContractId && <small>Aus dem Vertrag {data.sourceContractNumber}. Bitte den Shootingtag ({date(data.serviceDate)}) prüfen.</small>}</>
                  : <>{name} hat die Anzahlung {number} bezahlt.<small>Die Schlussrechnung fehlt noch.</small></>}
            </div>
            <div className="actions">
              {type === 'late' ? <><StepButton step="pay" item={item} actions={actions} /><Button small kind="ghost" onClick={() => void actions.run('send', item)}>Erneut senden</Button></>
                : type === 'draft' ? <><StepButton step="issue" item={item} actions={actions} /><Link to={detail(item) + '/edit'} kind="ghost" small>Bearbeiten</Link></>
                  : <StepButton step="final" item={item} actions={actions} />}
            </div>
          </li>
        );
      })}</ul>
      {tasks.length > limit && <Button small kind="ghost" onClick={() => setAll(!all)}>{all ? 'Weniger anzeigen' : 'Alle ' + tasks.length + ' anzeigen'}</Button>}
    </Card>
  );
}

const Amount = ({ item: { row, state } }: { item: Item }) => row.total < 0 ? <span className="num num--neg">− {euro(-row.total)}</span> : state === 'paid' ? <span className="num num--pos">+ {euro(row.total)}</span> : <span className="num">{euro(row.total)}</span>;
const Tags = ({ item: { row, data } }: { item: Item }) => <>{(row.kind === 'advance' || row.kind === 'final') && <span className="ko-tag">{kindName[row.kind]}</span>}{data.historical && <span className="ko-badge ko-badge--backfilled">Nachgetragen</span>}</>;
const rest = (item: Item) => item.remaining > 0 && item.remaining !== item.row.total && 'noch ' + euro(item.remaining) + ' offen';

function Rows({ items }: { items: Item[] }) {
  return <ul className="inv-rows">{items.map(item => {
    const { row, data } = item, due = item.remaining > 0 && data.dueDate, note = item.data.historical ? '' : item.sub;
    return (
      <li key={row.id}><Link to={detail(item)} className="row">
        <ItemIcon item={item} />
        <span className="row-main">
          <span className="row-title">{data.customer}</span>
          <span className="row-meta">{row.number && <><span className="ko-mono">{row.number}</span> · </>}{due ? 'fällig ' + date(data.dueDate) : date(data.date)}</span>
          {note && <span className="row-meta">{note}</span>}
          {(row.kind === 'advance' || row.kind === 'final' || data.historical) && <span className="inv-tags"><Tags item={item} /></span>}
        </span>
        <span className="row-right"><Amount item={item} /><StateBadge item={item} /></span>
      </Link></li>
    );
  })}</ul>;
}

function Table({ items, actions }: { items: Item[]; actions: Actions }) {
  return (
    <table className="ko-table inv-table">
      <thead><tr><th>Nr.</th><th>Kunde / Zweck</th><th>Datum</th><th>Status</th><th className="is-num">Betrag</th><th><span className="visually-hidden">Aktionen</span></th></tr></thead>
      <tbody>{items.map(item => {
        const { row, data } = item, allowed = can(item), step: Step | null = allowed.draft ? 'issue' : allowed.pay ? 'pay' : allowed.final && !item.final?.number ? 'final' : row.status === 'cancelled' ? nextStep(item).step : null;
        const meta = [!data.historical && item.sub, item.remaining > 0 && data.dueDate && 'fällig ' + date(data.dueDate)].filter(Boolean).join(' · ');
        return (
          <tr key={row.id} onClick={event => { if (!(event.target as Element).closest('a,button,[role=menu]') && !getSelection()?.toString()) void navigate(detail(item)); }}>
            <td className="ko-mono">{row.number ?? <span className="ko-subtle">Entwurf</span>}</td>
            <td><Link to={detail(item)} className="ko-table__title">{data.customer}</Link>{meta && <div className="ko-table__meta">{meta}</div>}</td>
            <td className="num">{date(data.date)}</td>
            <td><span className="inv-tags"><StateBadge item={item} /><Tags item={item} /></span></td>
            <td className="is-num"><Amount item={item} />{rest(item) && <div className="ko-table__meta">{rest(item)}</div>}</td>
            <td><div className="inv-row-actions">{step && <StepButton step={step} item={item} actions={actions} />}<Menu label={'Weitere Aktionen für ' + (row.number ?? 'Entwurf ' + data.customer)} items={actions.menu(item, step)} /></div></td>
          </tr>
        );
      })}</tbody>
    </table>
  );
}

function Trash({ rows, actions, onClose }: { rows: Row[]; actions: Actions; onClose: () => void }) {
  const items = deletedDrafts(buildItems(rows, today()));
  return (
    <Dialog title="Gelöschte Entwürfe" onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
      {items.length ? <ul className="inv-trash">{items.map(item => <li key={item.row.id}><div><strong>{item.data.customer}</strong><span className="ko-muted">{euro(item.row.total)} · gelöscht am {dateTime(item.data.draftDeletedAt!)}</span></div><Button small busy={actions.busyId === item.row.id} onClick={() => void actions.run('restore', item)}>Wiederherstellen</Button></li>)}</ul>
        : <Empty title="Der Papierkorb ist leer"><p>Gelöschte Rechnungsentwürfe kannst du hier wiederherstellen.</p></Empty>}
    </Dialog>
  );
}
