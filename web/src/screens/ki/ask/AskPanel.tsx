// Fenster „Frag Klarbuch“: am Rechner rechts, am Handy als Blatt von unten. Antworten lesen nur.
// Belege lassen sich hier hochladen; zugewiesen werden sie erst nach dem Bestätigen.
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useApi, useRead } from '../../../api/client';
import { plural } from '../../../lib/format';
import { Button, Link } from '../../../ui';
import { useModal } from '../../../ui/modal';
import { Assign, useBatch } from '../../receipts/Assign';
import { receiptTypes } from '../../receipts/image';
import { DropZone } from '../../receipts/parts';
import type { Notes } from '../types';
import { Path, Spark } from './AskButton';
import './ask.css';
import { parseAnswer, sources, type Block } from './parse';
import { addFiles, ask, askAgain, closeAsk, newConversation, resumeFiles, setDraft, useAsk, type Turn, type Upload } from './store';

const prompts: Record<string, string[]> = {
  accounting: ['Wer hat noch nicht bezahlt?', 'Was habe ich dieses Jahr für Software ausgegeben?', 'Welche Abbuchungen sind noch nicht gebucht?', 'Wie viel Einnahmen hatte ich im letzten Monat?'],
  crm: ['Welche Kunden haben dieses Jahr am meisten gezahlt?', 'Wer hat noch nicht bezahlt?', 'Welche Kunden hatten mehr als eine Rechnung?', 'Welche Rechnungen werden bald fällig?'],
  finance: ['Wofür gebe ich am meisten aus?', 'Was kosten mich meine Abos im Monat?', 'Welche Abbuchungen gab es in den letzten 30 Tagen?', 'Wie viel Gewinn habe ich dieses Jahr?']
};
const small = () => matchMedia('(max-width: 900px)').matches;
const followSource = () => { if (small()) closeAsk(); };
const clipPath = 'm21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.3-8.3';
const needsKey = 'Für Fragen braucht Klarbuch einen Claude-Schlüssel.';
const KeyLink = () => <Link kind="secondary" small to="ki?tab=einstellungen" onClick={closeAsk}>Schlüssel eintragen</Link>;

/** Fettes hervorheben, Rechnungsnummern zur Rechnung verlinken. */
function Inline({ text, invoices }: { text: string; invoices: Map<string, string> }) {
  const linked = (part: string): ReactNode[] => part.split(/([A-Z]{1,4}-\d{4}-[A-Z]?\d{2,6})/).map((piece, index) => {
    const id = invoices.get(piece);
    return id ? <Link key={index} to={'invoices/' + encodeURIComponent(id)} onClick={followSource}>{piece}</Link> : piece;
  });
  return <>{text.replace(/`([^`]+)`/g, '$1').split(/\*\*(.+?)\*\*/).map((part, index) => index % 2 ? <b key={index} className="num">{linked(part)}</b> : <Fragment key={index}>{linked(part)}</Fragment>)}</>;
}

function Part({ block, invoices }: { block: Block; invoices: Map<string, string> }) {
  if (block.kind === 'big') return <div className="ko-msg__big num">{block.text}</div>;
  if (block.kind === 'text') return <p><Inline text={block.text} invoices={invoices} /></p>;
  return <ul className="ko-msg__list">{block.items.map((item, index) => <li key={index}><span><Inline text={item.name} invoices={invoices} /></span>{item.value && <span className="num"><Inline text={item.value} invoices={invoices} /></span>}</li>)}</ul>;
}

function Reply({ turn, last, invoices }: { turn: Turn; last: boolean; invoices: Map<string, string> }) {
  if (turn.error) return (
    <div role="alert" className="ask-failed">
      <p>{turn.needsKey ? needsKey : turn.error}</p>
      <div className="actions">
        {turn.needsKey && <KeyLink />}
        <Button small onClick={() => askAgain(turn)}>Nochmal fragen</Button>
      </div>
    </div>
  );
  if (turn.answer === undefined) return <div className="ask-wait"><span className="ko-typing" aria-hidden="true"><span /><span /><span /></span>Liest deine Daten und denkt nach …</div>;
  const { blocks, source, follow } = parseAnswer(turn.answer);
  return (
    <>
      {blocks.map((block, index) => <Part key={index} block={block} invoices={invoices} />)}
      {source && <Link className="ko-msg__open" to={sources[source][0]} onClick={followSource}><span>In {sources[source][1]} ansehen</span><Path d="M7 17 17 7M8 7h9v9" /></Link>}
      {last && follow.length > 0 && <div className="ko-followups">{follow.map(text => <button key={text} type="button" onClick={() => void ask(text)}>{text}</button>)}</div>}
    </>
  );
}

function Files({ files }: { files: Upload[] }) {
  const ids = files.flatMap(file => file.id ? [file.id] : []), items = useBatch(ids).data?.items ?? [], left = files.filter(file => !file.id && !file.error).length;
  const failed = files.filter(file => file.error), open = items.filter(item => item.state === 'open').length;
  return (
    <>
      {left > 0 ? <div className="ask-wait"><span className="ko-spinner" aria-hidden="true" />{files.length === 1 ? 'Lädt den Beleg hoch …' : `Lädt Beleg ${files.length - left + 1} von ${files.length} hoch …`}</div>
        : open > 0 && !items.some(item => item.state === 'working') && <p>{open === 1 ? 'Das passt dazu. Stimmt das so?' : 'Das passt zusammen. Stimmt das so?'}</p>}
      {failed.length > 0 && <div role="alert" className="ask-failed">{failed.map((file, index) => <p key={index}>{file.name}: {file.error}</p>)}{failed.some(file => file.error!.includes('API-Schlüssel')) && <div className="actions"><KeyLink /></div>}</div>}
      {ids.length > 0 && left === 0 && <Assign items={items.filter(item => ids.includes(item.id))} />}
    </>
  );
}

export default function AskPanel({ area }: { area: string }) {
  const { turns, busy, draft } = useAsk(), box = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), pressedOutside = useRef(false);
  const notes = useApi<Notes>('local/bank/notes').data, invoices = useRead('invoices').data, unsettled = useBatch().data?.items ?? [];
  const numbers = new Map(invoices?.flatMap(invoice => invoice.number ? [[invoice.number, invoice.id] as const] : []));

  // Am Handy nicht gleich die Tastatur öffnen, sie würde die Vorschläge verdecken. Am Rechner bleibt das Fenster beim
  // Wechsel des Bildschirms offen, die Zurück-Taste gehört dort der Seite.
  const [phone] = useState(small);
  useModal(box, closeAsk, { back: phone, focus: () => { if (phone) box.current?.focus(); else input.current?.focus(); } });
  useEffect(() => {
    // iPhone: Die Tastatur verkleinert nur den sichtbaren Ausschnitt. Das Blatt muss darüber enden.
    const view = visualViewport, element = box.current; if (!view || !element) return;
    const fit = () => { element.style.setProperty('--ask-keyboard', Math.max(0, innerHeight - view.height - view.offsetTop) + 'px'); element.style.setProperty('--ask-height', view.height + 'px'); };
    fit(); view.addEventListener('resize', fit); view.addEventListener('scroll', fit);
    return () => { view.removeEventListener('resize', fit); view.removeEventListener('scroll', fit); };
  }, []);
  const last = turns.at(-1), picker = useRef<HTMLInputElement>(null);
  // Die letzte Frage nach oben holen, damit eine lange Antwort von vorn zu lesen ist.
  useEffect(() => {
    const element = body.current, question = element?.querySelector<HTMLElement>('.ask-turn:last-child');
    if (element && question) element.scrollTop = question.offsetTop - element.offsetTop - 12;
  }, [last?.id, last?.answer, last?.error]);
  useEffect(() => { const field = input.current; if (field) { field.style.height = 'auto'; field.style.height = Math.min(140, field.scrollHeight) + 'px'; } }, [draft]);

  const send = () => { if (draft.trim() && !busy) void ask(draft); };
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } };
  return (
    <dialog ref={box} className="ask ko-ai" tabIndex={-1} aria-labelledby="ask-title" onCancel={event => { event.preventDefault(); closeAsk(); }}
      onPointerDown={event => { pressedOutside.current = event.target === box.current; }}
      onClick={event => {
        if (event.target !== box.current || !pressedOutside.current) return;
        const edge = box.current.getBoundingClientRect();
        if (event.clientX < edge.left || event.clientX > edge.right || event.clientY < edge.top || event.clientY > edge.bottom) closeAsk();
      }}>
      <div className="ko-ai__head">
        <span className="ko-ai__mark"><Spark /></span>
        <div className="ask-name"><h2 className="ko-ai__title" id="ask-title">Frag Klarbuch</h2><div className="ko-ai__sub">Ändert nur, was du bestätigst</div></div>
        {turns.length > 0 && <Button kind="ghost" small onClick={() => { newConversation(); if (!small()) input.current?.focus(); }}>Neues Gespräch</Button>}
        <button type="button" className="dialog-close" aria-label="Schließen" onClick={closeAsk}>×</button>
      </div>
      <DropZone onFiles={files => void addFiles(files)} className="ask-drop">
      <div className="ko-ai__body" ref={body} aria-live="polite">
        {!turns.length && (
          <div className="ko-ai__hello">
            <h3>Was möchtest du wissen?</h3>
            {notes?.aiReady === false && <div className="ko-callout callout-warn"><div><p>{needsKey}</p><KeyLink /></div></div>}
            {unsettled.length > 0 && <div className="ko-callout"><div><p>{plural(unsettled.length, 'Beleg wartet', 'Belege warten')} noch auf deine Bestätigung.</p><Button small onClick={() => resumeFiles(unsettled)}>Ansehen</Button></div></div>}
            <div className="ko-ai__prompts">{(prompts[area] ?? prompts.accounting!).map(text => <button key={text} type="button" onClick={() => void ask(text)}><Path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><span>{text}</span></button>)}<button type="button" onClick={() => picker.current?.click()}><Path d={clipPath} /><span>Belege hochladen und Buchungen zuweisen</span></button></div>
          </div>
        )}
        {turns.map((turn, index) => (
          <div className="ask-turn" key={turn.id}>
            <div className="ko-msg ko-msg--me">{turn.question}</div>
            <div className="ko-msg ko-msg--ai"><span className="ko-ai__mark"><Spark /></span><div className="ko-msg__content">{turn.files ? <Files files={turn.files} /> : <Reply turn={turn} last={index === turns.length - 1} invoices={numbers} />}</div></div>
          </div>
        ))}
      </div>
      </DropZone>
      <div className="ko-composer">
        <div className="ko-composer__box">
          <button type="button" className="ask-clip" aria-label="Belege hochladen" onClick={() => picker.current?.click()}><Path d={clipPath} /></button>
          <input ref={picker} type="file" hidden multiple accept={receiptTypes} aria-label="Belege auswählen" onChange={event => { const files = [...event.target.files ?? []]; event.target.value = ''; void addFiles(files); }} />
          <textarea ref={input} rows={1} maxLength={1000} placeholder="Deine Frage …" aria-label="Deine Frage" enterKeyHint="send" value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKey} />
          <button type="button" className="ko-send" aria-label="Senden" disabled={busy || !draft.trim()} onClick={send}><Path d="M12 19V5M5 12l7-7 7 7" /></button>
        </div>
        <p className="ko-composer__note">Claude bekommt dafür einen Überblick und nur die Buchungen, Rechnungen und Umsätze, die zur Frage gehören, und Belege, die du hochlädst. Antworten können falsch sein, Steuerangaben sind Schätzungen.</p>
      </div>
    </dialog>
  );
}
