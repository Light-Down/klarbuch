// Gemeinsames aller Fenster über der Seite (Dialog, Blatt „Mehr“, „Frag Klarbuch“): öffnen, Zurück-Taste, Fokus.
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { addLayer } from '../lib/router.ts';

let open: HTMLDialogElement[] = [];
const listeners = new Set<() => void>(), set = (next: typeof open) => { open = next; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Das oberste offene Fenster. Nur darin lässt sich etwas antippen, alles dahinter sperrt der Browser. */
export const useTopModal = () => useSyncExternalStore(subscribe, () => open.at(-1));

/** Öffnet das <dialog> mit dem Einblenden der Komponente. close wird auch von der Zurück-Taste aufgerufen, solange back nicht false ist. */
export function useModal(box: RefObject<HTMLDialogElement | null>, close: () => void, { back = true, focus }: { back?: boolean; focus?: () => void } = {}) {
  const latest = useRef({ close, focus });
  useEffect(() => { latest.current = { close, focus }; });
  useEffect(() => {
    const element = box.current!, before = document.activeElement;
    if (!element.open) element.showModal();
    // Sonst steht der Rahmen des Fokus gleich zu Beginn um das Kreuz zum Schließen.
    if (latest.current.focus) latest.current.focus(); else { element.tabIndex = -1; element.focus({ preventScroll: true }); }
    // Manche Browser schließen das Fenster bei wiederholtem Zurück ohne zu fragen. Dann regulär schließen oder wieder zeigen.
    const closed = () => { if (element.open || !element.isConnected) return; element.showModal(); latest.current.close(); };
    element.addEventListener('close', closed);
    const leave = back ? addLayer(() => latest.current.close()) : () => {};
    document.documentElement.classList.add('dialog-open'); set([...open, element]);
    return () => {
      element.removeEventListener('close', closed); element.close(); leave();
      set(open.filter(item => item !== element));
      if (!open.length) document.documentElement.classList.remove('dialog-open');
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [box, back]);
}
