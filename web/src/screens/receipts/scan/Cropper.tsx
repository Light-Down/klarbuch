// Beleg im Foto zuschneiden. Zeigt das fertige Ergebnis; „Zuschnitt ändern“ öffnet das Foto mit vier Ecken zum Ziehen.
// Wird kein Beleg erkannt, geht es gleich mit den Ecken los.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '../../../ui';
import { findReceipt } from './detect';
import { moveCorner, turn, whole, type Corners, type Point } from './geometry';
import { openPhoto } from '../image';
import { cutOut, type Cut } from './photo';
import './scan.css';

const names = ['oben links', 'oben rechts', 'unten rechts', 'unten links'], arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const zoom = 2.5, lens = 112;

function Editor({ cut: { photo, corners }, onCorners }: { cut: Cut; onCorners: (corners: Corners) => void }) {
  const stage = useRef<HTMLDivElement>(null), grip = useRef<{ index: number; dx: number; dy: number } | null>(null), [held, setHeld] = useState<{ point: Point; width: number } | null>(null);
  const { width, height } = photo, percent = (point: Point) => ({ left: point.x / width * 100 + '%', top: point.y / height * 100 + '%' });
  const at = (event: PointerEvent): Point & { shown: number } => { const box = stage.current!.getBoundingClientRect(); return { x: (event.clientX - box.left) / box.width * width, y: (event.clientY - box.top) / box.height * height, shown: box.width }; };
  // Die Ecke springt nicht unter den Finger, sie behält ihren Abstand zu ihm.
  const down = (event: PointerEvent<HTMLButtonElement>, index: number) => { const from = at(event), corner = corners[index]!; event.currentTarget.setPointerCapture(event.pointerId); grip.current = { index, dx: corner.x - from.x, dy: corner.y - from.y }; setHeld({ point: corner, width: from.shown }); };
  const move = (event: PointerEvent) => { if (!grip.current) return; const to = at(event), { index, dx, dy } = grip.current, next = moveCorner(corners, index, { x: to.x + dx, y: to.y + dy }, width, height); setHeld({ point: next[index]!, width: to.shown }); if (next !== corners) onCorners(next); };
  const up = () => { grip.current = null; setHeld(null); };
  const key = (event: KeyboardEvent, index: number) => { const step = arrows[event.key]; if (!step) return; event.preventDefault(); const by = Math.max(width, height) * (event.shiftKey ? .03 : .005), corner = corners[index]!; onCorners(moveCorner(corners, index, { x: corner.x + step[0] * by, y: corner.y + step[1] * by }, width, height)); };
  const line = corners.map(point => point.x + ' ' + point.y).join('L'), size = held ? held.width * zoom : 0;
  return (
    <div className="crop">
      <div className="crop-stage" ref={stage} style={{ aspectRatio: width + '/' + height, '--ratio': width / height } as React.CSSProperties}>
        <img src={photo.url} alt="Aufgenommenes Foto" draggable={false} />
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true"><path className="crop-shade" fillRule="evenodd" d={`M0 0H${width}V${height}H0ZM${line}Z`} /><path className="crop-line" d={`M${line}Z`} /></svg>
        {corners.map((point, index) => <button key={index} type="button" className="crop-corner" aria-label={'Ecke ' + names[index]} style={percent(point)} onPointerDown={event => down(event, index)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={event => key(event, index)} />)}
        {held && <span className={held.point.x < width / 2 && held.point.y < height / 2 ? 'crop-lens right' : 'crop-lens'} aria-hidden="true" style={{ width: lens, height: lens, backgroundImage: `url(${photo.url})`, backgroundSize: size + 'px auto', backgroundPosition: `${lens / 2 - held.point.x / width * size}px ${lens / 2 - held.point.y / width * size}px` }} />}
      </div>
    </div>
  );
}

/** cut: aktueller Ausschnitt, null solange noch gesucht wird. Hochladen geht jederzeit mit cutOut(cut). */
export function Cropper({ file, cut, onCut, onError }: { file: File; cut: Cut | null; onCut: (cut: Cut) => void; onError: (message: string) => void }) {
  const [editing, setEditing] = useState(false), [missed, setMissed] = useState(false), [picture, setPicture] = useState(''), latest = useRef({ onCut, onError });
  useEffect(() => { latest.current = { onCut, onError }; });
  const ready = !!cut;
  useEffect(() => {
    if (ready) return;
    let current = true;
    void (async () => {
      try {
        const photo = await openPhoto(file), found = await findReceipt(photo.image);
        if (!current) { URL.revokeObjectURL(photo.url); return; }
        if (!found) { setMissed(true); setEditing(true); }
        latest.current.onCut({ photo, corners: found ?? whole(photo.width, photo.height, .06) });
      } catch (error) { if (current) latest.current.onError((error as Error).message); }
    })();
    return () => { current = false; };
  }, [file, ready]);
  useEffect(() => {
    if (!cut || editing) return;
    let current = true;
    cutOut(cut).then(scan => { if (current) setPicture(URL.createObjectURL(scan.picture)); }, (error: Error) => { if (current) latest.current.onError(error.message); });
    return () => { current = false; };
  }, [cut, editing]);
  // Erst freigeben, wenn das nächste Bild schon im Dokument steht. Sonst lädt der Browser bei schnellem Drehen ein Bild, das es nicht mehr gibt.
  useEffect(() => () => URL.revokeObjectURL(picture), [picture]);

  if (!cut) return <div className="scan-state" role="status"><span className="ko-spinner" aria-hidden="true" /><p>Beleg wird gesucht …</p></div>;
  const change = (corners: Corners) => onCut({ ...cut, corners });
  if (editing) return (
    <div className="scan-cut">
      <p>{missed ? 'Ich habe keinen Rand erkannt. Zieh die vier Ecken auf den Beleg.' : 'Zieh die vier Ecken auf den Rand des Belegs.'}</p>
      <Editor cut={cut} onCorners={change} />
      <div className="actions"><Button onClick={() => change(whole(cut.photo.width, cut.photo.height))}>Ganzes Bild</Button><Button onClick={() => { setPicture(''); setMissed(false); setEditing(false); }}>Zuschneiden</Button></div>
    </div>
  );
  return (
    <div className="scan-cut">
      {picture ? <img className="scan-picture" src={picture} alt="Zugeschnittener Beleg" /> : <div className="scan-state" role="status"><span className="ko-spinner" aria-hidden="true" /><p>Beleg wird zugeschnitten …</p></div>}
      <div className="actions"><Button onClick={() => setEditing(true)}>Zuschnitt ändern</Button><Button onClick={() => change(turn(cut.corners))}>Drehen</Button></div>
    </div>
  );
}
