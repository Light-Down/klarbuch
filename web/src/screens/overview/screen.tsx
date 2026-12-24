// Übersicht: Kennzahlen aus Buchungen und Rechnungen zuerst, alles Weitere lädt für sich nach.
import { useMemo, type ReactNode } from 'react';
import type { ScreenProps } from '..';
import { useApi, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euroWhole, month as monthName, monthNames, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Card, Empty, Kpi, Link, Loaded, Money, PageHead, Skeleton, Facts } from '../../ui';
import { TypeIcon } from '../entries/icons';
import { byDate } from '../entries/list';
import { EntryMoney, entryPath, monthKey } from '../entries/parts';
import { TaxLimit } from '../report/TaxLimit';
import { Cashflow } from './Cashflow';
import { bills, focusMonth, monthly, monthShort, openBills, saved, yearFigures, type Reserve } from './figures';
import { Todos } from './Todos';
import './overview.css';

const Delta = ({ value, children, good = value > 0 }: { value: number; children: ReactNode; good?: boolean }) => (
  <span className={'ko-delta ko-delta--' + (value === 0 ? 'flat' : good ? 'up' : 'down')}>{children}</span>
);
const signed = (cent: number) => (cent > 0 ? '+' : '') + euroWhole(cent);
const KpiLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link className="ov-kpi" to={to}>
    {children}
  </Link>
);

export default function Overview({ query }: ScreenProps) {
  const day = today(),
    thisYear = day.slice(0, 4),
    asked = query.get('jahr') ?? '',
    year = /^20[2-9]\d$/.test(asked) ? Number(asked) : Number(thisYear);
  const entries = useRead('entries'),
    invoices = useRead('invoices'),
    notes = useRead('local/bank/notes'),
    reserve = useApi<Reserve>('local/income-tax/reserve');
  const months = useMemo(() => monthly(entries.data ?? [], year), [entries.data, year]),
    focus = focusMonth(months, year, day);
  const years = [...new Set([thisYear, String(year), ...(entries.data ?? []).map(entry => entry.date.slice(0, 4))])].sort().reverse();
  const own = reserve.data?.year === year ? reserve.data : null;
  return (
    <>
      <PageHead title="Übersicht">
        <select
          className="ko-input head-year"
          aria-label="Jahr"
          value={year}
          onChange={event => setQuery({ jahr: event.target.value === thisYear ? null : event.target.value })}
        >
          {years.map(item => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <Link kind="secondary" to="invoices/new">
          Neue Rechnung
        </Link>
        <Link kind="primary" to="entries?neu=expense">
          Neue Buchung
        </Link>
      </PageHead>
      {/* Am Rechner zwei Spalten, am Handy eine: Die Reihenfolge dort steht in overview.css. */}
      <div className="ov-grid">
        <div className="ov-column">
          <div className="ov-hero">
            {entries.data ? (
              <Hero months={months} year={year} focus={focus} />
            ) : (
              <Card>
                <Loaded query={entries} lines={4}>
                  {() => null}
                </Loaded>
              </Card>
            )}
          </div>
          <Todos entries={entries} invoices={invoices} notes={notes} year={year} day={day} />
          {entries.data && <Recent entries={entries.data} year={year} />}
          <TaxLimit key={'limits' + year} year={year} className="ov-limits" />
        </div>
        <div className="ov-column">
          <div className="ov-kpis">
            {entries.data ? (
              <MonthKpis months={months} year={year} focus={focus} />
            ) : (
              !entries.isError && (
                <Card>
                  <Skeleton lines={2} />
                </Card>
              )
            )}
            {own && <ReserveKpi reserve={own} />}
            <KpiLink to="invoices">
              <Kpi
                label="Offene Rechnungen"
                {...openFigures(invoices.data ? openBills(bills(invoices.data, day)) : null, invoices.isError)}
              />
            </KpiLink>
          </div>
          {entries.data && <Cashflow key={year} months={months} year={year} focus={focus} day={day} />}
          {year === Number(thisYear) && (
            <Card
              className="ov-reserve"
              title="Steuerrücklage"
              action={
                <Link kind="ghost" small to="taxes">
                  Zu den Steuern
                </Link>
              }
            >
              <Loaded query={reserve}>{data => <ReserveList reserve={data} />}</Loaded>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Hero({ months, year, focus }: { months: ReturnType<typeof monthly>; year: number; focus: number }) {
  const { income, expense, surplus, now } = yearFigures(months, focus),
    net = now.income - now.expense;
  return (
    <Kpi
      hero
      label={'Überschuss ' + year}
      value={<Money cent={surplus} />}
      foot={
        <div className="ov-hero-foot">
          <span>
            <Delta value={net}>{signed(net)}</Delta> im {monthNames[focus]}
          </span>
          <Facts
            rows={[
              ['Einnahmen', <Money cent={income} />],
              ['Ausgaben', <Money cent={expense} />],
            ]}
          />
        </div>
      }
    />
  );
}

function MonthKpis({ months, year, focus }: { months: ReturnType<typeof monthly>; year: number; focus: number }) {
  const { now, before, average, percent } = yearFigures(months, focus),
    period = 'monat=' + monthKey(year, focus),
    change = before && now.income - before.income;
  return (
    <>
      <KpiLink to={'entries?art=income&' + period}>
        <Kpi
          label={'Einnahmen ' + monthNames[focus]}
          value={
            <span className="num--pos">
              <Money cent={now.income} />
            </span>
          }
          foot={
            change === null ? (
              <span>{plural(now.incomes, 'Zahlung', 'Zahlungen')}</span>
            ) : (
              <>
                <Delta value={change}>{signed(change)}</Delta> zu {monthShort(focus - 1)}
              </>
            )
          }
        />
      </KpiLink>
      <KpiLink to={'entries?art=expense&' + period}>
        <Kpi
          label={'Ausgaben ' + monthNames[focus]}
          value={<Money cent={now.expense} />}
          foot={
            percent === null ? (
              <span>{plural(now.expenses, 'Ausgabe', 'Ausgaben')}</span>
            ) : (
              <>
                <Delta value={percent} good={percent < 0}>
                  {(percent > 0 ? '+' : '') + percent + ' %'}
                </Delta>{' '}
                zum Schnitt ({euroWhole(average)})
              </>
            )
          }
        />
      </KpiLink>
    </>
  );
}

function ReserveKpi({ reserve }: { reserve: Reserve }) {
  const { goal, done, percent } = saved(reserve);
  return (
    <KpiLink to="taxes">
      <Kpi
        label={'Zurücklegen ' + monthNames[Number(reserve.month.slice(5, 7)) - 1]}
        value={<Money cent={reserve.monthReserve} />}
        foot={
          goal ? (
            <span className="ov-goal">
              <span
                className="ko-progress"
                role="progressbar"
                aria-label="Steuerrücklage"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: percent + '%' }} />
              </span>
              {euroWhole(done)} von {euroWhole(goal)} im Jahr
            </span>
          ) : (
            <span>{Math.round(reserve.rate * 100)} % jeder Einnahme</span>
          )
        }
      />
    </KpiLink>
  );
}

function openFigures(open: ReturnType<typeof openBills> | null, failed: boolean) {
  if (!open) return { value: failed ? 'Nicht geladen' : '…' };
  return {
    value: <Money cent={open.sum} />,
    foot: open.lateCount ? (
      <>
        <span className="ko-delta ko-delta--down">{open.lateCount} überfällig</span> {euroWhole(open.lateSum)}
      </>
    ) : (
      <span>{plural(open.count, 'Rechnung', 'Rechnungen')}, nichts überfällig</span>
    ),
  };
}

function Recent({ entries, year }: { entries: Entry[]; year: number }) {
  const list = entries
    .filter(entry => entry.date.startsWith(year + '-'))
    .sort(byDate)
    .slice(0, 5);
  return (
    <Card
      flush
      className="ov-recent"
      title="Letzte Buchungen"
      action={
        list.length > 0 && (
          <Link kind="ghost" small to={'entries' + (String(year) === today().slice(0, 4) ? '' : '?jahr=' + year)}>
            Alle ansehen
          </Link>
        )
      }
    >
      {list.length ? (
        <ul>
          {list.map(entry => (
            <li key={entry.id}>
              <Link className="row" to={entryPath(entry.id)}>
                <span className={entry.type === 'income' ? 'row-icon ov-in' : 'row-icon'}>
                  <TypeIcon type={entry.type} />
                </span>
                <span className="row-main">
                  <span className="row-title">{entry.description}</span>
                  <span className="row-meta">
                    {date(entry.date)} · {entry.category}
                  </span>
                </span>
                <span className="row-right">
                  <EntryMoney entry={entry} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={'Noch keine Buchungen in ' + year}>
          <Link kind="primary" to="entries?neu=income">
            Erste Buchung erfassen
          </Link>
        </Empty>
      )}
    </Card>
  );
}

function ReserveList({ reserve }: { reserve: Reserve }) {
  const list = reserve.payments.slice(0, 6),
    more = reserve.payments.length - list.length;
  return (
    <div className="ov-reserve-body">
      <Facts
        rows={[
          ['Im ' + monthName(reserve.month) + ' eingegangen', <Money cent={reserve.monthIncome} />],
          ['Davon zurücklegen', <Money cent={reserve.monthReserve} />],
          ['Fürs Jahr noch offen', <Money cent={reserve.stillOpen} />],
        ]}
      />
      {list.length ? (
        <ul>
          {list.map(payment => (
            <li key={payment.id}>
              <span>
                {payment.description}
                <small className="ko-subtle">
                  {date(payment.date)} · <Money cent={payment.amount} />
                </small>
              </span>
              <span>
                <Money cent={payment.reserve} /> zurücklegen
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ko-muted">Diesen Monat noch keine Einnahmen.</p>
      )}
      {more > 0 && <p className="ov-small ko-muted">Und {more} weitere Zahlungen.</p>}
      <p className="ov-small ko-subtle">
        {Math.round(reserve.rate * 100)} % von jeder neuen Einnahme. Schätzung aus deiner Steuerplanung
        {reserve.uncertain && ', vorsichtig gerechnet, solange die Versteuerung des Minijobs offen ist'}. Keine Steuerberatung.
      </p>
    </div>
  );
}
