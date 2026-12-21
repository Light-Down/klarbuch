// Bildschirme, die es in der neuen Oberfläche schon gibt. Jeder liegt in einem eigenen Ordner und wird erst beim
// Öffnen geladen. Alles, was hier fehlt, öffnet die Navigation in der alten Ansicht.
//
// Neuer Bildschirm: Ordner web/src/screens/<name>/ anlegen und hier eintragen, z. B.
//   settings: lazy(() => import('./settings/Settings'))
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ScreenId } from '../shell/areas';

export const screens: Partial<Record<ScreenId, LazyExoticComponent<ComponentType>>> = {};

export const Start = lazy(() => import('./start/Start'));
