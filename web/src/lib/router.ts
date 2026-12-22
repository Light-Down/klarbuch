// Kleine Adressverwaltung: /neu/ ist die Startseite, /neu/<bildschirm>[/<teil>…][?…] ein Bildschirm.
import { useSyncExternalStore, type MouseEvent } from 'react';

const base = '/neu/', listeners = new Set<() => void>();
type Guard = () => Promise<boolean>;
let guard: Guard | null = null;

/**
 * Verlauf: Jeder Eintrag trägt ein Kennzeichen (key). Offene Ebenen (Dialoge, Blätter) liegen als eigene Einträge mit
 * derselben Adresse darüber (layer 1, 2 …). So schließt die Zurück-Taste erst die oberste Ebene und verlässt dann die Seite.
 */
interface Entry { key?: string; layer?: number }
const entry = () => (history.state ?? {}) as Entry, depth = () => entry().layer ?? 0, newKey = () => Math.random().toString(36).slice(2);
if (!entry().key) history.replaceState({ key: newKey() }, '');
let shown = location.href, shownKey = entry().key!;

const current = () => location.pathname.startsWith(base) ? location.pathname.slice(base.length).replace(/\/$/, '') + location.search : '';
const notify = () => { shown = location.href; shownKey = entry().key ?? ''; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const layers: (() => void)[] = [];
let going: { keep: boolean; fallback: number } | null = null, planned = 0;
/** Selbst im Verlauf springen. keep: Es bleibt dieselbe Seite, nur Ebenen fallen weg. */
function travel(by: number, keep: boolean) { going = { keep, fallback: window.setTimeout(arrive, 1500) }; history.go(by); }
function arrive() {
  if (!going) return;
  const { keep, fallback } = going; going = null; clearTimeout(fallback);
  if (keep) stay(); else if (depth() && !layers.length) travel(-depth(), false); else notify();
  settle();
}
/** Bleibt auf der gezeigten Seite: Adresse mitnehmen, die sich bei offener Ebene geändert hat. */
function stay() {
  if (entry().key !== shownKey) history.pushState({ key: shownKey }, '', shown);
  else if (location.href !== shown) history.replaceState(history.state, '', shown);
}
/** Gleicht den Verlauf an die offenen Ebenen an. */
function settle() {
  if (going) return;
  for (let have = depth(); have < layers.length;) history.pushState({ key: shownKey, layer: ++have }, '', location.href);
  if (depth() > layers.length) travel(layers.length - depth(), true);
}
// Erst nach dem laufenden Klick: Wechselt ein Dialog zum nächsten, bleibt der Eintrag einfach stehen.
const settleSoon = () => { if (!planned) planned = window.setTimeout(() => { planned = 0; settle(); }); };
async function settled() { do await new Promise(resolve => setTimeout(resolve, 5)); while (going || planned); }

/** Meldet eine offene Ebene an. close soll sie schließen, darf aber auch erst fragen. Gibt das Abmelden zurück. */
export function addLayer(close: () => void) {
  const layer = () => close();
  layers.push(layer); settle();
  return () => { layers.splice(layers.indexOf(layer), 1); settleSoon(); };
}

addEventListener('popstate', () => {
  if (going) { arrive(); return; }
  if (layers.length) {
    const back = depth() < layers.length;
    stay(); if (back) layers.at(-1)!();
    settleSoon(); return;
  }
  if (guard) {
    // Zurück-Taste mit ungespeicherten Eingaben: erst fragen, bis dahin auf der Seite bleiben.
    const leave = guard;
    history.pushState({ key: shownKey }, '', shown);
    void leave().then(async yes => { if (!yes) return; guard = null; await settled(); travel(-1, false); });
    return;
  }
  if (depth()) travel(-depth(), false); // übrig gebliebener Eintrag eines längst geschlossenen Dialogs
  else notify();
});
if (depth()) travel(-depth(), true); // neu geladen, während ein Dialog offen war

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
  if (guard && !force) { if (!await guard()) return false; await settled(); } else if (going) await settled();
  if (!replace) guard = null;
  if (location.pathname + location.search !== url) {
    if (replace) history.replaceState(history.state, '', url);
    // Aus einem Dialog heraus: dessen Eintrag wird zur neuen Seite, „Zurück“ führt zur Seite darunter.
    else history[depth() ? 'replaceState' : 'pushState']({ key: newKey() }, '', url);
  }
  notify();
  if (!replace) scrollTo(0, 0);
  return true;
}

/** Ändert einzelne Suchangaben der Adresse, ohne neuen Eintrag im Verlauf. null entfernt die Angabe. */
export function setQuery(changes: Record<string, string | null>) {
  const query = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(changes)) { if (value === null || value === '') query.delete(key); else query.set(key, value); }
  const text = query.toString();
  history.replaceState(history.state, '', location.pathname + (text ? '?' + text : ''));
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
