// Verbindung zum Server. Unterwegs reißt sie ab: Dann sagt der Rahmen es an und fragt nach, bis Klarbuch wieder da ist.
// Ob das Gerät „online“ ist, sagt darüber nichts: Am Rechner läuft Klarbuch auch ohne Netz, am Handy fehlt oft nur Tailscale.
import { useSyncExternalStore } from 'react';

let lost = false, timer: ReturnType<typeof setTimeout> | undefined, asking = false;
const listeners = new Set<() => void>(), back = new Set<() => void>();

/** Kleine Datei, die der Server sofort und ohne Warteschlange ausliefert. */
async function reachable() {
  try { return (await fetch('/neu/klarbuch.webmanifest', { cache: 'no-store', signal: AbortSignal.timeout(8000) })).ok; } catch { return false; }
}
async function check() {
  if (asking) return;
  asking = true; clearTimeout(timer);
  const ok = await reachable(); asking = false;
  if (ok) connectionWorks(); else { connectionLost(); timer = setTimeout(() => void check(), 4000); }
}
/** Jede Antwort des Servers. War die Verbindung weg, laden danach alle sichtbaren Daten neu. */
export function connectionWorks() {
  if (!lost) return;
  lost = false; clearTimeout(timer);
  listeners.forEach(listener => listener()); back.forEach(listener => listener());
}
/** Eine Anfrage kam nicht durch. */
export function connectionLost() {
  if (lost) return;
  lost = true; listeners.forEach(listener => listener());
  timer = setTimeout(() => void check(), 2000);
}
addEventListener('offline', () => void check());
addEventListener('online', () => { if (lost) void check(); });
document.addEventListener('visibilitychange', () => { if (lost && !document.hidden) void check(); });

export const isLost = () => lost;
export const useConnectionLost = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, isLost);
export const onConnectionBack = (listener: () => void) => { back.add(listener); return () => { back.delete(listener); }; };
