// Alle erledigten Umsätze mit Suche. Der Server sucht, geladen wird stückweise.
import { keepPreviousData } from '@tanstack/react-query';
import { Fragment, useEffect, useState } from 'react';
import { useApi } from '../../api/client';
import { Button, Card, Empty, Loaded, Row, SearchField, Segment } from '../../ui';
import { month, plural } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Amount, dayName, doneText, initial, nameOf } from './parts';
import type { DoneList, Tx } from './types';

export const DoneRow = ({ tx }: { tx: Tx }) => <li><Row icon={initial(tx)} title={nameOf(tx)} meta={dayName(tx.date) + ' · ' + doneText(tx)} right={<Amount tx={tx} />} onClick={() => setQuery({ id: tx.id })} /></li>;

function useDelayed<T>(value: T, ms = 250) {
  const [late, setLate] = useState(value);
  useEffect(() => { const timer = setTimeout(setLate, ms, value); return () => clearTimeout(timer); }, [value, ms]);
  return late;
}

const kinds = [['alle', 'Alle'], ['gebucht', 'Gebucht'], ['privat', 'Privat'], ['erfasst', 'Schon erfasst']] as const;
export function DoneTab({ search, kind }: { search: string; kind: string }) {
  const [limit, setLimit] = useState(50), text = useDelayed(search.trim()), chosen = kinds.find(([id]) => id === kind)?.[0] ?? 'alle';
  useEffect(() => setLimit(50), [text, chosen]);
  const list = useApi<DoneList>('local/bank/erledigt?' + new URLSearchParams({ art: chosen === 'alle' ? '' : chosen, q: text, limit: String(limit) }), { placeholderData: keepPreviousData });
  return (
    <div className="stack">
      <div className="bank-filter">
        <SearchField label="Erledigte Umsätze durchsuchen" placeholder="Name, Zweck oder Betrag" value={search} onValue={q => setQuery({ q })} />
        <Segment label="Art" value={chosen} options={kinds} onValue={art => setQuery({ art: art === 'alle' ? null : art })} />
      </div>
      <Loaded query={list} lines={6}>{({ total, transactions }) => !total
        ? <Card>{text || chosen !== 'alle' ? <Empty title="Nichts gefunden."><Button onClick={() => setQuery({ q: null, art: null })}>Suche zurücksetzen</Button></Empty> : <Empty title="Noch nichts erledigt." />}</Card>
        : <div aria-busy={list.isPlaceholderData || undefined}><Card flush><ul className="bank-rows">{transactions.map((tx, index) => {
          const ym = tx.date.slice(0, 7);
          return <Fragment key={tx.id}>{ym !== transactions[index - 1]?.date.slice(0, 7) && <li className="bank-month">{month(ym)}</li>}<DoneRow tx={tx} /></Fragment>;
        })}</ul></Card>
          <p className="bank-more"><span className="ko-muted">{transactions.length < total ? transactions.length + ' von ' + plural(total, 'Umsatz', 'Umsätzen') : plural(total, 'Umsatz', 'Umsätze')}</span>{transactions.length < total && limit < 500 && <Button busy={list.isPlaceholderData} onClick={() => setLimit(limit + 50)}>Mehr anzeigen</Button>}</p></div>}</Loaded>
    </div>
  );
}
