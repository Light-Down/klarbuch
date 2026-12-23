// Belegsammlung: alle Belege nach Monat, mit Suche, Art und Jahr.
import { useState } from 'react';
import { useApi, useRead } from '../../api/client';
import { month, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Card, Empty, Loaded, SearchField, Segment, Select } from '../../ui';
import { byMonth } from './logic';
import { Tiles } from './Tiles';
import type { Library as LibraryData } from './types';

const step = 50;
export const useLibrary = (year: string) => useApi<LibraryData>('local/receipts/library?year=' + (year === 'alle' ? '' : encodeURIComponent(year)), { refetchInterval: ({ state }) => state.data?.naming ? 3000 : false });

/** Jahre, in denen es Buchungen gibt, dazu das laufende. */
export function YearSelect({ year }: { year: string }) {
  const entries = useRead('entries').data ?? [], current = today().slice(0, 4);
  const years = [...new Set([current, ...(year === 'alle' ? [] : [year]), ...entries.map(entry => entry.date.slice(0, 4))])].sort().reverse();
  return <Select label={<span className="visually-hidden">Jahr</span>} fieldClass="year-select" value={year} onValue={next => setQuery({ jahr: next === current ? null : next })} options={[...years.map(name => [name, name] as const), ['alle', 'Alle Jahre']]} />;
}

export default function Library({ query, year }: { query: URLSearchParams; year: string }) {
  const library = useLibrary(year), search = query.get('q') ?? '', kind = query.get('art') ?? 'all', words = search.trim().toLowerCase(), [limit, setLimit] = useState(step);
  const filter = (changes: Record<string, string | null>) => { setLimit(step); setQuery(changes); };
  return (
    <>
      <div className="filter-bar">
        <Segment label="Art" value={kind} onValue={art => filter({ art: art === 'all' ? null : art })} options={[['all', 'Alle'], ['expense', 'Ausgaben'], ['income', 'Einnahmen']]} />
        <SearchField label="Belege durchsuchen" placeholder="Name, Kunde, Kategorie" value={search} onValue={q => filter({ q })} />
        <YearSelect year={year} />
      </div>
      <Loaded query={library} lines={8}>{data => {
        const items = data.receipts.filter(item => (kind === 'all' || item.type === kind) && (!words || [item.title, item.party, item.kind, item.category, item.fileName].join(' ').toLowerCase().includes(words)));
        const unclear = data.receipts.filter(item => !item.clear).length;
        if (!items.length) return <Card><Empty title={data.receipts.length ? 'Nichts gefunden' : 'Noch keine Belege'}>{data.receipts.length ? <Button onClick={() => filter({ q: null, art: null })}>Filter zurücksetzen</Button> : <p>{year === 'alle' ? 'Sobald du einen Beleg buchst, steht er hier.' : 'Für ' + year + ' gibt es noch keinen Beleg.'}</p>}</Empty></Card>;
        return (
          <div className="stack">
            {data.naming > 0 && <p className="ko-muted" role="status">Die KI benennt gerade {plural(data.naming, 'Beleg', 'Belege')} …</p>}
            {unclear > 0 && !data.configured && <p className="ko-muted">{plural(unclear, 'Beleg', 'Belege')} ohne klaren Namen. Mit einem KI-Schlüssel benennt Klarbuch sie selbst.</p>}
            {byMonth(items.slice(0, limit)).map(([key, list]) => <section key={key}><h2 className="ko-day">{key ? month(key) : 'Ohne Datum'}</h2><Tiles items={list} configured={data.configured} /></section>)}
            {items.length > limit && <div className="actions"><Button onClick={() => setLimit(limit + step)}>Mehr anzeigen</Button><span className="ko-muted">{limit} von {items.length}</span></div>}
          </div>
        );
      }}</Loaded>
    </>
  );
}
