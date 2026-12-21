// Hell, Dunkel oder wie das Gerät. Gleicher Speicherplatz und gleiche Werte wie in der alten Ansicht (night.js).
import { useSyncExternalStore } from 'react';

export type ThemeMode = 'dark' | 'light' | 'system';
const key = 'klarbuch-theme', listeners = new Set<() => void>(), prefersLight = matchMedia('(prefers-color-scheme: light)');

function getMode(): ThemeMode {
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); } catch { /* Speicher gesperrt: Standard */ }
  return saved === 'light' || saved === 'system' ? saved : 'dark';
}
function apply() {
  const mode = getMode(), light = mode === 'light' || (mode === 'system' && prefersLight.matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#f6f4fb' : '#0b0a12');
  listeners.forEach(listener => listener());
}
export function setThemeMode(mode: ThemeMode) {
  try { localStorage.setItem(key, mode); } catch { /* Speicher gesperrt: bleibt beim Standard */ }
  apply();
}
prefersLight.addEventListener('change', apply);
// Umschalten in einem anderen Tab, auch in der alten Ansicht.
addEventListener('storage', event => { if (event.key === key) apply(); });
apply();

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useThemeMode = () => useSyncExternalStore(subscribe, getMode);
