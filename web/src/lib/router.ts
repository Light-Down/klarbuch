// Kleine Adressverwaltung: /neu/ ist die Startseite, /neu/<bildschirm> ein Bildschirm.
import { useSyncExternalStore, type MouseEvent } from 'react';

const base = '/neu/', listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
addEventListener('popstate', notify);

export const pathOf = (screen: string) => base + screen;
const current = () => location.pathname.startsWith(base) ? location.pathname.slice(base.length).replace(/\/$/, '') : '';
export const useScreen = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, current);

/** Für onClick an normalen Links: Neuer Tab, Mittelklick usw. bleiben beim Browser. */
export function followLink(event: MouseEvent<HTMLAnchorElement>) {
  const link = event.currentTarget;
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !link.pathname.startsWith(base) || link.origin !== location.origin) return;
  event.preventDefault();
  if (link.pathname !== location.pathname) history.pushState(null, '', link.href);
  notify(); scrollTo(0, 0);
}
