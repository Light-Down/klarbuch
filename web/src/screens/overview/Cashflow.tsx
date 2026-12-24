// Verlauf des Jahres: aufgelaufener Überschuss mit Prognose oder Einnahmen und Ausgaben. Ein Tipp auf den Monat zeigt die Zahlen dazu.
import { useEffect, useRef, useState } from 'react';
import { euro, euroWhole, monthNames } from '../../lib/format';
import { BarChart, Card, Link, Money, Segment } from '../../ui';
import { Facts, monthKey } from '../entries/parts';
import { cashflow, monthShort, scale, type Month, type Point } from './figures';

const series = [
  { name: 'Einnahmen', color: 'var(--positive)' },
  { name: 'Ausgaben', color: 'var(--chart-2)' },
];

export function Cashflow({ months, year, focus, day }: { months: Month[]; year: number; focus: number; day: string }) {
  const [view, setView] = useState<'line' | 'bars'>('line'),
    [chosen, setChosen] = useState<number | null>(null);
  const { first, last, shown, points, averaged } = cashflow(months, year, day),
    forecast = points.filter(point => point.forecast);
  const visible = view === 'line' ? points.map(point => point.month) : shown,
    wanted = chosen ?? focus,
    selected = visible.includes(wanted) ? wanted : visible.includes(focus) ? focus : last;
  const point = points.find(item => item.month === selected)!,
    month = months[selected]!;
  return (
    <Card
      className="ov-chart"
      title={
        <>
          Jahresverlauf{' '}
          <small className="ko-subtle">
            {monthShort(first)} bis {monthShort(last)} {year}
            {forecast.length > 0 && view === 'line' && ', Prognose bis ' + monthShort(forecast.at(-1)!.month)}
          </small>
        </>
      }
      action={
        <Segment
          label="Ansicht"
          value={view}
          onValue={setView}
          options={[
            ['line', 'Überschuss'],
            ['bars', 'Ein und aus'],
          ]}
        />
      }
    >
      {view === 'line' ? (
        <LineChart points={points} selected={selected} onSelect={setChosen} from={monthShort(first)} />
      ) : (
        <BarChart
          label={'Einnahmen und Ausgaben ' + year}
          series={series}
          selected={shown.indexOf(selected)}
          onSelect={index => setChosen(shown[index]!)}
          bars={shown.map(index => ({
            label: monthShort(index),
            name: monthNames[index]!,
            values: [months[index]!.income, months[index]!.expense],
            current: index === focus,
          }))}
        />
      )}
      <div className="ov-month" aria-live="polite">
        <strong>
          {monthNames[selected]} {year}
          {point.forecast && ' (Prognose)'}
        </strong>
        {point.forecast ? (
          <p className="ko-muted">
            Überschuss bis dahin etwa <Money cent={Math.round(point.total)} />, gerechnet mit dem Schnitt der letzten {averaged} Monate.
          </p>
        ) : (
          <>
            <Facts
              rows={(
                [
                  ['Einnahmen', month.income],
                  ['Ausgaben', month.expense],
                  ['Überschuss', month.income - month.expense],
                  ['Seit ' + monthShort(first), point.total],
                ] as const
              ).map(([name, cent]) => [name, <Money cent={cent} />] as const)}
            />
            <Link kind="secondary" small to={'entries?monat=' + monthKey(year, selected)}>
              Buchungen im {monthNames[selected]}
            </Link>
          </>
        )}
      </div>
    </Card>
  );
}

const height = 210,
  left = 54,
  right = 14,
  top = 12,
  bottom = 28;
function LineChart({
  points,
  selected,
  onSelect,
  from,
}: {
  points: Point[];
  selected: number;
  onSelect: (month: number) => void;
  from: string;
}) {
  const box = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(560);
  useEffect(() => {
    const element = box.current!,
      observer = new ResizeObserver(() => {
        if (element.clientWidth) setWidth(element.clientWidth);
      });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { from: low, to: high, ticks } = scale(points.map(point => point.total));
  const step = (width - left - right) / points.length,
    x = (index: number) => left + step * (index + 0.5),
    y = (value: number) => top + ((height - top - bottom) * (high - value)) / (high - low);
  const path = (list: [Point, number][]) =>
    list.map(([point, index], at) => (at ? 'L' : 'M') + x(index).toFixed(1) + ' ' + y(point.total).toFixed(1)).join(' ');
  const all = points.map((point, index): [Point, number] => [point, index]),
    real = all.filter(([point]) => !point.forecast),
    ahead = all.slice(real.length - 1),
    line = path(real);
  return (
    <figure className="ko-chart ov-line" aria-label={'Aufgelaufener Überschuss seit ' + from}>
      <figcaption className="ko-chart__legend">
        <span>
          <i style={{ background: 'var(--chart-1)' }} />
          Überschuss seit {from}
        </span>
        {ahead.length > 1 && (
          <span>
            <i style={{ background: 'var(--chart-3)' }} />
            Prognose
          </span>
        )}
      </figcaption>
      <div className="ov-plot" ref={box} style={{ height }}>
        <svg viewBox={'0 0 ' + width + ' ' + height} style={{ height }} aria-hidden="true">
          {ticks.map(value => (
            <g key={value}>
              <line className={value === 0 && low < 0 ? 'grid ov-zero' : 'grid'} x1={left} x2={width - right} y1={y(value)} y2={y(value)} />
              <text className="axis" x={left - 8} y={y(value) + 4} textAnchor="end">
                {euroWhole(value)}
              </text>
            </g>
          ))}
          {real.length > 1 && (
            <path
              className="area-1"
              d={line + ' L' + x(real.length - 1).toFixed(1) + ' ' + y(0) + ' L' + x(0).toFixed(1) + ' ' + y(0) + 'Z'}
            />
          )}
          {ahead.length > 1 && <path className="line-2" d={path(ahead)} />}
          <path className="line-1" pathLength={1000} d={line} />
          {all.map(([point, index]) => (
            <g key={point.month}>
              <text className={point.month === selected ? 'axis ov-now' : 'axis'} x={x(index)} y={height - 8} textAnchor="middle">
                {monthShort(point.month)}
              </text>
              {(!point.forecast || point.month === selected) && (
                <circle className="dot" cx={x(index)} cy={y(point.total)} r={point.month === selected ? 6 : 3.5} />
              )}
            </g>
          ))}
        </svg>
        <div className="ov-hits" style={{ left, right }}>
          {points.map(point => (
            <button
              key={point.month}
              type="button"
              aria-pressed={point.month === selected}
              aria-label={monthNames[point.month] + (point.forecast ? ', Prognose' : '') + ': Überschuss ' + euro(Math.round(point.total))}
              onClick={() => onSelect(point.month)}
            />
          ))}
        </div>
      </div>
    </figure>
  );
}
