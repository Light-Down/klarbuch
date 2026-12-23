// „Beleg scannen“ von jedem Bildschirm aus. Mit Fingerbedienung geht sofort die Kamera auf, am Rechner die Auswahl.
// Das Fenster selbst (screens/receipts/scan) lädt erst, wenn es gebraucht wird.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { setQuery } from '../lib/router';
import type { ScanStart } from '../screens/receipts/scan/ScanDialog';

const load = () => import('../screens/receipts/scan/ScanDialog'), ScanDialog = lazy(load);
let open: () => void = () => {};
/** Direkt im Klick aufrufen, sonst verweigert das Handy die Kamera. */
export const openScan = () => open();

/** Liegt einmal im Rahmen. */
export function ScanHost() {
  const camera = useRef<HTMLInputElement>(null), kept = useRef(''), [round, setRound] = useState(0), [start, setStart] = useState<ScanStart | null>(null);
  const begin = useCallback((next: ScanStart) => { setRound(count => count + 1); setStart(next); }, []);
  const take = useCallback((comment: string) => {
    kept.current = comment;
    if (matchMedia('(pointer: coarse)').matches) { void load().catch(() => {}); camera.current?.click(); } else begin({ file: null, comment });
  }, [begin]);
  // Aufruf vom Startbildschirm (klarbuch.webmanifest). Die Kamera braucht einen Tipp, deshalb erst das Fenster mit der Auswahl.
  useEffect(() => { if (new URLSearchParams(location.search).get('scan') === '1') { setQuery({ scan: null }); begin({ file: null, comment: '' }); } }, [begin]);
  useEffect(() => { open = () => take(''); return () => { open = () => {}; }; }, [take]);
  useEffect(() => {
    // Kamera abgebrochen: statt nichts die Auswahl zeigen, damit auch ein vorhandenes Bild geht.
    const input = camera.current!, cancel = () => setStart(shown => shown ?? { file: null, comment: '' });
    input.addEventListener('cancel', cancel); return () => input.removeEventListener('cancel', cancel);
  }, []);
  return (
    <>
      <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) begin({ file, comment: kept.current }); }} />
      {start && <Suspense fallback={null}><ScanDialog key={round} start={start} onCamera={take} onStart={begin} onClose={() => setStart(null)} /></Suspense>}
    </>
  );
}
