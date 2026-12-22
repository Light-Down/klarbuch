// Umsätze eines Monats: suchen, filtern, Kategorie eines Händlers ändern.
import { useEffect, useState } from 'react';
import type { ScreenProps } from '../..';
import { useAction } from '../../../api/client';
import { date, dateShort, euro, plural } from '../../../lib/format';
import { setQuery } from '../../../lib/router';
import { Button, Card, Dialog, Empty, Link, Money, Row, SearchField, Segment, Select, Status } from '../../../ui';
import { setCategory } from '../actions';
import { counts, filterTransactions, sumOf, tidy, type TxFilter } from '../calc';
import { CategoryIcon } from '../CategoryIcon';
import { FinancePage, initial, MonthNav, useWide } from '../parts';
import type { Finance, Transaction } from '../types';

const page = 50;
const special: Partial<Record<Transaction['kind'], string>> = { intern: 'Umbuchung', storno: 'Zurückgegeben', hinweis: 'Hinweis' };
const line = (t: Transaction) => t.short || tidy(t);
const Tags = ({ t }: { t: Transaction }) => <>{t.via && <Status>{t.via}</Status>} {t.item && <Status tone="primary">fest</Status>} {t.business && <Status>geschäftlich</Status>}</>;

function useCategory(t: Transaction, data: Finance, onDone?: () => void) {
  return useAction((category: string) => setCategory(t.key, category).then(() => category), { success: category => t.name + ' zählt jetzt zu „' + (data.categories.find(entry => entry.id === category)?.label ?? category) + '“.', ...(onDone && { onDone }) });
}

function TxDialog({ t, data, query, onClose }: { t: Transaction; data: Finance; query: URLSearchParams; onClose: () => void }) {
  const change = useCategory(t, data, onClose), [picked, setPicked] = useState(t.category), month = query.get('monat');
  return (
    <Dialog title={t.name} onClose={onClose} busy={change.busy} footer={<><Link kind="secondary" to={'bank?id=' + t.id}>Im Bankkonto öffnen</Link><Button kind="primary" onClick={onClose} disabled={change.busy}>Fertig</Button></>}>
      <p className="fin-dialog-amount"><Money cent={t.amount} signed={counts(t)} /></p>
      <dl className="fin-facts">
        <div><dt>Datum</dt><dd>{date(t.date)}</dd></div>
        {t.via && <div><dt>Bezahlt über</dt><dd>{t.via}</dd></div>}
        {line(t) && <div><dt>Wofür</dt><dd>{line(t)}</dd></div>}
        {t.kind !== 'aus' && <div><dt>Art</dt><dd>{special[t.kind] ?? t.label}</dd></div>}
        {t.business && <div><dt>Zuordnung</dt><dd>geschäftlich</dd></div>}
        {t.item && <div><dt>Feste Zahlung</dt><dd><Link className="fin-link" to={'finance/fixed?' + (month ? 'monat=' + month + '&' : '') + 'posten=' + t.item}>Posten ansehen</Link></dd></div>}
      </dl>
      {t.kind === 'aus' && <Select label="Kategorie" value={picked} disabled={change.busy} onValue={async category => { setPicked(category); if (!await change.run(category)) setPicked(t.category); }} options={data.categories.map(entry => [entry.id, entry.label])} hint={'Gilt für alle Umsätze von ' + t.name + ', auch für künftige.'} />}
      {t.text && <div><p className="ko-subtle">Buchungstext</p><p className="fin-raw">{t.text}</p></div>}
    </Dialog>
  );
}

function TxTableRow({ t, data, onOpen }: { t: Transaction; data: Finance; onOpen: () => void }) {
  const change = useCategory(t, data), [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { setPicked(null); }, [t.category]);
  return (
    <tr className={counts(t) ? undefined : 'fin-muted'}>
      <td className="num">{dateShort(t.date)}</td>
      <td><button type="button" className="fin-open" onClick={onOpen}>{t.name}</button> <Tags t={t} />{line(t) && <small>{line(t)}</small>}</td>
      <td>{t.kind === 'aus' ? <select className="ko-input" aria-label={'Kategorie für ' + t.name} value={picked ?? t.category} disabled={change.busy} onChange={async event => { setPicked(event.target.value); if (!await change.run(event.target.value)) setPicked(null); }}>{data.categories.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select> : <Status>{special[t.kind] ?? t.label}</Status>}</td>
      <td className="is-num ko-amount"><Money cent={t.amount} signed={counts(t)} /></td>
    </tr>
  );
}

function Transactions({ data, query }: { data: Finance; query: URLSearchParams }) {
  const wide = useWide(), kindText = query.get('art'), kind: TxFilter['kind'] = kindText === 'out' || kindText === 'in' ? kindText : 'all', category = kind === 'in' ? '' : query.get('kategorie') ?? '';
  const saved = query.get('q') ?? '', [q, setQ] = useState(saved), [limit, setLimit] = useState(page), [open, setOpen] = useState<string | null>(null);
  // Die Adresse zieht mit kleiner Verzögerung nach. Safari sperrt sonst bei schnellem Tippen.
  useEffect(() => { if (q === saved) return; const timer = setTimeout(() => setQuery({ q: q || null }), 300); return () => clearTimeout(timer); }, [q, saved]);
  useEffect(() => { setLimit(page); }, [q, kind, category, data.month]);
  const list = filterTransactions(data.transactions, { q, kind, category }), shown = list.slice(0, limit), days = [...new Set(shown.map(t => t.date))], selected = data.transactions.find(t => t.id === open);
  const filtered = !!(q || kind !== 'all' || category), reset = () => { setQ(''); setQuery({ q: null, art: null, kategorie: null }); };
  return (
    <>
      <MonthNav data={data} />
      <div className="fin-filters">
        <SearchField label="Umsätze durchsuchen" placeholder="Händler oder Text suchen" value={q} onValue={setQ} />
        <Segment label="Art" value={kind} onValue={next => setQuery({ art: next === 'all' ? null : next, ...(next === 'in' && { kategorie: null }) })} options={[['all', 'Alle'], ['out', 'Ausgaben'], ['in', 'Eingänge']]} />
        {kind !== 'in' && <select className="ko-input" aria-label="Kategorie" value={category} onChange={event => setQuery({ kategorie: event.target.value || null })}><option value="">Alle Kategorien</option>{data.categories.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select>}
      </div>
      <Card flush title={plural(list.length, 'Umsatz', 'Umsätze')} action={<span className="fin-total">Summe <b className="num">{euro(sumOf(list))}</b></span>}>
        {!list.length ? <Empty title={filtered ? 'Keine Umsätze für diese Auswahl.' : 'In diesem Monat gibt es noch keine Umsätze.'}>{filtered && <Button small onClick={reset}>Filter zurücksetzen</Button>}</Empty>
          : wide ? <table className="ko-table fin-tx"><thead><tr><th>Datum</th><th>Händler</th><th>Kategorie</th><th className="is-num">Betrag</th></tr></thead><tbody>{shown.map(t => <TxTableRow key={t.id} t={t} data={data} onOpen={() => setOpen(t.id)} />)}</tbody></table>
            : days.map(day => <section key={day} aria-label={date(day)}><h3 className="fin-day">{dateShort(day)}</h3>{shown.filter(t => t.date === day).map(t => <Row key={t.id} onClick={() => setOpen(t.id)} icon={t.kind === 'aus' ? <CategoryIcon id={t.category} /> : initial(t.name)}
              title={<span className={counts(t) ? 'fin-name' : 'fin-name fin-muted'}>{t.name} <Tags t={t} /></span>} meta={[special[t.kind] ?? t.label, line(t)].filter(Boolean).join(' · ')} right={<span className="fin-amount"><Money cent={t.amount} signed={counts(t)} /></span>} />)}</section>)}
        {list.length > limit && <div className="fin-foot"><Button onClick={() => setLimit(limit + page)}>Mehr anzeigen ({list.length - limit})</Button></div>}
      </Card>
      <p className="fin-note">Eine geänderte Kategorie gilt für alle Umsätze dieses Händlers, auch für künftige.</p>
      {selected && <TxDialog key={selected.id} t={selected} data={data} query={query} onClose={() => setOpen(null)} />}
    </>
  );
}

export default function Screen({ query }: ScreenProps) {
  return <FinancePage tab="tx" query={query}>{data => <Transactions data={data} query={query} />}</FinancePage>;
}
