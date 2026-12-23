// Fenster „Beleg scannen“: Bild prüfen, Kommentar, eintragen lassen, Ergebnis. Den Rest macht die KI auf dem Server.
// Wird das Fenster geschlossen oder der nächste Beleg begonnen, läuft der Vorgang weiter und meldet sich als Hinweis.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../api/client';
import { navigate } from '../../../lib/router';
import { Button, Callout, Dialog, FileButton, TextArea, toast } from '../../../ui';
import { prepareScan } from '../image';
import { DropZone, ScanIcon } from '../parts';
import type { ScanAnswer } from '../types';
import { describe, type Outcome } from './describe';
import './scan.css';

/** Am Rechner öffnet „Foto aufnehmen“ keine Kamera, dort gibt es nur die Dateiauswahl. */
const camera = matchMedia('(pointer: coarse)').matches;
const patience = 90_000, every = 1200;
export interface ScanStart { file: File | null; comment: string; error?: string }
interface Props { start: ScanStart; onCamera: (comment: string) => void; onStart: (next: ScanStart) => void; onClose: () => void }
type Step = { name: 'choose' | 'prepare' | 'work' } | { name: 'check'; file: File } | { name: 'done'; id: string; outcome: Outcome };

async function follow(id: string): Promise<ScanAnswer | null> {
  let answer: ScanAnswer | null = null;
  for (const until = Date.now() + patience; Date.now() < until;) {
    await new Promise(next => setTimeout(next, every));
    // Kurz keine Verbindung: weiter fragen, der Beleg liegt schon auf dem Server.
    try { answer = await api<ScanAnswer>('local/receipt-ai/' + id + '/scan'); } catch { continue; }
    if (answer.state !== 'working') return answer;
  }
  return answer;
}

export default function ScanDialog({ start, onCamera, onStart, onClose }: Props) {
  const client = useQueryClient(), shown = useRef(false), [step, setStep] = useState<Step>({ name: start.file ? 'prepare' : 'choose' });
  const [comment, setComment] = useState(start.comment), [error, setError] = useState(start.error ?? ''), [picture, setPicture] = useState('');
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  useEffect(() => {
    const file = start.file; if (!file) return;
    let current = true;
    prepareScan(file).then(ready => { if (current) setStep({ name: 'check', file: ready }); }, (reason: Error) => { if (current) { setError(reason.message); setStep({ name: 'choose' }); } });
    return () => { current = false; };
  }, [start.file]);
  const checked = step.name === 'check' ? step.file : null, isPdf = checked?.type === 'application/pdf';
  useEffect(() => { if (!checked || isPdf) return; const url = URL.createObjectURL(checked); setPicture(url); return () => { URL.revokeObjectURL(url); setPicture(''); }; }, [checked, isPdf]);

  const send = async (file: File) => {
    const text = comment.trim(), form = new FormData(); form.set('file', file); form.set('scan', '1'); form.set('comment', text);
    setError(''); setStep({ name: 'work' });
    let id: string;
    try { ({ id } = await api<{ id: string }>('local/receipt-ai/upload', { body: form })); } catch (reason) {
      const message = (reason as Error).message + ' Der Beleg ist noch da.';
      if (shown.current) { setError(message); setStep({ name: 'check', file }); } else onStart({ file, comment: text, error: message });
      return;
    }
    void client.invalidateQueries({ queryKey: ['local/receipt-ai'] });
    const outcome = describe(await follow(id));
    void client.invalidateQueries();
    if (shown.current) setStep({ name: 'done', id, outcome }); else toast(outcome.title + (outcome.line ? ': ' + outcome.line : '') + (outcome.look ? ', zu finden unter Belege' : ''), 'ok');
  };
  const pick = (files: File[]) => { if (files[0]) onStart({ file: files[0], comment }); };
  const next = <Button onClick={() => onCamera('')}>Nächsten scannen</Button>;

  return (
    <Dialog title="Beleg scannen" onClose={onClose} dirty={step.name === 'check' && !!comment.trim()} {...(checked && { onSubmit: () => void send(checked) })} footer={
      step.name === 'check' ? <><Button onClick={() => onCamera(comment)}>{camera ? 'Neu aufnehmen' : 'Andere Datei'}</Button><Button type="submit" kind="primary">Eintragen lassen</Button></>
      : step.name === 'work' ? <><Button onClick={onClose}>Schließen</Button>{next}</>
      : step.name === 'done' ? <>{next}{step.outcome.look ? <Button kind="primary" onClick={() => { onClose(); void navigate('receipts/' + step.id); }}>Beleg ansehen</Button> : <Button kind="primary" onClick={onClose}>Fertig</Button>}</>
      : undefined}>
      {error && <Callout tone="bad"><p role="alert">{error}</p></Callout>}
      {step.name === 'choose' && <>
        {camera && <p>Fotografiere einen Beleg oder nimm ein vorhandenes Bild oder PDF.</p>}
        <DropZone onFiles={pick} className="attach-zone">
          {camera && <FileButton kind="primary" accept="image/*" capture onFiles={pick}><ScanIcon />Foto aufnehmen</FileButton>}
          <FileButton kind={camera ? 'secondary' : 'primary'} accept="image/*,application/pdf,.pdf" onFiles={pick}>Bild oder PDF wählen</FileButton>
          {!camera && <p className="ko-muted">Oder die Datei hierher ziehen</p>}
        </DropZone>
      </>}
      {step.name === 'prepare' && <div className="scan-state" role="status"><span className="ko-spinner" aria-hidden="true" /><p>Bild wird vorbereitet …</p></div>}
      {checked && <>
        {isPdf ? <p className="scan-file">{checked.name}</p> : picture && <img className="scan-picture" src={picture} alt="Aufgenommener Beleg" />}
        <TextArea label="Kommentar (freiwillig)" rows={2} maxLength={500} value={comment} onValue={setComment} placeholder="z. B. Kabel fürs Studio, bar bezahlt" />
      </>}
      {step.name === 'work' && <div className="scan-state" role="status"><span className="ko-spinner" aria-hidden="true" /><strong>Beleg wird gelesen und eingetragen …</strong><p className="ko-muted">Du musst nicht warten. Es läuft auch weiter, wenn du das Fenster schließt.</p></div>}
      {step.name === 'done' && <div className="scan-state" role="status">
        <span className={step.outcome.look ? 'scan-mark look' : 'scan-mark'} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={step.outcome.look ? 'M12 7v6M12 17v.01' : 'M5 12.5l4.5 4.5L19 7.5'} /></svg></span>
        <strong>{step.outcome.title}</strong>{step.outcome.line && <p>{step.outcome.line}</p>}{step.outcome.more && <p className="ko-muted">{step.outcome.more}</p>}
      </div>}
    </Dialog>
  );
}
