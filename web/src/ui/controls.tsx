// Knöpfe und Eingaben. Klassen ko-… stammen aus dem Designsystem (ko.css).
import { useEffect, useId, useRef, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { euroInput, parseEuro } from '../lib/format';
import { followLink, pathOf } from '../lib/router';

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';
const buttonClass = (kind: Kind, small?: boolean, extra?: string) => ['ko-btn', 'ko-btn--' + kind, small && 'ko-btn--sm', extra].filter(Boolean).join(' ');

export function Button({ kind = 'secondary', small, busy, className, children, disabled, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; small?: boolean; busy?: boolean }) {
  return <button type={type} className={buttonClass(kind, small, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>{busy && <span className="ko-spinner" aria-hidden="true" />}{children}</button>;
}

/** Link zu einem Bildschirm der neuen Oberfläche: <Link to="invoices/123">. Mit kind sieht er wie ein Knopf aus. */
export function Link({ to, kind, small, className, onClick, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string; kind?: Kind; small?: boolean }) {
  return <a href={pathOf(to)} className={kind ? buttonClass(kind, small, className) : className} onClick={event => { onClick?.(event); followLink(event); }} {...rest} />;
}

/** Weg zurück zur Liste über einer Einzelansicht, überall gleich. */
export function BackLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return <Link to={to} className={className ? 'back-link ' + className : 'back-link'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>{children}</Link>;
}

/** Beschriftung, Hinweis und Fehler um ein Eingabefeld. children bekommt die id für das Feld. */
export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null | undefined; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={['ko-field', error && 'ko-field--error', className].filter(Boolean).join(' ')}>
      <label className="ko-field__label" htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <span className="ko-field__error" role="alert">{error}</span> : hint && <span className="ko-field__hint">{hint}</span>}
    </div>
  );
}

interface FieldProps { label: ReactNode; hint?: ReactNode; error?: string | null | undefined; fieldClass?: string }
const fieldProps = ({ label, hint, error, fieldClass }: FieldProps) => ({ label, hint, error, ...(fieldClass && { className: fieldClass }) });

export function TextField({ label, hint, error, fieldClass, value, onValue, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & FieldProps & { value: string; onValue: (value: string) => void }) {
  return <Field {...fieldProps({ label, hint, error, ...(fieldClass && { fieldClass }) })}>{id => <input id={id} className="ko-input" value={value} onChange={event => onValue(event.target.value)} aria-invalid={error ? true : undefined} {...rest} />}</Field>;
}
export const DateField = (props: Omit<Parameters<typeof TextField>[0], 'type'>) => <TextField type="date" {...props} />;

export function TextArea({ label, hint, error, fieldClass, value, onValue, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & FieldProps & { value: string; onValue: (value: string) => void }) {
  return <Field {...fieldProps({ label, hint, error, ...(fieldClass && { fieldClass }) })}>{id => <textarea id={id} className="ko-textarea" value={value} onChange={event => onValue(event.target.value)} aria-invalid={error ? true : undefined} {...rest} />}</Field>;
}

export function Select({ label, hint, error, fieldClass, value, onValue, options, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & FieldProps & { value: string; onValue: (value: string) => void; options: readonly (readonly [value: string, name: string])[] }) {
  return <Field {...fieldProps({ label, hint, error, ...(fieldClass && { fieldClass }) })}>{id => <select id={id} className="ko-input" value={value} onChange={event => onValue(event.target.value)} {...rest}>{options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>}</Field>;
}

/** Betrag in Cent. onValue bekommt null, solange das Feld leer oder ungültig ist. */
export function MoneyField({ label, hint, error, fieldClass, value, onValue, onBlur, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & FieldProps & { value: number | null; onValue: (cent: number | null) => void }) {
  const [text, setText] = useState(() => euroInput(value)), invalid = text.trim() !== '' && parseEuro(text) === null;
  // Von außen geänderter Wert (z. B. Vorschlag übernommen): Anzeige nachziehen, laufende Eingabe nicht stören.
  useEffect(() => { setText(shown => parseEuro(shown) === value ? shown : value === null ? (parseEuro(shown) === null ? shown : '') : euroInput(value)); }, [value]);
  return (
    <Field {...fieldProps({ label, hint, error: error ?? (invalid ? 'Bitte einen Betrag wie 12,50 eingeben.' : null), ...(fieldClass && { fieldClass }) })}>{id =>
      <span className="ko-input-wrap"><input id={id} className="ko-input ko-input--amount" inputMode="decimal" autoComplete="off" placeholder="0,00" value={text}
        onChange={event => { setText(event.target.value); onValue(parseEuro(event.target.value)); }}
        onBlur={event => { const cent = parseEuro(text); if (cent !== null) setText(euroInput(cent)); onBlur?.(event); }} {...rest} /><span className="ko-input__suffix">€</span></span>}
    </Field>
  );
}

export function Toggle({ children, checked, onValue, disabled }: { children: ReactNode; checked: boolean; onValue: (on: boolean) => void; disabled?: boolean }) {
  return <label className="ko-toggle"><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onValue(event.target.checked)} /><span>{children}</span></label>;
}
export function Checkbox({ children, checked, onValue, disabled }: { children: ReactNode; checked: boolean; onValue: (on: boolean) => void; disabled?: boolean }) {
  return <label className="checkbox"><input type="checkbox" className="ko-check" checked={checked} disabled={disabled} onChange={event => onValue(event.target.checked)} /><span>{children}</span></label>;
}

/** Leiste, die am Handy seitlich scrollt, statt über den Rand zu ragen. Wo noch etwas folgt, läuft sie weich aus (ui.css). */
function Strip({ chosen, children }: { chosen: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = box.current!, mark = () => {
      const left = scroll.scrollLeft > 4, right = scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 4;
      if (left || right) scroll.dataset.more = left && right ? 'both' : left ? 'left' : 'right'; else delete scroll.dataset.more;
    };
    const watch = new ResizeObserver(mark); watch.observe(scroll); watch.observe(scroll.firstElementChild!); // Zahlen in den Beschriftungen kommen oft erst nach dem Laden dazu
    scroll.addEventListener('scroll', mark, { passive: true }); return () => { watch.disconnect(); scroll.removeEventListener('scroll', mark); };
  }, []);
  // Die gewählte Auswahl in die Mitte rücken, auch wenn sich die Breite noch ändert.
  useEffect(() => {
    const scroll = box.current!, center = () => {
      const button = scroll.querySelector<HTMLElement>('[aria-pressed=true], [aria-current=page]');
      if (button && scroll.scrollWidth > scroll.clientWidth) scroll.scrollLeft += button.getBoundingClientRect().left - scroll.getBoundingClientRect().left - (scroll.clientWidth - button.offsetWidth) / 2;
    };
    const watch = new ResizeObserver(center); watch.observe(scroll.firstElementChild!); center(); return () => watch.disconnect();
  }, [chosen]);
  return <div ref={box} className="segment-scroll">{children}</div>;
}

/** Umschalter zwischen wenigen Möglichkeiten: Reiter eines Bildschirms und Filter. */
export function Segment<T extends string>({ label, value, onValue, options }: { label: string; value: T; onValue: (value: T) => void; options: readonly (readonly [value: T, name: ReactNode])[] }) {
  return <Strip chosen={value}><div className="ko-segment" role="group" aria-label={label}>{options.map(([key, name]) => <button key={key} type="button" aria-pressed={key === value} onClick={() => onValue(key)}>{name}</button>)}</div></Strip>;
}

/** Wechsel zwischen verwandten Bildschirmen (CRM, Finanzen). Nur am Handy, am Rechner steht das in der Seitenleiste. */
export const ScreenTabs = ({ label, current, tabs }: { label: string; current: string; tabs: readonly { id: string; to: string; name: string; full?: string; count?: number }[] }) => (
  <nav className="screen-tabs" aria-label={label}><Strip chosen={current}><div className="ko-segment">{tabs.map(tab => (
    <Link key={tab.id} to={tab.to} aria-current={tab.id === current ? 'page' : undefined} aria-label={tab.full}>{tab.name}{!!tab.count && <span className="ko-count">{tab.count}</span>}</Link>
  ))}</div></Strip></nav>
);

export function SearchField({ label, value, onValue, placeholder = 'Suchen …' }: { label: string; value: string; onValue: (value: string) => void; placeholder?: string }) {
  return (
    <div className="ko-search" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={event => onValue(event.target.value)} />
      {value && <button type="button" className="ko-search__clear" aria-label="Suche leeren" onClick={() => onValue('')}>×</button>}
    </div>
  );
}

/** Dateiauswahl als Knopf. capture öffnet am Handy direkt die Kamera. */
export function FileButton({ children, onFiles, accept, multiple, capture, kind = 'secondary', small, busy }: { children: ReactNode; onFiles: (files: File[]) => void; accept?: string; multiple?: boolean; capture?: boolean; kind?: Kind; small?: boolean; busy?: boolean }) {
  return (
    <label className={buttonClass(kind, small, 'file-button')} aria-busy={busy || undefined}>
      {busy && <span className="ko-spinner" aria-hidden="true" />}{children}
      <input type="file" className="visually-hidden" accept={accept} multiple={multiple} disabled={busy} {...(capture && { capture: 'environment' as const })}
        onChange={event => { const files = [...event.target.files ?? []]; event.target.value = ''; if (files.length) onFiles(files); }} />
    </label>
  );
}
