// Kleine Adressverwaltung: /neu/ ist die Startseite, /neu/<bildschirm>[/<teil>…][?…] ein Bildschirm.
import { useSyncExternalStore, type MouseEvent } from 'react';

const base = '/neu/', listeners = new Set<() => void>();
type Guard = () => Promise<boolean>;
let guard: Guard | null = null, shown = location.href;

const current = () => location.pathname.startsWith(base) ? location.pathname.slice(base.length).replace(/\/$/, '') + location.search : '';
const notify = () => { shown = location.href; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

addEventListener('popstate', async () => {
  if (!guard) { notify(); return; }
  // Zurück-Taste mit ungespeicherten Eingaben: erst fragen, bis dahin auf der Seite bleiben.
  const target = location.href, leave = guard;
  history.pushState(null, '', shown);
  if (await leave()) { guard = null; history.replaceState(null, '', target); notify(); }
});

/** Adresse eines Bildschirms, z. B. pathOf('invoices/123') oder pathOf('entries?art=expense'). */
export const pathOf = (screen: string) => base + screen;

/** Pfad hinter /neu/ samt Teilen und Suchangaben. Die Zuordnung zum Bildschirm macht routeOf() in shell/areas.tsx. */
export function usePath() {
  const full = useSyncExternalStore(subscribe, current), [path = '', search = ''] = full.split('?');
  return { path, query: new URLSearchParams(search) };
}

/** Wechselt den Bildschirm. `replace` ersetzt den Eintrag im Verlauf (Filter, Reiter), sonst führt „Zurück“ hierher zurück. */
export async function navigate(screen: string, { replace = false, force = false } = {}) {
  const url = pathOf(screen);
  if (guard && !force) { if (!await guard()) return false; }
  if (!replace) guard = null;
  if (location.pathname + location.search !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
  notify();
  if (!replace) scrollTo(0, 0);
  return true;
}

/** Ändert einzelne Suchangaben der Adresse, ohne neuen Eintrag im Verlauf. null entfernt die Angabe. */
export function setQuery(changes: Record<string, string | null>) {
  const query = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(changes)) { if (value === null || value === '') query.delete(key); else query.set(key, value); }
  const text = query.toString();
  history.replaceState(null, '', location.pathname + (text ? '?' + text : ''));
  notify();
}

/** Nur für useLeaveGuard (ui/overlays.tsx): Rückfrage vor dem Verlassen. */
export const setGuard = (next: Guard | null) => { guard = next; };

/** Für onClick an normalen Links: Neuer Tab, Mittelklick usw. bleiben beim Browser. */
export function followLink(event: MouseEvent<HTMLAnchorElement>) {
  const link = event.currentTarget;
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || !link.pathname.startsWith(base) || link.origin !== location.origin) return;
  event.preventDefault();
  void navigate(link.pathname.slice(base.length) + link.search);
}
