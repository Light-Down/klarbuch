// Belege als Kacheln am Rechner, als Zeilen am Handy (receipts.css). Tippen öffnet den Beleg mit Vorschau und Namen.
import { useState } from 'react';
import { api, useAction } from '../../api/client';
import { date } from '../../lib/format';
import { Button, Dialog, Link, Money, Status, TextField } from '../../ui';
import { FilePreview } from './FilePreview';
import { signedAmount } from './logic';
import { FileIcon } from './parts';
import type { LibraryItem } from '../../../../server/receipts/types.ts';

const pathOf = (item: LibraryItem) => 'local/receipts/' + item.source + '/' + encodeURIComponent(item.id);

function Details({ item, configured, onClose }: { item: LibraryItem; configured: boolean; onClose: () => void }) {
  const [edit, setEdit] = useState(false), [title, setTitle] = useState(item.title), [party, setParty] = useState(item.party), [kind, setKind] = useState(item.kind);
  const start = () => { setTitle(item.title); setParty(item.party); setKind(item.kind); setEdit(true); };
  const save = useAction((name: { title: string; party?: string; kind?: string }) => api(pathOf(item) + '/name', { body: name }), { success: 'Name gespeichert', onDone: () => setEdit(false) });
  const ask = useAction(() => api(pathOf(item) + '/ai-name', { body: {} }), { success: 'Neu benannt' }), dirty = edit && (title !== item.title || party !== item.party || kind !== item.kind);
  return (
    <Dialog title={item.title} wide onClose={onClose} busy={save.busy} dirty={dirty} {...(edit && { onSubmit: () => void save.run({ title, party, kind }) })} footer={edit
      ? <><Button onClick={() => setEdit(false)}>Abbrechen</Button><Button type="submit" kind="primary" busy={save.busy} disabled={!title.trim()}>Speichern</Button></>
      : <>{configured && item.readable && (item.origin !== 'regel' || !item.clear) && <Button kind="ghost" busy={ask.busy} onClick={() => void ask.run()}>Von KI benennen</Button>}<Button onClick={start}>Umbenennen</Button>{item.source === 'entry' && <Link to={'entries?id=' + encodeURIComponent(item.id)} kind="primary">Zur Buchung</Link>}</>}>
      {edit ? <>
        <TextField label="Name" maxLength={80} required autoFocus value={title} onValue={setTitle} />
        <TextField label="Worum geht es" maxLength={120} value={party} onValue={setParty} placeholder="z. B. Handyvertrag, Kunde, Abo" />
        <TextField label="Art" maxLength={40} value={kind} onValue={setKind} hint={'Datei: ' + item.fileName + '. Die Datei selbst bleibt unverändert.'} />
        {item.origin === 'hand' && <div className="actions"><Button small busy={save.busy} onClick={() => void save.run({ title: '' })}>Automatischen Namen nehmen</Button></div>}
      </> : <>
        <p className="ko-muted">{[item.kind, item.party, date(item.date)].filter(Boolean).join(' · ')}{item.amount !== null && <> · <Money cent={signedAmount(item.amount, item.type)} signed /></>}</p>
        <FilePreview url={item.url} name={item.fileName} />
      </>}
    </Dialog>
  );
}

export function Tiles({ items, configured }: { items: LibraryItem[]; configured: boolean }) {
  const [open, setOpen] = useState(''), shown = items.find(item => item.source + item.id === open);
  return (
    <>
      <div className="ko-docs receipt-tiles">{items.map(item => {
        const note = [item.party !== item.title && item.party, date(item.date)].filter(Boolean).join(' · ');
        return (
          <button type="button" className="ko-docitem" key={item.source + item.id} onClick={() => setOpen(item.source + item.id)}>
            <span className="tile-mark" aria-hidden="true"><FileIcon /></span>
            <span className="tile-text"><span className="ko-docitem__name">{item.title}</span><span className="tile-note">{note}</span>{!item.clear && <Status tone="warn">Name unklar</Status>}</span>
            <span className="tile-amount">{item.amount !== null ? <Money cent={signedAmount(item.amount, item.type)} signed /> : <span className="ko-muted">{item.kind}</span>}</span>
          </button>
        );
      })}</div>
      {shown && <Details item={shown} configured={configured} onClose={() => setOpen('')} />}
    </>
  );
}
