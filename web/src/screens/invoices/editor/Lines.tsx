import { useEffect, useRef } from 'react';
import { euro } from '../../../lib/format';
import { Button, MoneyField, TextField } from '../../../ui';
import { Icon } from '../parts';
import { wordingOf, type Brand } from './brands';
import { lineTotal } from './calc';
import { lineItem, maxLines, newLine, type Line, type Problems } from './draft';


/** Positionen der Rechnung: bearbeiten, hinzufügen, nach oben oder unten schieben, löschen. */
export function Lines({ lines, onLines, problems, brand, onPackages }: { lines: Line[]; onLines: (lines: Line[]) => void; problems: Problems; brand: Brand | undefined; onPackages: () => void }) {
  const list = useRef<HTMLOListElement>(null), focusOn = useRef<{ key: string; what: string } | null>(null);
  useEffect(() => {
    if (!focusOn.current) return;
    const row = list.current?.querySelector(`[data-line="${focusOn.current.key}"]`);
    let target = row?.querySelector<HTMLElement>(focusOn.current.what) ?? null;
    if (target instanceof HTMLButtonElement && target.disabled) target = row?.querySelector<HTMLElement>('.line-move:not(:disabled)') ?? null;
    target?.focus(); focusOn.current = null;
  });
  const change = (key: string, part: Partial<Line>) => onLines(lines.map(line => line.key === key ? { ...line, ...part } : line));
  const move = (index: number, by: -1 | 1) => {
    const next = [...lines], [line] = next.splice(index, 1);
    next.splice(index + by, 0, line!); focusOn.current = { key: line!.key, what: by < 0 ? '.line-up' : '.line-down' };
    onLines(next);
  };
  const add = () => { const line = newLine(); focusOn.current = { key: line.key, what: 'input' }; onLines([...lines, line]); };
  return (
    <div className="line-editor">
      <ol className="invoice-lines" ref={list}>{lines.map((line, index) => {
        const name = 'Position ' + (index + 1), error = (part: string) => problems[line.key + '-' + part];
        return (
          <li key={line.key} data-line={line.key} className="invoice-line" aria-label={name}>
            <TextField label="Leistung" fieldClass="line-description" maxLength={300} placeholder={wordingOf(brand).placeholder} value={line.description} onValue={description => change(line.key, { description })} error={error('description')} />
            <TextField label="Menge" fieldClass="line-quantity" inputMode="decimal" autoComplete="off" value={line.quantity} onValue={quantity => change(line.key, { quantity })} error={error('quantity')} />
            <TextField label="Einheit" fieldClass="line-unit" maxLength={30} placeholder="Std." value={line.unit} onValue={unit => change(line.key, { unit })} />
            <MoneyField label="Einzelpreis" fieldClass="line-price" value={line.price} onValue={price => change(line.key, { price })} error={error('price')} />
            <div className="line-foot">
              <strong className="line-sum num" aria-label={'Summe ' + name}>{euro(lineTotal(lineItem(line)))}</strong>
              <span className="line-tools">
                {([['up', 'oben', -1, 0], ['down', 'unten', 1, lines.length - 1]] as const).map(([icon, where, by, end]) => (
                  <button key={icon} type="button" className={'line-tool line-move line-' + icon} aria-label={name + ' nach ' + where} disabled={index === end} onClick={() => move(index, by)}><Icon name={icon} /></button>
                ))}
                <button type="button" className="line-tool line-remove" aria-label={name + ' entfernen'} title={lines.length === 1 ? 'Mindestens eine Position ist erforderlich.' : undefined} disabled={lines.length === 1} onClick={() => onLines(lines.filter(other => other.key !== line.key))}><Icon name="trash" /></button>
              </span>
            </div>
          </li>
        );
      })}</ol>
      <div className="actions">
        <Button disabled={lines.length >= maxLines} onClick={add}>Position hinzufügen</Button>
        {brand && <Button onClick={onPackages}>Paket auswählen</Button>}
        {lines.length >= maxLines && <span className="ko-muted">Maximal 50 Positionen.</span>}
      </div>
    </div>
  );
}
