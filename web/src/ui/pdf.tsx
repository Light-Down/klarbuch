// Zeichnet ein PDF Seite für Seite selbst (pdf.js). Ein eingebettetes PDF (iframe) bleibt auf dem iPhone weiß oder zeigt nur
// die erste Seite, und nicht jeder Browser hat einen eigenen Betrachter. pdf.js wird erst geladen, wenn ein PDF zu sehen ist.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Skeleton } from './display';

const open = async (file: Blob) => {
  // Die Fassung „legacy“ läuft auch auf etwas älteren iPhones.
  const [pdfjs, { default: Worker }, data] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'), file.arrayBuffer(),
  ]);
  const port = new Worker(), worker = pdfjs.PDFWorker.create({ port });
  // Schriften, die im PDF fehlen, und Bildformate mancher Scans: legt der Bau neben die Startseite (web/vite.config.ts).
  const task = pdfjs.getDocument({ data, worker, standardFontDataUrl: '/neu/', wasmUrl: '/neu/' });
  const close = () => { void task.destroy().catch(() => {}).finally(() => { worker.destroy(); port.terminate(); }); };
  return { task, close };
};

/** Größe der Zeichenfläche: scharf, aber unter der Grenze, ab der das iPhone eine Fläche leer lässt (16,7 Mio. Bildpunkte). */
function scaleFor(page: PDFPageProxy, width: number) {
  const { width: base, height } = page.getViewport({ scale: 1 }), wanted = width / base * Math.min(devicePixelRatio || 1, 3);
  return Math.min(wanted, Math.sqrt(12e6 / (base * height)));
}

function Page({ pdf, number, ratio, zoom, scroller, onTap }: { pdf: PDFDocumentProxy; number: number; ratio: number; zoom: number; scroller: RefObject<HTMLDivElement | null>; onTap: () => void }) {
  const box = useRef<HTMLButtonElement>(null), [near, setNear] = useState(false), [width, setWidth] = useState(0), [shape, setShape] = useState(ratio), [failed, setFailed] = useState(false);
  // Nur Seiten in der Nähe behalten ihr Bild, sonst geht dem Handy bei langen Verträgen der Speicher aus.
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: scroller.current, rootMargin: '100% 0px' }), size = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    seen.observe(box.current!); size.observe(box.current!);
    return () => { seen.disconnect(); size.disconnect(); };
  }, [scroller]);
  useEffect(() => {
    const holder = box.current!;
    if (!near) { holder.replaceChildren(); return; }
    if (!width) return;
    let stopped = false, stop = () => {};
    void (async () => {
      try {
        const page = await pdf.getPage(number); if (stopped) return;
        const viewport = page.getViewport({ scale: scaleFor(page, width) }), canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height); setShape(viewport.width / viewport.height);
        const task = page.render({ canvas, viewport }); stop = () => task.cancel();
        await task.promise;
        if (!stopped) { holder.replaceChildren(canvas); setFailed(false); }
      } catch { if (!stopped) setFailed(true); }
    })();
    return () => { stopped = true; stop(); };
  }, [pdf, number, near, width]);
  return <>
    <button ref={box} type="button" className="pdf-page" style={{ aspectRatio: shape }} aria-label={`Seite ${number} von ${pdf.numPages}, ${zoom > 1 ? 'verkleinern' : 'vergrößern'}`} onClick={onTap} />
    {failed && <p role="alert">Seite {number} lässt sich nicht anzeigen.</p>}
  </>;
}

/** Alle Seiten untereinander, im eigenen Rollbereich. Tippen vergrößert. className legt die Höhe fest. */
export function PdfPages({ file, title, className = '' }: { file: Blob; title: string; className?: string }) {
  const [shown, setShown] = useState<{ pdf: PDFDocumentProxy; ratio: number } | { error: string } | null>(null), [zoom, setZoom] = useState(1), scroller = useRef<HTMLDivElement>(null), old = useRef(1);
  useEffect(() => {
    let stopped = false, close = () => {};
    setShown(null); setZoom(1);
    void (async () => {
      try {
        const opened = await open(file); close = opened.close; if (stopped) return close();
        const pdf = await opened.task.promise, { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
        if (!stopped) setShown({ pdf, ratio: width / height });
      } catch (error) {
        if (!stopped) setShown({ error: (error as Error).name === 'PasswordException' ? 'Dieses PDF ist mit einem Passwort geschützt.' : 'Dieses PDF lässt sich hier nicht anzeigen.' });
      }
    })();
    return () => { stopped = true; close(); };
  }, [file]);
  // Beim Vergrößern dieselbe Stelle in der Mitte behalten.
  useLayoutEffect(() => {
    const box = scroller.current, factor = zoom / old.current; old.current = zoom;
    if (box && factor !== 1) box.scrollTo((box.scrollLeft + box.clientWidth / 2) * factor - box.clientWidth / 2, (box.scrollTop + box.clientHeight / 2) * factor - box.clientHeight / 2);
  }, [zoom]);
  return (
    <div ref={scroller} className={'pdf-pages ' + className} role="group" aria-label={title}>
      {!shown ? <Skeleton lines={5} /> : 'error' in shown ? <p role="alert">{shown.error}</p>
        : <div className="pdf-sheets" style={{ width: zoom * 100 + '%' }}>{Array.from({ length: shown.pdf.numPages }, (_, index) => <Page key={index} pdf={shown.pdf} number={index + 1} ratio={shown.ratio} zoom={zoom} scroller={scroller} onTap={() => setZoom(zoom > 1 ? 1 : 2.2)} />)}</div>}
    </div>
  );
}
