// Drucken und „Als PDF sichern“ des Browsers: immer hell, ohne Navigation, mit allen Zeilen und aufgeklappten Bereichen.
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import './print.css';

/** true, während gedruckt wird. Bildschirme zeigen dann alle Zeilen statt nur der ersten. */
export function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    let theme: string | undefined, opened: HTMLDetailsElement[] = [];
    const before = () => {
      if (theme !== undefined) return;
      theme = root.dataset.theme ?? 'dark'; root.dataset.theme = 'light';
      flushSync(() => setPrinting(true));
      opened = [...document.querySelectorAll<HTMLDetailsElement>('main details:not([open])')];
      for (const item of opened) item.open = true;
    };
    const after = () => {
      if (theme === undefined) return;
      root.dataset.theme = theme; theme = undefined;
      for (const item of opened) item.open = false;
      setPrinting(false);
    };
    addEventListener('beforeprint', before); addEventListener('afterprint', after);
    return () => { after(); removeEventListener('beforeprint', before); removeEventListener('afterprint', after); };
  }, []);
  return printing;
}
