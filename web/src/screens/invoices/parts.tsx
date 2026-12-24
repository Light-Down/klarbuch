// Kleine Bausteine, die Liste und Einzelansicht teilen.
import type { AnchorHTMLAttributes } from 'react';
import { Button } from '../../ui';
import type { Item, State } from './logic';
import { stateName } from './logic';

const paths = {
  doc: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8m-8 4h5',
  alert: 'M12 9v4m0 4h.01M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  pen: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  flag: 'M4 22V4m0 0h13l-2 4 2 4H4',
  bank: 'M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18',
  back: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5'
} as const;
export const Icon = ({ name }: { name: keyof typeof paths }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;

const stateIcon = (state: State): keyof typeof paths => state === 'overdue' ? 'alert' : state === 'draft' ? 'pen' : 'doc';
export const ItemIcon = ({ item }: { item: Item }) => <span className={'ko-todo__icon' + (item.state === 'overdue' ? ' ko-todo__icon--bad' : item.state === 'draft' ? ' ko-todo__icon--warn' : '')}><Icon name={stateIcon(item.state)} /></span>;

export function StateBadge({ item }: { item: Item }) {
  // Eine Stornorechnung ist selbst nicht storniert, deshalb ohne durchgestrichenen Text.
  if (item.row.kind === 'cancellation') return <span className="ko-badge ko-badge--backfilled">Stornorechnung</span>;
  return <span className={'ko-badge ko-badge--' + item.state}>{stateName[item.state]}{item.overdue && ' · ' + item.lateDays + (item.lateDays === 1 ? ' Tag' : ' Tage')}</span>;
}

/** Öffnet ein Dokument des Servers (PDF, Vorschau) in einem neuen Tab. */
export const DocLink = ({ kind = 'secondary', className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { kind?: 'secondary' | 'ghost' }) => <a target="_blank" rel="noopener" className={'ko-btn ko-btn--' + kind + (className ? ' ' + className : '')} {...rest} />;


/** Fuß eines Formulars im Dialog: links abbrechen, rechts die Aktion. */
export const FormFoot = ({ onClose, action, kind = 'primary', busy, disabled }: { onClose: () => void; action: string; kind?: 'primary' | 'danger'; busy: boolean; disabled?: boolean }) => <>
  <Button onClick={onClose} disabled={busy}>Abbrechen</Button><Button kind={kind} type="submit" busy={busy} disabled={disabled}>{action}</Button>
</>;

export const emailField = { type: 'email', inputMode: 'email', autoCapitalize: 'off', autoComplete: 'off' } as const;

/** Springt zum ersten Feld mit Fehler, sobald es gezeichnet ist. */
export const focusProblem = (box: HTMLElement | null, selector = '[aria-invalid=true]') => requestAnimationFrame(() => {
  const field = box?.querySelector<HTMLElement>(selector), details = field?.closest('details');
  if (details) details.open = true;
  field?.focus({ preventScroll: true }); field?.scrollIntoView({ block: 'center' });
});
