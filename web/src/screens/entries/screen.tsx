// Buchungen: Liste nach Monaten mit Suche und Filtern. Filter und geöffnete Buchung stehen in der Adresse.
import { useEffect, useMemo, useState } from 'react';
import type { ScreenProps } from '..';
import { useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, month as monthName, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Card, Checkbox, Empty, Loaded, Money, PageHead, SearchField, Segment, Select, Status } from '../../ui';
import { EntryDetail, receiptUrl } from './EntryDetail';
import { EntryForm } from './EntryForm';
import { TypeIcon } from './icons';
import { EntryMoney, monthOptions } from './parts';
import { byMonth, categoriesOf, filterOf, fromPayment, missesReceipt, paymentsByEntry, select, sums, yearsOf } from './list';
import './entries.css';

const pageSize = 50;
const clear = { q: null, art: null, kategorie: null, monat: null, beleg: null };

export default function Entries({ query }: ScreenProps) {
  const entries = useRead('entries'),
    invoices = useRead('invoices'),
    [editing, setEditing] = useState(false);
  const payments = useMemo(() => paymentsByEntry(invoices.data ?? []), [invoices.data]);
  const wanted = query.get('neu'),
    id = query.get('id'),
    open = id ? entries.data?.find(entry => entry.id === id) : undefined;
  const close = () => {
    setEditing(false);
    setQuery({ id: null, neu: null });
  };
  // Nach dem Speichern den Zeitraum zeigen, in dem die Buchung liegt.
  const saved = (entry: Entry) => {
    const filter = filterOf(query, today()),
      hidden = filter.month ? !entry.date.startsWith(filter.month) : filter.year !== 'alle' && !entry.date.startsWith(filter.year);
    setEditing(false);
    setQuery({ id: null, neu: null, ...(hidden && { monat: null, jahr: entry.date.slice(0, 4) }) });
  };
  return (
    <>
      <PageHead
        title="Buchungen"
        lead="Alle Einnahmen und Ausgaben, nach Zahlungsdatum."
        more={[
          { name: 'Jahresübersicht', to: 'report?jahr=' + (filterOf(query, today()).year.replace('alle', '') || today().slice(0, 4)) },
        ]}
      >
        <Button kind="primary" onClick={() => setQuery({ neu: 'expense', id: null })}>
          Neue Buchung
        </Button>
      </PageHead>
      <Loaded query={entries} lines={8}>
        {rows => <List entries={rows} query={query} />}
      </Loaded>
      {(wanted === 'income' || wanted === 'expense') && <EntryForm key="neu" type={wanted} onClose={close} onSaved={saved} />}
      {open && !editing && (
        <EntryDetail
          key={open.id}
          entry={open}
          payment={payments.get(open.id)}
          invoicesReady={!invoices.isPending}
          onClose={close}
          onEdit={() => setEditing(true)}
        />
      )}
      {open && editing && <EntryForm key={open.id} entry={open} locked={payments.has(open.id)} onClose={close} onSaved={saved} />}
      {id && entries.data && !open && (
        <div className="ko-callout callout-warn entry-missing" role="status">
          <div>
            <p>Diese Buchung gibt es nicht mehr. Vielleicht wurde sie storniert.</p>
            <Button small onClick={close}>
              Verstanden
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function List({ entries, query }: { entries: Entry[]; query: URLSearchParams }) {
  const day = today(),
    key = ['q', 'art', 'kategorie', 'monat', 'jahr', 'beleg'].map(name => query.get(name)).join('|');
  const filter = useMemo(() => filterOf(query, day), [key, day]);
  const found = useMemo(() => select(entries, filter), [entries, filter]),
    total = sums(found.rows);
  const [limit, setLimit] = useState(pageSize),
    [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setLimit(pageSize);
  }, [key]);
  const active = [filter.category, filter.month, filter.missing, filter.year !== day.slice(0, 4) && !filter.month].filter(Boolean).length;
  const filtered = !!(filter.text || filter.category || filter.month || filter.missing || filter.type !== 'all');
  const years = yearsOf(entries, day.slice(0, 4), filter.year),
    used = categoriesOf(entries).filter(name => name === filter.category || entries.some(entry => entry.category === name));
  const count = (name: string, value: number) => (
    <>
      {name} <span className="ko-count">{value}</span>
    </>
  );

  return (
    <div className="stack">
      <div className="entry-filters">
        <div className="entry-filter-top">
          <Segment
            label="Art"
            value={filter.type}
            onValue={type => setQuery({ art: type === 'all' ? null : type })}
            options={[
              ['all', count('Alle', found.counts.all)],
              ['income', count('Einnahmen', found.counts.income)],
              ['expense', count('Ausgaben', found.counts.expense)],
            ]}
          />
          <div className="entry-search">
            <SearchField
              label="Buchungen durchsuchen"
              placeholder="Beschreibung, Kategorie, Notiz"
              value={filter.text}
              onValue={text => setQuery({ q: text || null })}
            />
          </div>
          <span className="entry-filter-button">
            <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              Filter{active > 0 && <span className="ko-count">{active}</span>}
            </Button>
          </span>
        </div>
        <div className={expanded ? 'entry-filter-more is-open' : 'entry-filter-more'}>
          <Select
            label="Jahr"
            value={filter.year}
            onValue={year =>
              setQuery({
                jahr: year === day.slice(0, 4) ? null : year,
                monat: filter.month && year !== 'alle' ? year + filter.month.slice(4) : null,
              })
            }
            options={[...years.map(year => [year, year] as const), ['alle', 'Alle Jahre']]}
          />
          <Select
            label="Monat"
            value={filter.month.slice(5)}
            disabled={filter.year === 'alle'}
            onValue={month =>
              setQuery({ monat: month ? filter.year + '-' + month : null, jahr: filter.year === day.slice(0, 4) ? null : filter.year })
            }
            options={[['', 'Alle Monate'], ...monthOptions]}
          />
          <Select
            label="Kategorie"
            value={filter.category}
            onValue={category => setQuery({ kategorie: category || null })}
            options={[['', 'Alle Kategorien'], ...used.map(name => [name, name] as const)]}
          />
          <div className="entry-only">
            <Checkbox checked={filter.missing} onValue={on => setQuery({ beleg: on ? 'fehlt' : null })}>
              Nur ohne Beleg
            </Checkbox>
          </div>
        </div>
      </div>

      {total.count > 0 && (
        <p className="entry-total" role="status">
          <span>{plural(total.count, 'Buchung', 'Buchungen')}</span>
          {total.income > 0 && (
            <span>
              Einnahmen <Money cent={total.income} signed />
            </span>
          )}
          {total.expense > 0 && (
            <span>
              Ausgaben <Money cent={-total.expense} />
            </span>
          )}
          {total.income > 0 && total.expense > 0 && (
            <span>
              Saldo <Money cent={total.balance} />
            </span>
          )}
          {total.missing > 0 && !filter.missing && (
            <button type="button" className="entry-missing-link" onClick={() => setQuery({ beleg: 'fehlt' })}>
              {total.missing} ohne Beleg
            </button>
          )}
        </p>
      )}

      {found.rows.length === 0 && (
        <Card>
          {!filtered && !entries.length ? (
            <Empty title="Noch keine Buchungen">
              <span>Erfasse deine erste Einnahme oder Ausgabe.</span>
              <Button kind="primary" onClick={() => setQuery({ neu: 'expense' })}>
                Neue Buchung
              </Button>
            </Empty>
          ) : (
            <Empty title={filtered ? 'Nichts gefunden' : 'Keine Buchungen in ' + filter.year}>
              <span>{filtered ? 'Keine Buchung passt zu deiner Auswahl.' : 'In diesem Jahr ist noch nichts gebucht.'}</span>
              {filtered && <Button onClick={() => setQuery(clear)}>Filter zurücksetzen</Button>}
            </Empty>
          )}
        </Card>
      )}
      {byMonth(found.rows, limit).map(group => (
        <Card
          key={group.month}
          flush
          title={monthName(group.month)}
          action={
            <span className="entry-month-sum">
              {group.income > 0 && <Money cent={group.income} signed />}
              {group.expense > 0 && <Money cent={-group.expense} />}
            </span>
          }
        >
          <ul className="entry-list">
            {group.shown.map(entry => (
              <EntryRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </Card>
      ))}
      {found.rows.length > limit && (
        <div className="entry-more">
          <Button onClick={() => setLimit(limit + pageSize)}>Mehr anzeigen</Button>
          <span className="ko-subtle">
            {limit} von {found.rows.length}
          </span>
        </div>
      )}
      {filtered && !filter.month && found.elsewhere > 0 && (
        <div className="entry-more">
          <Button kind="ghost" onClick={() => setQuery({ jahr: 'alle' })}>
            {plural(found.elsewhere, 'weiterer Treffer', 'weitere Treffer')} in anderen Jahren anzeigen
          </Button>
        </div>
      )}
    </div>
  );
}

function EntryRow({ entry }: { entry: Entry }) {
  const kind = entry.classification === 'private' ? ' · Privat' : entry.classification === 'asset' ? ' · Anlage' : '';
  return (
    <li className="entry-item">
      <button type="button" className="row entry-row" onClick={() => setQuery({ id: entry.id, neu: null })}>
        <span className="entry-date num">{date(entry.date)}</span>
        <span className={entry.type === 'income' ? 'row-icon entry-in' : 'row-icon'} aria-hidden="true">
          <TypeIcon type={entry.type} />
        </span>
        <span className="row-main">
          <span className="row-title">{entry.description}</span>
          <span className="row-meta">
            <span className="entry-date-small">{date(entry.date)} · </span>
            {entry.category}
            {kind}
            {fromPayment(entry) && ' · aus Rechnung'}
          </span>
        </span>
        <span className="row-right">
          <EntryMoney entry={entry} />
          {missesReceipt(entry) && (
            <span className="entry-open">
              <Status tone="warn">Beleg fehlt</Status>
            </span>
          )}
        </span>
      </button>
      <span className="entry-receipt">
        {entry.file_name ? (
          <a
            className="ko-btn ko-btn--ghost ko-btn--sm"
            href={receiptUrl(entry.id)}
            target="_blank"
            rel="noopener"
            aria-label={'Beleg zu ' + entry.description + ' ansehen'}
          >
            Beleg
          </a>
        ) : (
          missesReceipt(entry) && <Status tone="warn">Beleg fehlt</Status>
        )}
      </span>
    </li>
  );
}
