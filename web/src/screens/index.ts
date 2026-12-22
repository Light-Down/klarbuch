// Bildschirme, die es in der neuen Oberfläche schon gibt. Alles, was hier fehlt, öffnet die Navigation in der alten Ansicht.
//
// Neuer Bildschirm: Datei web/src/screens/<name>/screen.tsx mit einem default-Export anlegen, <name> wie in
// shell/areas.tsx (z. B. screens/crm/leads/screen.tsx). Mehr ist nicht nötig, eingetragen wird er von selbst.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ScreenId } from '../shell/areas';

/** rest: Teile der Adresse hinter dem Bildschirm, z. B. ['123', 'edit'] bei /neu/invoices/123/edit. */
export interface ScreenProps { rest: string[]; query: URLSearchParams }

const files = import.meta.glob<{ default: ComponentType<ScreenProps> }>('./**/screen.tsx');
export const screens: Partial<Record<ScreenId, LazyExoticComponent<ComponentType<ScreenProps>>>> = Object.fromEntries(Object.entries(files).map(([file, load]) => [file.slice(2, -'/screen.tsx'.length), lazy(load)]));

export const Start = lazy(() => import('./start/Start'));
