// Prüfen: Belege hochladen, ansehen, buchen. Unten der Abruf aus Gmail.
import { useEffect, useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, dateShort, euro, plural } from '../../lib/format';
import { navigate } from '../../lib/router';
import { openScan } from '../../shell/Scan';
import { Button, Callout, Card, Empty, FileButton, Link, Loaded, Money, Row, Status, toast } from '../../ui';
import { Assign, uploadToAssign, useBatch } from './Assign';
import { prepareFile, receiptTypes } from './image';
import { groupDrafts, isForeign, money, signedAmount, statusOf, vendorOf, whatOf } from './logic';
import { Mail } from './Mail';
import { DropZone, initial, ScanIcon } from './parts';
import type { Draft, PrivateReceipt, ReceiptState } from '../../../../server/receipts/types.ts';

export const useDrafts = () => useApi<ReceiptState>('local/receipt-ai', { refetchInterval: query => query.state.data?.drafts.some(item => item.status === 'pending') ? 2000 : false });
/** Bucht Entwürfe. Der Server meldet je Beleg, was nicht ging. */
export const useBook = (onDone?: (booked: number) => void) => useAction((ids: string[]) => api<{ booked: number; errors: string[] }>('local/receipt-ai/accept', { body: { ids } }), {
  onDone: ({ booked, errors }) => { if (booked) toast(booked === 1 ? 'Beleg gebucht' : booked + ' Belege gebucht'); errors.forEach(text => toast(text, 'error')); onDone?.(booked); }
});

function Amount({ item }: { item: Draft }) {
  const { draft, booking, extraction } = item;
  if (!draft) return null;
  if (!(draft.gross > 0)) return <span className="num ko-muted">{isForeign(item) && extraction?.gross ? money(extraction.gross, extraction.currency) : 'Betrag?'}</span>;
  return <><strong><Money cent={signedAmount(draft.share ? booking!.amount : draft.gross, draft.type)} signed /></strong>{draft.share > 0 && draft.share < 100 && <small className="ko-muted">{draft.share} % von {euro(draft.gross)}</small>}</>;
}

function DraftRow({ item, twin }: { item: Draft; twin?: Draft | undefined }) {
  const status = statusOf(item, twin), title = vendorOf(item);
  const meta = item.status === 'pending' ? 'Dauert meist nur ein paar Sekunden' : item.status === 'error' ? item.error : [item.draft?.date && dateShort(item.draft.date), whatOf(item)].filter(Boolean).join(' · ');
  return <Row icon={item.status === 'pending' ? <span className="ko-spinner" /> : initial(title)} title={title} meta={<>{meta}<span className="draft-status"><Status tone={status.tone}>{status.text}</Status></span></>} right={<Amount item={item} />} {...(item.status !== 'pending' && { onClick: () => void navigate('receipts/' + item.id) })} />;
}

const Rows = ({ items, twins }: { items: Draft[]; twins: Map<string, Draft> }) =>
  <ul className="plain-list">{items.map(item => <li key={item.id}><DraftRow item={item} twin={twins.get(item.id)} /></li>)}</ul>;

function Ready({ items }: { items: Draft[] }) {
  const book = useBook(), [current, setCurrent] = useState<string | null>(null), sum = items.reduce((total, item) => total + signedAmount(item.booking!.amount, item.draft!.type), 0);
  const run = async (ids: string[], key: string) => { setCurrent(key); await book.run(ids); setCurrent(null); };
  return (
    <Card title={<>Bereit zum Buchen <span className="ko-count">{items.length}</span></>} flush className="draft-card">
      <ul className="plain-list">{items.map(item => <li key={item.id} className="ready-row"><DraftRow item={item} /><Button small busy={current === item.id} disabled={book.busy} aria-label={vendorOf(item) + ' buchen'} onClick={() => void run([item.id], item.id)}>Buchen</Button></li>)}</ul>
      {items.length > 1 && <div className="card-foot"><Button kind="primary" busy={current === 'all'} disabled={book.busy} onClick={() => void run(items.map(item => item.id), 'all')}>Alle {items.length} buchen · {euro(Math.abs(sum))}</Button></div>}
    </Card>
  );
}

function PrivateList({ items }: { items: PrivateReceipt[] }) {
  const restore = useAction((id: string) => api('local/receipt-ai/' + id + '/restore', { body: {} }), { success: 'Zurückgeholt. Der Beleg steht jetzt oben.' }), [current, setCurrent] = useState(''), [count, setCount] = useState(20);
  return (
    <details className="ko-card fold">
      <summary>Privat abgelegt, nicht gebucht <span className="ko-count">{items.length}</span></summary>
      <p className="ko-muted">Belege mit 0 % geschäftlich landen hier. Ist doch etwas fürs Geschäft dabei, hol den Beleg zurück und buche ihn.</p>
      <ul className="plain-list">{items.slice(0, count).map(item => <li key={item.id} className="private-row">
        <Row icon={initial(vendorOf(item))} title={vendorOf(item)} meta={[item.draft?.date && date(item.draft.date), item.reason || item.draft?.description].filter(Boolean).join(' · ')} right={item.draft?.gross ? <Money cent={item.draft.gross} /> : null} />
        <div className="actions"><Button small busy={restore.busy && current === item.id} disabled={restore.busy} onClick={() => { setCurrent(item.id); void restore.run(item.id); }}>Zurückholen</Button><a className="ko-btn ko-btn--ghost ko-btn--sm" href={'/api/local/receipt-ai/' + item.id + '/file'} target="_blank" rel="noopener">Original öffnen</a></div>
      </li>)}</ul>
      {items.length > count && <Button onClick={() => setCount(count + 50)}>Mehr anzeigen</Button>}
    </details>
  );
}

function Upload() {
  const [step, setStep] = useState(''), [way, setWay] = useState<'assign' | 'new'>('new'), { refetch } = useDrafts(), batch = useBatch();
  const upload = async (files: File[], to: 'assign' | 'new') => {
    setWay(to);
    let sent = 0;
    for (const [index, file] of files.entries()) {
      setStep(files.length > 1 ? `Beleg ${index + 1} von ${files.length} wird hochgeladen …` : 'Beleg wird hochgeladen …');
      try {
        if (to === 'assign') { await uploadToAssign(file); void batch.refetch(); }
        else { const form = new FormData(); form.set('file', await prepareFile(file)); await api('local/receipt-ai/upload', { body: form }); }
        sent++; void refetch();
      } catch (error) { toast(file.name + ': ' + (error as Error).message, 'error'); }
    }
    setStep('');
    if (sent) toast(sent === 1 ? 'Beleg wird gelesen' : sent + ' Belege werden gelesen');
  };
  return (
    <div className="upload-ways">
      <DropZone onFiles={files => void upload(files, 'new')} disabled={!!step} className="upload-zone">
        <h2>Noch nicht gebucht</h2>
        <p className="ko-muted" aria-live="polite">{way === 'new' && step || 'Klarbuch liest den Beleg aus, du prüfst und buchst ihn.'}</p>
        <div className="actions">
          <Button kind="primary" className="phone-only" onClick={openScan}><ScanIcon />Beleg scannen</Button>
          <FileButton onFiles={files => void upload(files, 'new')} accept={receiptTypes} multiple busy={!!step && way === 'new'}>Neuen Beleg hochladen</FileButton>
        </div>
      </DropZone>
      <DropZone onFiles={files => void upload(files, 'assign')} disabled={!!step} className="assign-zone">
        <h2>Buchung gibt es schon</h2>
        <p className="ko-muted" aria-live="polite">{way === 'assign' && step || 'Klarbuch sucht zu jeder Datei die passende Buchung. Auch viele auf einmal.'}</p>
        <div className="actions"><FileButton onFiles={files => void upload(files, 'assign')} accept={receiptTypes} multiple busy={!!step && way === 'assign'}>Belege zuweisen</FileButton></div>
      </DropZone>
    </div>
  );
}

export function Inbox() {
  const query = useDrafts(), { data, refetch } = useBatch(), toAssign = data?.items.filter(item => item.state !== 'done') ?? [], ids = new Set(toAssign.map(item => item.id));
  // Ist ein neuer Beleg fertig gelesen, kann es dazu schon eine Buchung geben.
  const reading = query.data?.drafts.filter(item => item.status === 'pending').length;
  useEffect(() => { if (reading !== undefined) void refetch(); }, [reading, refetch]);
  return (
    <>
      <Loaded query={query}>{state => {
        const groups = groupDrafts(state.drafts.filter(item => !ids.has(item.id))), nothing = !toAssign.length && !groups.look.length && !groups.ready.length;
        return (
          <>
            {state.configured ? <Upload /> : <Callout tone="warn"><p><strong>Zum Einlesen fehlt der KI-Schlüssel.</strong> Mit ihm liest Klarbuch Datum, Betrag und Anbieter selbst aus dem Beleg.</p><Link to="ki" kind="secondary">Zu den KI-Einstellungen</Link></Callout>}
            {toAssign.length > 0 && <Card title={<>Zu Buchungen zuweisen <span className="ko-count">{toAssign.length}</span></>} className="draft-card" flush><Assign items={toAssign} /></Card>}
            {groups.look.length > 0 && <Card title={<>Bitte ansehen <span className="ko-count">{groups.look.length}</span></>} flush className="draft-card"><Rows items={groups.look} twins={groups.twins} /></Card>}
            {groups.ready.length > 0 && <Ready items={groups.ready} />}
            {nothing && state.configured && <Card><Empty title="Alles erledigt"><p>Gerade liegt kein Beleg zum Prüfen an.</p></Empty></Card>}
            {groups.waiting.length > 0 && <details className="ko-card fold">
              <summary>{groups.waiting.length === 1 ? '1 Beleg wartet' : groups.waiting.length + ' Belege warten'} auf die Abbuchung</summary>
              <p className="ko-muted">Hier musst du nichts tun. Sobald die Abbuchung auf dem Konto ist, bucht Klarbuch und hängt den Beleg an. Bei fremder Währung kommt der Euro-Betrag aus der Abbuchung.</p>
              <Rows items={groups.waiting} twins={groups.twins} />
            </details>}
            {state.private.length > 0 && <PrivateList items={state.private} />}
            {groups.accepted.length > 0 && <p className="ko-muted">In den letzten 24 Stunden übernommen: {plural(groups.accepted.length, 'Beleg', 'Belege')}. Du findest sie unter <Link to="entries">Buchungen</Link>.</p>}
          </>
        );
      }}</Loaded>
      <Mail />
    </>
  );
}
