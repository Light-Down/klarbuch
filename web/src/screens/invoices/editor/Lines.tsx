import { useEffect, useRef } from 'react';
import { euro } from '../../../lib/format';
import { Button, MoneyField, TextField } from '../../../ui';
import type { Brand } from './brands';
import { lineTotal } from './calc';
import { lineItem, maxLines, newLine, type Line, type Problems } from './draft';

const Icon = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;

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
  const placeholder = brand?.invoiceDesign === 'true-love-v1' ? 'z. B. Hochzeitsbegleitung · 8 Stunden inkl. Bildbearbeitung' : brand?.invoiceDesign === 'matchmaker-v1' ? 'z. B. Foto-Walk · 90 Minuten inkl. 15 bearbeiteter Fotos' : brand?.invoiceDesign === 'olenberg-media-v1' ? 'z. B. Fotoshooting · halber Tag, 20 bearbeitete Fotos' : 'z. B. Shooting oder Bildbearbeitung';
  return (
    <div className="line-editor">
      <ol className="invoice-lines" ref={list}>{lines.map((line, index) => {
        const name = 'Position ' + (index + 1), error = (part: string) => problems[line.key + '-' + part];
        return (
          <li key={line.key} data-line={line.key} className="invoice-line" aria-label={name}>
            <TextField label="Leistung" fieldClass="line-description" maxLength={300} placeholder={placeholder} value={line.description} onValue={description => change(line.key, { description })} error={error('description')} />
            <TextField label="Menge" fieldClass="line-quantity" inputMode="decimal" autoComplete="off" value={line.quantity} onValue={quantity => change(line.key, { quantity })} error={error('quantity')} />
            <TextField label="Einheit" fieldClass="line-unit" maxLength={30} placeholder="Std." value={line.unit} onValue={unit => change(line.key, { unit })} />
            <MoneyField label="Einzelpreis" fieldClass="line-price" value={line.price} onValue={price => change(line.key, { price })} error={error('price')} />
            <div className="line-foot">
              <strong className="line-sum num" aria-label={'Summe ' + name}>{euro(lineTotal(lineItem(line)))}</strong>
              <span className="line-tools">
                <button type="button" className="line-tool line-move line-up" aria-label={name + ' nach oben'} disabled={index === 0} onClick={() => move(index, -1)}><Icon path="m6 15 6-6 6 6" /></button>
                <button type="button" className="line-tool line-move line-down" aria-label={name + ' nach unten'} disabled={index === lines.length - 1} onClick={() => move(index, 1)}><Icon path="m6 9 6 6 6-6" /></button>
                <button type="button" className="line-tool line-remove" aria-label={name + ' entfernen'} title={lines.length === 1 ? 'Mindestens eine Position ist erforderlich.' : undefined} disabled={lines.length === 1} onClick={() => onLines(lines.filter(other => other.key !== line.key))}><Icon path="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></button>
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
