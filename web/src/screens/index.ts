// Bildschirme, die es in der neuen Oberfläche schon gibt. Alles, was hier fehlt, öffnet die Navigation in der alten Ansicht.
//
// Neuer Bildschirm: Datei web/src/screens/<name>/screen.tsx mit einem default-Export anlegen, <name> wie in
// shell/areas.tsx (z. B. screens/crm/leads/screen.tsx). Mehr ist nicht nötig, eingetragen wird er von selbst.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ScreenId } from '../shell/areas';

/** rest: Teile der Adresse hinter dem Bildschirm, z. B. ['123', 'edit'] bei /neu/invoices/123/edit. */
export interface ScreenProps { rest: string[]; query: URLSearchParams }

type Module = { default: ComponentType<ScreenProps> };
const files = new Map(Object.entries(import.meta.glob<Module>('./**/screen.tsx')).map(([file, load]) => [file.slice(2, -'/screen.tsx'.length) as ScreenId, load])), loading = new Map<ScreenId, Promise<Module>>();
// Große Teile, die ein Bildschirm erst beim Öffnen nachlädt.
const parts = Object.values(import.meta.glob(['./invoices/editor/Editor.tsx', './invoices/send/SendDialog.tsx', './receipts/scan/ScanDialog.tsx', './ki/ask/AskPanel.tsx']));

export const screens: Partial<Record<ScreenId, LazyExoticComponent<ComponentType<ScreenProps>>>> = {};
const enter = (id: ScreenId) => { screens[id] = lazy(() => loadScreen(id)); };

/** Lädt einen Bildschirm vor, z. B. beim Berühren eines Links. Nach einem Abbruch der Verbindung klappt der nächste Versuch. */
export function loadScreen(id: ScreenId): Promise<Module> {
  const known = loading.get(id), load = files.get(id); if (known) return known;
  if (!load) return Promise.reject(Error('Unbekannter Bildschirm: ' + id));
  const started = load(); loading.set(id, started);
  started.catch(() => { loading.delete(id); enter(id); });
  return started;
}
for (const id of files.keys()) enter(id);

/** Holt in ruhigen Momenten nacheinander alle übrigen Bildschirme, die wichtigsten zuerst. Danach öffnen sie ohne Warten, auch ohne Verbindung. */
export async function preloadScreens(first: readonly ScreenId[]) {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const idle = () => new Promise<void>(next => { if ('requestIdleCallback' in window) requestIdleCallback(() => next(), { timeout: 2000 }); else setTimeout(next, 200); });
  try {
    for (const id of new Set([...first, ...files.keys()])) if (files.has(id)) { await idle(); await loadScreen(id); }
    for (const load of parts) { await idle(); await load(); }
  } catch { /* keine Verbindung: Der Bildschirm lädt, wenn er gebraucht wird. */ }
}
