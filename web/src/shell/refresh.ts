// Beim Öffnen einmal frische Daten holen, wie local.js: Mail-Abruf, Bank und Abgleich laufen im Hintergrund auf dem Server.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../api/client.ts';

let asked: Promise<boolean> | null = null;
/** true, wenn der Server etwas gestartet hat. Fehler sind hier egal: Den Zustand zeigen die Bereiche selbst. */
const ask = () => asked ??= api<Record<string, unknown>>('local/refresh', { method: 'POST' }).then(result => Object.values(result).includes('gestartet'), () => false);

export function useRefreshOnOpen() {
  const client = useQueryClient();
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = []; let gone = false;
    // Der Server meldet kein Ende. Zweimal nachladen: für den schnellen Abgleich und für Mail und Bank.
    void ask().then(started => { if (started && !gone) for (const wait of [4_000, 25_000]) timers.push(setTimeout(() => void client.invalidateQueries(), wait)); });
    return () => { gone = true; timers.forEach(clearTimeout); };
  }, [client]);
}
