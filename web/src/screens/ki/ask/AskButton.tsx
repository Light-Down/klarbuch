// Zugang zu „Frag Klarbuch“ im Rahmen. Das Fenster selbst wird erst beim ersten Öffnen geladen.
import { lazy, Suspense, useEffect } from 'react';
import { ErrorBoundary } from '../../../shell/ErrorBoundary';
import './button.css';
import { openAsk, useAsk } from './store';

const AskPanel = lazy(() => import('./AskPanel'));

export const Path = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const Spark = () => (
  <Path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
);

/** Kopfleiste: am Rechner ein Feld mit Kürzel „/“, am Handy ein runder Knopf. */
export const AskButton = () => (
  <button type="button" className="ask-button" aria-label="Frag Klarbuch" aria-haspopup="dialog" onClick={openAsk}>
    <Spark /><span>Frag Klarbuch …</span><kbd aria-hidden="true">/</kbd>
  </button>
);

/** Einmal im Rahmen: zeigt das Fenster und öffnet es mit der Taste „/“. */
export function AskHost({ area }: { area: string }) {
  const { open } = useAsk();
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || (event.target as Element).closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
      event.preventDefault(); openAsk();
    };
    document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key);
  }, []);
  return open ? <ErrorBoundary><Suspense fallback={null}><AskPanel area={area} /></Suspense></ErrorBoundary> : null;
}
