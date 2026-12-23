// Anzeige: Seitenkopf, Karten, Zustände, Kennzahlen, Status, Balkendiagramm.
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { euro, euroWhole } from '../lib/format';
import { navigate } from '../lib/router';
import { Button, Link } from './controls';
import { Menu } from './overlays';
import { useWide } from './wide';

interface HeadAction { name: string; to?: string; href?: string; download?: string; onSelect?: () => void; kind?: 'primary' | 'secondary' | 'ghost'; disabled?: boolean; busy?: boolean }
/**
 * Überschrift eines Bildschirms. children: der wichtigste Knopf, am Handy immer oben rechts neben dem Titel.
 * more: alles Weitere, am Rechner bis zu zwei Knöpfe davor, am Handy oder bei mehr Einträgen im Menü daneben. detail: Zusatz zum Titel (Jahr, Monat), am Handy nur vorgelesen.
 */
export function PageHead({ title, detail, lead, more = [], children }: { title: ReactNode; detail?: string; lead?: ReactNode; more?: HeadAction[]; children?: ReactNode }) {
  const wide = useWide() && more.filter(item => item.kind !== 'primary').length < 3;
  const button = ({ name, to, href, download, onSelect, kind = 'secondary', disabled, busy }: HeadAction) => to ? <Link key={name} to={to} kind={kind}>{name}</Link>
    : href ? <a key={name} className={'ko-btn ko-btn--' + kind} href={href} download={download}>{name}</a> : <Button key={name} kind={kind} disabled={disabled} busy={busy} onClick={onSelect}>{name}</Button>;
  const follow = ({ to, href, download, onSelect }: HeadAction) => {
    if (to) void navigate(to); else if (href) { const link = document.createElement('a'); link.href = href; link.download = download ?? ''; link.click(); } else onSelect?.();
  };
  const first = more.filter(item => item.kind === 'primary'), rest = more.filter(item => item.kind !== 'primary');
  return (
    <header className="page-head"><div><h1>{title}{detail && <span className="page-detail"> {detail}</span>}</h1>{lead && <p className="ko-muted">{lead}</p>}</div>
      {(children || more.length > 0) && <div className="page-actions">{wide && rest.map(button)}{children}{wide ? first.map(button) : more.length > 0 && <Menu label="Weitere Aktionen" items={[...first, ...rest].map(item => ({ name: item.name, disabled: item.disabled || item.busy, onSelect: () => follow(item) }))} />}</div>}
    </header>
  );
}

export const Card = ({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; /** Ohne Innenabstand, für Listen und Tabellen. */ flush?: boolean }) => (
  <section className={['ko-card', 'card-box', flush && 'card-flush', className].filter(Boolean).join(' ')}>
    {(title || action) && <div className="card-head">{title && <h2>{title}</h2>}{action}</div>}
    {children}
  </section>
);

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="ko-empty"><strong>{title}</strong>{children}</div>;

export const Skeleton = ({ lines = 3 }: { lines?: number }) => <div className="skeleton" role="status" aria-label="Wird geladen">{Array.from({ length: lines }, (_, index) => <span key={index} />)}</div>;

/** Zeigt Laden, Fehler mit „Erneut versuchen“ oder den Inhalt: <Loaded query={leads}>{rows => …}</Loaded> */
export function Loaded<T>({ query, children, lines }: { query: UseQueryResult<T, Error>; children: (data: T) => ReactNode; lines?: number }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <div className="ko-callout callout-bad" role="alert"><div><p>{query.error.message}</p><Button small busy={query.isFetching} onClick={() => void query.refetch()}>Erneut versuchen</Button></div></div>;
  return <Skeleton {...(lines && { lines })} />;
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'ai' | 'primary';
/** Kleiner Status mit Farbe. Der Text allein muss verständlich sein, Farbe nur zur Unterstützung. */
export const Status = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => <span className={'status status-' + tone}>{children}</span>;
export const Callout = ({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode }) => <div className={'ko-callout callout-' + tone}><div>{children}</div></div>;

/** Betrag mit Tabellenziffern. signed färbt: Einnahmen grün mit Plus, Ausgaben in Textfarbe mit Minus. */
export const Money = ({ cent, signed }: { cent: number; signed?: boolean }) => <span className={signed && cent > 0 ? 'num num--pos' : 'num'}>{signed && cent > 0 ? '+' : ''}{euro(cent)}</span>;

export const Kpi = ({ label, value, foot, hero }: { label: ReactNode; value: ReactNode; foot?: ReactNode; hero?: boolean }) => (
  <div className={hero ? 'ko-kpi ko-kpi--hero' : 'ko-kpi'}><span className="ko-label">{label}</span><strong className="ko-kpi__value">{value}</strong>{foot && <div className="ko-kpi__foot">{foot}</div>}</div>
);
export const KpiRow = ({ children }: { children: ReactNode }) => <div className="kpi-row">{children}</div>;

export function Meter({ value, max, warn, label }: { value: number; max: number; warn?: boolean; label: string }) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return <div className="ko-meter__track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><span className={warn ? 'ko-meter__fill ko-meter__fill--warn' : 'ko-meter__fill'} style={{ width: share * 100 + '%' }} /></div>;
}

/** Zeile einer Liste. Mit onClick oder als Kind eines Links ist die ganze Zeile antippbar. */
export function Row({ icon, title, meta, right, onClick, selected }: { icon?: ReactNode; title: ReactNode; meta?: ReactNode; right?: ReactNode; onClick?: () => void; selected?: boolean }) {
  const inner = <>{icon && <span className="row-icon" aria-hidden="true">{icon}</span>}<span className="row-main"><span className="row-title">{title}</span>{meta && <span className="row-meta">{meta}</span>}</span>{right && <span className="row-right">{right}</span>}</>;
  return onClick ? <button type="button" className="row" aria-pressed={selected} onClick={onClick}>{inner}</button> : <div className="row">{inner}</div>;
}

export interface Bar { label: string; name: string; values: number[]; current?: boolean }
/** Gruppierte Balken, z. B. Einnahmen und Ausgaben je Monat. Beträge in Cent. */
export function BarChart({ bars, series, label, onSelect, selected }: { bars: Bar[]; series: { name: string; color: string }[]; label: string; onSelect?: (index: number) => void; selected?: number }) {
  const top = Math.max(1, ...bars.flatMap(bar => bar.values)), step = 10 ** Math.floor(Math.log10(top)), max = Math.ceil(top / step * 2) / 2 * step;
  return (
    <figure className="bar-chart" aria-label={label}>
      <figcaption className="ko-chart__legend">{series.map(item => <span key={item.name}><i style={{ background: item.color }} />{item.name}</span>)}</figcaption>
      <div className="bar-area">
        <div className="bar-axis" aria-hidden="true">{[max, max / 2, 0].map(value => <span key={value}>{euroWhole(value)}</span>)}</div>
        <div className="bar-groups">{bars.map((bar, index) => {
          const text = bar.name + ': ' + series.map((item, at) => item.name + ' ' + euro(bar.values[at] ?? 0)).join(', ');
          const inner = <><span className="bar-pair">{bar.values.map((value, at) => <span key={at} style={{ height: Math.max(0, value) / max * 100 + '%', background: series[at]?.color }} />)}</span><span className={bar.current ? 'bar-label bar-now' : 'bar-label'}>{bar.label}</span></>;
          return onSelect ? <button key={index} type="button" className="bar-group" title={text} aria-label={text} aria-pressed={selected === index} onClick={() => onSelect(index)}>{inner}</button> : <span key={index} className="bar-group" role="img" title={text} aria-label={text}>{inner}</span>;
        })}</div>
      </div>
    </figure>
  );
}
