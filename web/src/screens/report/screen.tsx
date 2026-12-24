// Jahresübersicht: report?jahr=2026. Zahlen des Jahres, Monate, Kategorien, EÜR-Vorbereitung, Kleinunternehmer-Grenze.
import { useMemo, useState } from 'react';
import type { ScreenProps } from '..';
import { useRead } from '../../api/client';
import { date, euro, monthNames, plural, today } from '../../lib/format';
import { navigate, setQuery } from '../../lib/router';
import { BarChart, Callout, Card, Empty, Kpi, KpiRow, Link, Loaded, PageHead } from '../../ui';
import { monthKey } from '../entries/parts';
import { AnnualPreparation } from './Annual';
import { EntryList } from './EntryList';
import { ExportDialog } from './ExportDialog';
import { IncomeDialog } from './IncomeDialog';
import { usePrinting } from './print';
import { entriesOfYear, pickYear, reportYears, yearFigures } from './report';
import { TaxLimit } from './TaxLimit';
import './report.css';

const series = [
  { name: 'Einnahmen', color: 'var(--positive)' },
  { name: 'Ausgaben', color: 'var(--negative)' },
];

export default function Report({ query }: ScreenProps) {
  const now = today(),
    year = pickYear(query.get('jahr'), now),
    entries = useRead('entries'),
    printing = usePrinting();
  const [dialog, setDialog] = useState<'export' | 'income' | null>(null);
  const figures = useMemo(() => entries.data && yearFigures(entries.data, year), [entries.data, year]);
  const rows = useMemo(() => entriesOfYear(entries.data ?? [], year), [entries.data, year]);
  const currentYear = Number(now.slice(0, 4)),
    currentMonth = year === currentYear ? Number(now.slice(5, 7)) - 1 : -1;
  const openMonth = (index: number) => void navigate('month?monat=' + monthKey(year, index));
  return (
    <>
      <PageHead
        title="Jahresübersicht"
        detail={String(year)}
        lead={'Erfasste betriebliche Zahlungen. ' + (year < currentYear ? 'Das Jahr ist vorbei.' : 'Vorläufiger Stand ' + date(now) + '.')}
        more={[
          { name: 'Drucken', onSelect: () => window.print() },
          { name: 'Exportieren', disabled: !figures, onSelect: () => setDialog('export') },
          { name: 'Neue Buchung', to: 'entries?neu=expense', kind: 'primary' },
        ]}
      >
        <select
          className="ko-input head-year no-print"
          aria-label="Jahr"
          value={year}
          onChange={event => setQuery({ jahr: event.target.value === String(currentYear) ? null : event.target.value })}
        >
          {reportYears(now).map(item => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </PageHead>
      <div className="stack">
        <Loaded query={entries} lines={8}>
          {() =>
            figures && (
              <>
                <KpiRow>
                  <Kpi
                    hero
                    label="Überschuss"
                    value={euro(figures.surplus)}
                    foot={figures.share === null ? 'Noch keine Einnahmen' : figures.share + ' % der Einnahmen'}
                  />
                  <Kpi label="Einnahmen" value={euro(figures.income)} foot={plural(figures.incomeCount, 'Buchung', 'Buchungen')} />
                  <Kpi label="Ausgaben" value={euro(figures.expense)} foot={plural(figures.expenseCount, 'Buchung', 'Buchungen')} />
                </KpiRow>
                <Card
                  title="Monate"
                  action={
                    figures.best !== null && (
                      <span className="small-print">
                        Stärkster Monat: {monthNames[figures.best]}, {euro(figures.months[figures.best]!.income)}
                      </span>
                    )
                  }
                >
                  <div className="report-chart">
                    <BarChart
                      label={'Einnahmen und Ausgaben je Monat ' + year}
                      series={series}
                      onSelect={openMonth}
                      bars={figures.months.map((item, index) => ({
                        label: monthNames[index]!.slice(0, 3),
                        name: monthNames[index]!,
                        values: [item.income, item.expense],
                        current: index === currentMonth,
                      }))}
                    />
                    <p className="small-print no-print">Tippe auf einen Monat, um den Monatsbericht zu öffnen.</p>
                  </div>
                </Card>
                <Card flush>
                  <details className="fold">
                    <summary>Zahlen je Monat</summary>
                    <div className="row month-line month-head" aria-hidden="true">
                      <span>Monat</span>
                      <span className="num">Einnahmen</span>
                      <span className="num">Ausgaben</span>
                      <span className="num">Überschuss</span>
                    </div>
                    <ul className="plain-list">
                      {figures.months.map(
                        (item, index) =>
                          item.count > 0 && (
                            <li key={index}>
                              <Link className="row month-line" to={'month?monat=' + monthKey(year, index)}>
                                <strong>{monthNames[index]}</strong>
                                {(
                                  [
                                    ['Einnahmen', item.income],
                                    ['Ausgaben', item.expense],
                                    ['Überschuss', item.income - item.expense],
                                  ] as const
                                ).map(([name, cent]) => (
                                  <span key={name} className="num">
                                    <span className="part-name">{name}</span>
                                    {euro(cent)}
                                  </span>
                                ))}
                              </Link>
                            </li>
                          ),
                      )}
                    </ul>
                    {!figures.count && <Empty title="Noch keine Buchungen in diesem Jahr" />}
                  </details>
                </Card>
                <div className="two-columns">
                  <div className="stack">
                    <Card title="Ausgaben nach Kategorie">
                      {figures.categories.length ? (
                        <ul className="ko-ledger category-list">
                          {figures.categories.map(item => (
                            <li key={item.name}>
                              <span>
                                {item.name}
                                <span className="ko-progress">
                                  <span style={{ width: (item.amount / figures.categories[0]!.amount) * 100 + '%' }} />
                                </span>
                              </span>
                              <span className="num">
                                {euro(item.amount)} <small className="ko-subtle">{item.percent} %</small>
                              </span>
                            </li>
                          ))}
                          <li className="total">
                            <span>Summe Ausgaben</span>
                            <span className="num">{euro(figures.expense)}</span>
                          </li>
                        </ul>
                      ) : (
                        <Empty title="Noch keine Ausgaben in diesem Jahr" />
                      )}
                    </Card>
                    <TaxLimit year={year} facts />
                  </div>
                  <AnnualPreparation year={year} />
                </div>
                <Card flush className="print-break">
                  <details className="fold">
                    <summary>
                      Alle Buchungen {year} <span className="ko-count">{rows.length}</span>
                    </summary>
                    {rows.length ? (
                      <EntryList key={year} entries={rows} all={printing} />
                    ) : (
                      <Empty title="Noch keine Buchungen in diesem Jahr" />
                    )}
                  </details>
                </Card>
                <Callout>
                  <p>
                    <strong>Für die weitere Bearbeitung</strong>
                  </p>
                  <p>
                    Diese Übersicht beruht auf deinen erfassten Zahlungen. Sie bereitet die Steuererklärung vor und ist keine amtliche EÜR.
                    Abschreibungen, Privatanteile und weitere steuerliche Anpassungen sind gegebenenfalls zusätzlich zu prüfen. Der
                    Überschuss ist nur eine Rechengröße.
                  </p>
                </Callout>
                {dialog === 'export' && (
                  <ExportDialog year={year} figures={figures} onIncome={() => setDialog('income')} onClose={() => setDialog(null)} />
                )}
              </>
            )
          }
        </Loaded>
        <Card flush title="Mehr dazu" className="no-print">
          <ul className="plain-list">
            {(
              [
                ['month', 'Monatsbericht', 'Zahlungen, offene Rechnungen und Monats-Check'],
                ['assets', 'Anlagen', 'Deine Ausrüstung und ihre Abschreibung'],
                ['history', 'Historie', 'Was wann geändert wurde, mit Vorher und Nachher'],
              ] as const
            ).map(([to, name, text]) => (
              <li key={to}>
                <Link className="row" to={to}>
                  <span className="row-main">
                    <span className="row-title">{name}</span>
                    <span className="row-meta">{text}</span>
                  </span>
                  <span className="row-right ko-subtle" aria-hidden="true">
                    ›
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {dialog === 'income' && <IncomeDialog year={year} onClose={() => setDialog(null)} />}
    </>
  );
}
