// Verträge von der Website und weitere Originale, die zu keiner einzelnen Buchung gehören.
import { useState } from 'react';
import { api, useAction } from '../../api/client';
import { today } from '../../lib/format';
import { Button, Card, Dialog, Empty, FileButton, Loaded, Select } from '../../ui';
import { prepareFile, receiptTypes } from './image';
import { useLibrary } from './Library';
import { DropZone } from './parts';
import { Tiles } from './Tiles';
import type { LibraryItem } from './types';

const kinds = ['Beleg', 'E-Rechnung', 'Kontoauszug', 'Vertrag'].map(name => [name, name] as const), step = 50;

function Upload({ first, onClose }: { first: File | null; onClose: () => void }) {
  const [kind, setKind] = useState(first && /\.xml$/i.test(first.name) ? 'E-Rechnung' : 'Beleg'), [file, setFile] = useState(first);
  const save = useAction(async () => { const form = new FormData(); form.set('kind', kind); form.set('file', await prepareFile(file!)); await api('documents', { body: form }); }, { success: 'Dokument gespeichert', onDone: onClose });
  const pick = (files: File[]) => { const next = files[0]; if (!next) return; setFile(next); if (/\.xml$/i.test(next.name)) setKind('E-Rechnung'); };
  return (
    <Dialog title="Dokument hochladen" onClose={onClose} busy={save.busy} onSubmit={() => { if (file) void save.run(); }} footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button type="submit" kind="primary" busy={save.busy} disabled={!file}>Speichern</Button></>}>
      <Select label="Art" value={kind} onValue={setKind} options={kinds} />
      <DropZone onFiles={pick} disabled={save.busy} className="attach-zone">{file && <p className="file-name"><strong>{file.name}</strong></p>}<FileButton accept={receiptTypes} onFiles={pick}>{file ? 'Andere Datei wählen' : 'Datei wählen'}</FileButton><p className="ko-muted only-desktop">Oder die Datei hierher ziehen</p></DropZone>
      {file && /\.xml$/i.test(file.name) && <p className="ko-muted">Klarbuch bewahrt die E-Rechnung im Original auf, prüft sie aber nicht technisch oder steuerlich. Lesen kannst du sie mit dem ELSTER-Viewer für E-Rechnungen.</p>}
    </Dialog>
  );
}

function Group({ title, items, configured, empty }: { title: string; items: LibraryItem[]; configured: boolean; empty: string }) {
  const [limit, setLimit] = useState(step);
  return <section><h2 className="ko-day">{title}</h2>{items.length ? <Tiles items={items.slice(0, limit)} configured={configured} /> : <Card><Empty title={empty} /></Card>}{items.length > limit && <div className="actions"><Button onClick={() => setLimit(limit + step)}>Mehr anzeigen</Button></div>}</section>;
}

export default function Documents() {
  const library = useLibrary(today().slice(0, 4)), [upload, setUpload] = useState<{ file: File | null } | null>(null);
  return (
    <DropZone onFiles={files => setUpload({ file: files[0] ?? null })} className="page-zone">
      <div className="stack">
        <div className="filter-bar"><p className="ko-muted">Unterschriebene Verträge und weitere Originale, die zu keiner einzelnen Buchung gehören.</p><Button onClick={() => setUpload({ file: null })}>Dokument hochladen</Button></div>
        <Loaded query={library} lines={6}>{({ documents, configured }) => {
          const isContract = (item: LibraryItem) => /^Vertrag/.test(item.kind);
          return <><Group title="Verträge" items={documents.filter(isContract)} configured={configured} empty="Noch keine Verträge" /><Group title="Weitere Dokumente" items={documents.filter(item => !isContract(item))} configured={configured} empty="Noch keine weiteren Dokumente" /></>;
        }}</Loaded>
        {upload && <Upload first={upload.file} onClose={() => setUpload(null)} />}
      </div>
    </DropZone>
  );
}
