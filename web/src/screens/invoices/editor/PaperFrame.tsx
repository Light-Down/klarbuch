import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Zeigt fertiges HTML vom Server (Rechnung oder E-Mail) als Blatt, auf die Breite verkleinert und in voller Länge.
 * sandbox ohne allow-scripts: Es läuft kein Skript darin; allow-same-origin braucht es nur, um die Höhe zu messen.
 */
export function PaperFrame({ html, title, width }: { html: string; title: string; /** Feste Papierbreite in px. Ohne Angabe passt sich der Inhalt an. */ width?: number }) {
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const [space, setSpace] = useState(0), [height, setHeight] = useState(0);
  const inner = width ?? space, scale = width && space ? Math.min(1, space / width) : 1;
  const measure = () => {
    const content = frame.current?.contentDocument?.body;
    // Höhe des Inhalts, nicht des Rahmens: Sonst würde das Blatt nach einer langen Rechnung nie wieder kürzer.
    if (content) { const area = content.getBoundingClientRect(); setHeight(Math.ceil(area.height + 2 * area.top)); }
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSpace(Math.floor(entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(measure, [inner]);
  return (
    <div className="paper-frame" ref={box} style={{ height: Math.ceil((height || 400) * scale) }}>
      {space > 0 && <iframe ref={frame} title={title} sandbox="allow-same-origin" srcDoc={html} tabIndex={-1} onLoad={measure} style={{ width: inner, height: height || 400, transform: `scale(${scale})` }} />}
    </div>
  );
}
