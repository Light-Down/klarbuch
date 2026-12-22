// Breite des Fensters. 900 px ist die Grenze zwischen Handy und Rechner, dieselbe wie im Rahmen (shell.css).
import { useCallback, useSyncExternalStore } from 'react';

/** true, wenn das Fenster mindestens so breit ist. Ohne Angabe: Rechner (Tabellen, alle Knöpfe) statt Handy (Listen, Menü). */
export function useWide(from = 901) {
  const subscribe = useCallback((listener: () => void) => { const media = matchMedia('(min-width: ' + from + 'px)'); media.addEventListener('change', listener); return () => media.removeEventListener('change', listener); }, [from]);
  return useSyncExternalStore(subscribe, () => matchMedia('(min-width: ' + from + 'px)').matches);
}
