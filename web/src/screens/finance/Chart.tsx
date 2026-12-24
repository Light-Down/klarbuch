// Ausgaben im Monatsverlauf, aufaddiert: dieser Monat gegen den Vormonat, gestrichelt die Hochrechnung bis Monatsende.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Finance } from '../../../../server/finance/calc.ts';
import { euro, euroWhole } from '../../lib/format';
import { Card } from '../../ui';
import { axis, projection } from './calc';
import { monthLong } from './parts';

export function SpendingChart({ data }: { data: Finance }) {
  const box = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(0),
    [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const { current, previous, days: monthDays } = data.series,
    projected = projection(data),
    days = Math.max(monthDays, previous.length),
    last = current.length;
  const { step, top } = axis(Math.max(1, ...current, ...previous, projected ?? 0));
  const name = monthLong(data.month),
    before = monthLong(data.summary.previous.month);
  const left = 6,
    right = 62,
    high = 12,
    height = Math.round(Math.min(280, Math.max(200, width * 0.42))),
    plotWidth = Math.max(1, width - left - right),
    plotHeight = height - high - 26;
  const x = (day: number) => left + (days === 1 ? 0 : ((day - 1) / (days - 1)) * plotWidth),
    y = (cent: number) => high + plotHeight - (cent / top) * plotHeight;
  const path = (values: number[]) =>
    values.map((cent, index) => (index ? 'L' : 'M') + x(index + 1).toFixed(1) + ' ' + y(cent).toFixed(1)).join('');

  const day = Math.min(days, picked ?? Math.max(1, last)),
    now = current[day - 1],
    then = previous[Math.min(day, previous.length) - 1];
  const values =
    [now === undefined ? null : name + ' ' + euro(now), then === undefined ? null : before + ' ' + euro(then)].filter(Boolean).join(', ') ||
    'noch keine Umsätze';
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setPicked(Math.min(days, Math.max(1, Math.round(((at - left) / plotWidth) * (days - 1)) + 1)));
  };
  const keys: Record<string, number> = { ArrowLeft: day - 1, ArrowRight: day + 1, Home: 1, End: days };
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);
  return (
    <Card title="Ausgaben im Monatsverlauf" action={<span className="ko-subtle">aufaddiert</span>}>
      <div className="ko-chart fin-chart">
        <dl className="fin-readout">
          <div>
            <dt>Bis zum</dt>
            <dd className="num">{day}.</dd>
          </div>
          <div>
            <dt>
              <i className="is-now" />
              {name}
            </dt>
            <dd className="num">{now === undefined ? 'noch offen' : euro(now)}</dd>
          </div>
          {previous.length > 0 && (
            <div>
              <dt>
                <i className="is-before" />
                {before}
              </dt>
              <dd className="num">{then === undefined ? '' : euro(then)}</dd>
            </div>
          )}
        </dl>
        <div
          ref={box}
          className="fin-plot"
          role="slider"
          tabIndex={0}
          aria-label={'Ausgaben im ' + name + ', Tag wählen'}
          aria-valuemin={1}
          aria-valuemax={days}
          aria-valuenow={day}
          aria-valuetext={'bis zum ' + day + '.: ' + values}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={event => {
            if (event.pointerType === 'mouse') setPicked(null);
          }}
          onKeyDown={event => {
            const next = keys[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setPicked(Math.min(days, Math.max(1, next)));
          }}
          style={{ height }}
        >
          {width > 0 && (
            <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
              {ticks.map(cent => (
                <g key={cent}>
                  <line className="grid" x1={left} x2={left + plotWidth} y1={y(cent)} y2={y(cent)} />
                  <text className="axis" x={width} y={y(cent) + 4} textAnchor="end">
                    {euroWhole(cent)}
                  </text>
                </g>
              ))}
              {[1, 5, 10, 15, 20, 25, monthDays].map(tick => (
                <text key={tick} className="axis" x={x(tick)} y={height - 6} textAnchor={tick === 1 ? 'start' : 'middle'}>
                  {tick}.
                </text>
              ))}
              {previous.length > 0 && <path className="fin-before" d={path(previous)} />}
              {projected !== null && last > 0 && (
                <>
                  <path className="line-2" d={`M${x(last)} ${y(current[last - 1]!)}L${x(monthDays)} ${y(projected)}`} />
                  <circle className="dot fin-projected" cx={x(monthDays)} cy={y(projected)} r="4" />
                </>
              )}
              {last > 0 && (
                <>
                  <path
                    className="area-1"
                    d={path(current) + `L${x(last).toFixed(1)} ${y(0).toFixed(1)}L${x(1).toFixed(1)} ${y(0).toFixed(1)}Z`}
                  />
                  <path className="line-1" pathLength="1000" d={path(current)} />
                </>
              )}
              {picked !== null && <line className="fin-cross" x1={x(day)} x2={x(day)} y1={high} y2={high + plotHeight} />}
              {now !== undefined && <circle className="dot" cx={x(day)} cy={y(now)} r="5" />}
            </svg>
          )}
        </div>
        {projected !== null && last > 0 && (
          <p className="fin-projection">
            <i aria-hidden="true" />
            Hochrechnung bis Monatsende: <b className="num">{euroWhole(projected)}</b>
          </p>
        )}
      </div>
    </Card>
  );
}
