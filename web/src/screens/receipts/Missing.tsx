// Buchungen ohne Beleg. Tippen, Foto oder Datei wählen, fertig: Der Grund für die Änderung wird selbst eingetragen.
import { lazy, Suspense, useState } from 'react';
import { api, useAction, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, month } from '../../lib/format';
import { Button, Card, Dialog, Empty, FileButton, Link, Loaded, Money, Row, toast } from '../../ui';
import { prepareFile, receiptTypes } from './image';
import { YearSelect } from './Library';
import { byMonth, signedAmount } from './logic';
import { DropZone, PlusIcon } from './parts';
import type { Cut } from './scan/photo';

const loadCropper = () => import('./scan/Cropper'), Cropper = lazy(() => loadCropper().then(module => ({ default: module.Cropper })));

const step = 50;
/** Zahlungen aus Rechnungen lassen sich nicht einzeln ändern, ihr Beleg gehört zur Rechnung. */
const fromInvoice = (entry: Entry) => /^(invpay|payment):/.test(entry.id);

async function attach(entry: Entry, file: File) {
  const form = new FormData(), counts = entry.turnover === 1 || (entry.turnover === 2 && entry.type === 'income' && entry.classification === 'operating');
  for (const [key, value] of Object.entries({ id: entry.id, date: entry.date, description: entry.description, type: entry.type, amount: (entry.amount / 100).toFixed(2), category: entry.category, note: entry.note ?? '', classification: entry.classification, turnover: counts ? '1' : '0', reason: 'Beleg nachgereicht', version: String(entry.version) })) form.set(key, value);
  form.set('file', file);
  return api('entries', { body: form });
}

function Attach({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const [photo, setPhoto] = useState<File | null>(null), [cut, setCut] = useState<Cut | null>(null), again = (next: File | null) => { setCut(null); setPhoto(next); };
  const save = useAction(async (file: File | null) => attach(entry, file ? await prepareFile(file) : (await (await import('./scan/photo')).cutOut(cut!)).file), { success: 'Beleg angehängt', onDone: onClose }), take = (files: File[]) => { if (files[0]) void save.run(files[0]); };
  return (
    <Dialog title="Beleg anhängen" onClose={onClose} busy={save.busy} footer={photo ? <><Button disabled={save.busy} onClick={() => again(null)}>Zurück</Button><Button kind="primary" busy={save.busy} disabled={!cut} onClick={() => void save.run(null)}>Beleg anhängen</Button></> : <Link kind="ghost" to={'entries?id=' + encodeURIComponent(entry.id)}>Buchung ansehen</Link>}>
      <div><strong>{entry.description}</strong><p className="ko-muted">{[date(entry.date), entry.category].filter(Boolean).join(' · ')} · <Money cent={signedAmount(entry.amount, entry.type)} signed /></p></div>
      {fromInvoice(entry) ? <p>Diese Zahlung gehört zu einer Rechnung. Der Beleg dazu ist die Rechnung selbst. <Link to="invoices">Zu den Rechnungen</Link></p> : photo ? <Suspense fallback={null}><Cropper file={photo} cut={cut} onCut={setCut} onError={message => { toast(message, 'error'); again(null); }} /></Suspense> : (
        <DropZone onFiles={take} disabled={save.busy} className="attach-zone">
          <span className="phone-only"><FileButton kind="primary" capture accept="image/*" busy={save.busy} onFiles={files => { if (files[0]) again(files[0]); }}>Foto aufnehmen</FileButton></span>
          <FileButton accept={receiptTypes} busy={save.busy} onFiles={take}>Bild oder PDF wählen</FileButton>
          <p className="ko-muted" aria-live="polite">{save.busy ? 'Wird angehängt …' : <span className="only-desktop">Oder die Datei hierher ziehen</span>}</p>
        </DropZone>
      )}
    </Dialog>
  );
}

export default function Missing({ year }: { year: string }) {
  const entries = useRead('entries'), [open, setOpen] = useState(''), [limit, setLimit] = useState(step);
  return (
    <>
      <div className="filter-bar"><p className="ko-muted">Zu jeder geschäftlichen Buchung gehört fürs Finanzamt ein Beleg.</p><YearSelect year={year} /></div>
      <Loaded query={entries} lines={6}>{all => {
        const items = all.filter(entry => (year === 'alle' || entry.date.startsWith(year)) && entry.classification !== 'private' && !entry.file_name).sort((a, b) => b.date.localeCompare(a.date)), chosen = items.find(entry => entry.id === open);
        if (!items.length) return <Card><Empty title="Alles da"><p>Zu jeder Buchung gibt es einen Beleg.</p></Empty></Card>;
        return (
          <>
            {byMonth(items.slice(0, limit)).map(([key, list]) => <Card key={key} title={month(key)} flush><ul className="plain-list">{list.map(entry => <li key={entry.id}><Row icon={<PlusIcon />} title={entry.description} meta={[date(entry.date), entry.category].filter(Boolean).join(' · ')} right={<Money cent={signedAmount(entry.amount, entry.type)} signed />} onClick={() => setOpen(entry.id)} /></li>)}</ul></Card>)}
            {items.length > limit && <div className="actions"><Button onClick={() => setLimit(limit + step)}>Mehr anzeigen</Button><span className="ko-muted">{limit} von {items.length}</span></div>}
            {chosen && <Attach entry={chosen} onClose={() => setOpen('')} />}
          </>
        );
      }}</Loaded>
    </>
  );
}
