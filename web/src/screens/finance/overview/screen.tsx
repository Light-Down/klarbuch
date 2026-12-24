// Überblick: was in diesem Monat frei bleibt, Rückfragen, Kategorien, Verlauf und die nächsten Zahlungen.
import type { ReactNode } from 'react';
import { addDays, type Finance } from '../../../../../server/finance/calc.ts';
import type { ScreenProps } from '../..';
import { useAction } from '../../../api/client';
import { date, euro, euroSigned, euroWhole, plural } from '../../../lib/format';
import { navigate, setQuery } from '../../../lib/router';
import { Button, Card, Empty, Link, Status, Toggle } from '../../../ui';
import { Short } from '../../entries/parts';
import { sortWithAi } from '../actions';
import { budget, groupOf, itemsOf, partNames, perMonthSum, type Cause, type LineId } from '../calc';
import { CategoryIcon } from '../CategoryIcon';
import { SpendingChart } from '../Chart';
import { ItemRow } from '../Items';
import { FinancePage, monthLong, MonthNav, monthShort, Questions } from '../parts';

const labels: Record<LineId, string> = {
  income: 'Eingänge',
  expected: 'Eingänge, die noch kommen',
  internal: 'Umbuchungen',
  spent: 'Ausgaben',
  fixed: 'Feste Zahlungen, die noch kommen',
  everyday: 'Alltag bis Monatsende',
  reserve: 'Rücklagen für Anschaffungen',
  purchases: 'Anschaffungen in diesem Monat',
  open: 'Offene Rechnungen',
};

function lineNote(id: LineId, data: Finance): ReactNode {
  const s = data.summary,
    row = data.outlook.rows[0],
    before = monthLong(s.previous.month);
  switch (id) {
    case 'income':
      return (
        s.incomeCategories
          .map(category => category.label)
          .slice(0, 2)
          .join(', ') || (data.isCurrent ? 'noch nichts eingegangen' : 'keine')
      );
    case 'expected':
      return 'aus den regelmäßigen Eingängen';
    case 'internal':
      return 'innerhalb des Kontos, netto';
    case 'spent': {
      if (data.isCurrent || !s.previous.hasData) return plural(s.categories.length, 'Kategorie', 'Kategorien');
      const change = s.spent - s.previous.spent;
      return Math.abs(change) < 500
        ? 'etwa wie im ' + before
        : euroWhole(Math.abs(change)) + (change > 0 ? ' mehr' : ' weniger') + ' als im ' + before;
    }
    case 'fixed':
      return (
        plural(
          data.upcoming.filter(entry => entry.direction === 'out' && entry.date.startsWith(data.month)).length,
          'Abbuchung',
          'Abbuchungen',
        ) + ' aus „Abos & feste Zahlungen“'
      );
    case 'everyday':
      return row?.everyday === null ? 'noch zu wenige Wochen Umsätze für einen Durchschnitt' : 'Durchschnitt der übrigen Ausgaben';
    case 'reserve':
      return row?.reserve ? partNames(row, 'ruecklage') : 'keine geplant';
    case 'purchases':
      return partNames(row, 'kauf') + (row?.fromReserve ? ', ' + euroWhole(row.fromReserve) + ' davon aus der Rücklage' : '');
    case 'open':
      return plural(data.openInvoices.count, 'Rechnung', 'Rechnungen') + ', noch nicht bezahlt';
  }
}
function reason(cause: Cause, data: Finance) {
  const s = data.summary,
    row = data.outlook.rows[0];
  if (cause === 'past') return 'Die Ausgaben lagen über den Eingängen dieses Monats.';
  if (cause === 'spent') return 'Die Ausgaben liegen schon über den Eingängen dieses Monats.';
  if (cause === 'fixed') return 'Die festen Zahlungen bis Monatsende (' + euroWhole(s.restOut) + ') sind mehr, als noch übrig ist.';
  if (cause === 'reserve')
    return (
      'Die Rücklagen und Anschaffungen (' +
      euroWhole((row?.reserve ?? 0) + (row?.purchases ?? 0) - (row?.fromReserve ?? 0)) +
      ') sind mehr, als in diesem Monat übrig ist.'
    );
  return 'Der Alltag bis Monatsende (etwa ' + euroWhole(row?.everyday ?? 0) + ') ist mehr, als noch übrig ist.';
}

function Month({ data, withOpen }: { data: Finance; withOpen: boolean }) {
  const { free, lines, shares, cause } = budget(data, withOpen),
    total = shares.reduce((sum, part) => sum + part.cent, 0),
    title = data.isCurrent ? 'Voraussichtlich frei' : 'Übrig geblieben';
  return (
    <Card>
      <div className="ko-budget">
        <MonthNav data={data} />
        <div>
          <p className="ko-label">{title}</p>
          <p className={free < 0 ? 'ko-budget__free fin-free fin-neg' : 'ko-budget__free fin-free'}>{euro(free)}</p>
          <p className={cause ? undefined : 'ko-muted'}>
            {cause
              ? reason(cause, data)
              : data.isCurrent
                ? 'am Monatsende, wenn alles so kommt wie bisher'
                : 'Eingänge minus Ausgaben im ' + monthLong(data.month)}
          </p>
        </div>
        {total > 0 && (
          <div
            className="ko-stack"
            role="img"
            aria-label={
              'Aufteilung: ' + shares.map(part => (part.id === 'free' ? 'frei' : labels[part.id]) + ' ' + euroWhole(part.cent)).join(', ')
            }
          >
            {shares.map(part => (
              <span key={part.id} className={'fin-c-' + part.id} style={{ width: Math.max(1.5, (part.cent / total) * 100) + '%' }} />
            ))}
          </div>
        )}
        <ul className="ko-ledger">
          {lines.map(({ id, cent }) => (
            <li key={id}>
              <i className={'fin-c-' + id} />
              <span>
                {labels[id]}
                {data.isCurrent && (id === 'income' || id === 'spent') && ' bisher'}
                <span className="sub">{lineNote(id, data)}</span>
              </span>
              <span className="num">
                {cent === null ? '?' : cent ? (id === 'everyday' ? 'ca. ' + euroWhole(cent) : euroSigned(cent)) : euro(0)}
              </span>
            </li>
          ))}
          <li className="total">
            <i className="fin-c-free" />
            <span>{title}</span>
            <span className={free < 0 ? 'num fin-neg' : 'num'}>{euro(free)}</span>
          </li>
        </ul>
        {data.isCurrent && data.openInvoices.count > 0 && (
          <Toggle checked={withOpen} onValue={on => setQuery({ offen: on ? '1' : null })}>
            Offene Rechnungen einrechnen ({data.openInvoices.count}, {euroWhole(data.openInvoices.amount)})
          </Toggle>
        )}
      </div>
    </Card>
  );
}

const few = 6;
function Categories({ data }: { data: Finance }) {
  const list = data.summary.categories,
    max = Math.max(1, ...list.map(entry => entry.amount));
  const sort = useAction(sortWithAi, {
    success: count => (count ? plural(count, 'Händler', 'Händler') + ' eingeordnet.' : 'Haiku konnte nichts genauer zuordnen.'),
  });
  const left = [
    data.summary.internal && 'Umbuchungen innerhalb des Kontos (netto ' + euro(data.summary.internal) + ')',
    data.summary.reversed && plural(data.summary.reversed, 'zurückgegebene Lastschrift', 'zurückgegebene Lastschriften'),
  ].filter(Boolean);
  return (
    <Card
      title="Ausgaben nach Kategorie"
      flush
      action={list.length > 0 && <span className="fin-total num">{euro(data.summary.spent)}</span>}
    >
      {list.length ? (
        <Short list={list} count={few} more={'Alle ' + list.length + ' Kategorien anzeigen'} className="fin-foot">
          {shown => (
            <div className="fin-cats">
              {shown.map(entry => (
                <Link
                  key={entry.id}
                  className="ko-catrow"
                  to={'finance/tx?' + (data.isCurrent ? '' : 'monat=' + data.month + '&') + 'art=out&kategorie=' + entry.id}
                  aria-label={entry.label + ', ' + euro(entry.amount) + ', ' + plural(entry.count, 'Umsatz', 'Umsätze') + ' ansehen'}
                >
                  <span className="ko-catrow__icon">
                    <CategoryIcon id={entry.id} />
                  </span>
                  <span className="ko-catrow__main">
                    <span className="ko-catrow__line">
                      <span>
                        {entry.label} <span className="ko-subtle">· {entry.count}</span>
                      </span>
                      <span className="fin-amount">
                        <b className="num">{euro(entry.amount)}</b>{' '}
                        <span className="ko-subtle num">{Math.round((entry.amount / (data.summary.spent || 1)) * 100)} %</span>
                      </span>
                    </span>
                    <span className="ko-progress">
                      <span style={{ width: (entry.amount / max) * 100 + '%' }} />
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </Short>
      ) : (
        <Empty title="In diesem Monat gibt es noch keine Ausgaben." />
      )}
      {left.length > 0 && <p className="fin-foot">Nicht mitgezählt: {left.join(' und ')}.</p>}
      {data.unknown > 0 && (
        <div className="fin-foot fin-ai">
          <p>
            <Status tone="ai">KI</Status> {plural(data.unknown, 'Händler ist', 'Händler sind')} noch unter „Sonstiges“.
          </p>
          <Button small busy={sort.busy} onClick={() => void sort.run()}>
            {sort.busy ? 'Haiku sortiert …' : 'Von Haiku einordnen lassen'}
          </Button>
        </div>
      )}
    </Card>
  );
}

const soonCount = 7;
function Next({ data }: { data: Finance }) {
  const list = data.upcoming.filter(entry => entry.date <= addDays(data.today, 30)),
    out = list.filter(entry => entry.direction === 'out').reduce((sum, entry) => sum + entry.amount, 0);
  return (
    <Card
      title="Kommt als Nächstes"
      flush
      action={
        <span className="fin-total">
          <b className="num">{euroWhole(out)}</b> in 30 Tagen
        </span>
      }
    >
      {list.length ? (
        <Short
          list={list}
          count={soonCount}
          more={plural(list.length - soonCount, 'weitere Zahlung', 'weitere Zahlungen') + ' anzeigen'}
          className="fin-foot"
        >
          {shown => (
            <ul className="fin-list">
              {shown.map((entry, index) => (
                <li key={entry.itemId + entry.date + index}>
                  <button type="button" className="row" onClick={() => navigate('finance/fixed?posten=' + entry.itemId)}>
                    <span className={entry.due || entry.date <= addDays(data.today, 7) ? 'ko-date ko-date--soon' : 'ko-date'}>
                      <b>{Number(entry.date.slice(8, 10))}</b>
                      <span>{monthShort(entry.date)}</span>
                    </span>
                    <span className="row-main">
                      <span className="row-title">{entry.name}</span>
                      <span className="row-meta">
                        {entry.due
                          ? 'erwartet seit ' + date(entry.due)
                          : entry.direction === 'in'
                            ? 'Eingang'
                            : data.categories.find(category => category.id === entry.category)?.label}
                      </span>
                    </span>
                    <span className="row-right">
                      <span className={entry.direction === 'in' ? 'fin-amount num num--pos' : 'fin-amount num'}>
                        {entry.direction === 'in' ? euroSigned(entry.amount) : euro(-entry.amount)}
                      </span>
                      {entry.due && <Status tone="warn">überfällig</Status>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Short>
      ) : (
        <Empty title="In den nächsten 30 Tagen steht nichts Festes an." />
      )}
    </Card>
  );
}

function FixedSummary({ data }: { data: Finance }) {
  const active = itemsOf(data.items, 'out', 'active'),
    ask = data.items.filter(item => groupOf(item) === 'ask').length,
    total = perMonthSum(active);
  return (
    <Card
      title="Abos & feste Zahlungen"
      flush
      action={
        active.length > 0 && (
          <span className="fin-total">
            <b className="num">{euro(total)}</b> im Monat
          </span>
        )
      }
    >
      {active.length ? (
        <ul className="fin-list">
          {active.slice(0, few).map(item => (
            <li key={item.id}>
              <ItemRow compact item={item} onClick={() => navigate('finance/fixed?posten=' + item.id)} />
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="Noch keine wiederkehrenden Zahlungen erkannt." />
      )}
      <div className="fin-foot fin-more">
        {active.length > 0 && <span>{euroWhole(total * 12)} im Jahr</span>}
        <Link kind="ghost" small to="finance/fixed">
          Alle {active.length} ansehen{ask > 0 && ', ' + ask + ' zu klären'}
        </Link>
      </div>
    </Card>
  );
}

export default function Screen({ query }: ScreenProps) {
  return (
    <FinancePage tab="overview" query={query}>
      {data => (
        <div className="fin-columns">
          <div className="fin-column">
            <Month data={data} withOpen={query.get('offen') === '1'} />
            <SpendingChart data={data} />
            <FixedSummary data={data} />
          </div>
          <div className="fin-column">
            <Questions data={data} single />
            <Categories data={data} />
            <Next data={data} />
          </div>
        </div>
      )}
    </FinancePage>
  );
}
