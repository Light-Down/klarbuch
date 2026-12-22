// Eine Buchung ansehen. Von hier aus: bearbeiten, stornieren, Beleg öffnen, zur Rechnung, Zahlung korrigieren.
import { useState } from 'react';
import { api, invoiceData, useAction } from '../../api/client';
import type { Entry, Invoice } from '../../api/types';
import { date } from '../../lib/format';
import { Button, Dialog, Link, Money, Status, TextField } from '../../ui';
import { countsAsTurnover, fromPayment, missesReceipt } from './list';

export const classificationName = { operating: 'Betrieblich', asset: 'Anlage', private: 'Privat' } as const;
export const receiptUrl = (id: string) => '/api/file/' + encodeURIComponent(id);

export function EntryDetail({ entry, payment, invoicesReady, onClose, onEdit }: { entry: Entry; payment: { invoice: Invoice; paymentId: string } | undefined; /** Rechnungen sind geladen, die Zuordnung ist also bekannt. */ invoicesReady: boolean; onClose: () => void; onEdit: () => void }) {
  const [asking, setAsking] = useState(false), automatic = fromPayment(entry), linked = automatic || !!payment;
  return (
    <>
      <Dialog title={entry.type === 'income' ? 'Einnahme' : 'Ausgabe'} onClose={onClose} footer={<>
        {payment && <Button kind="danger" onClick={() => setAsking(true)}>Zahlung korrigieren</Button>}
        {!linked && <Button kind="danger" disabled={!invoicesReady} onClick={() => setAsking(true)}>Stornieren</Button>}
        {!automatic && <Button kind="primary" disabled={!invoicesReady} onClick={onEdit}>Bearbeiten</Button>}
      </>}>
        <div className="entry-head"><strong className="entry-amount"><Money cent={entry.type === 'income' ? entry.amount : -entry.amount} signed /></strong><span>{entry.description}</span></div>
        <dl className="entry-facts">
          <div><dt>Zahlungsdatum</dt><dd>{date(entry.date)}</dd></div>
          <div><dt>Kategorie</dt><dd>{entry.category}</dd></div>
          <div><dt>Zuordnung</dt><dd>{classificationName[entry.classification]}</dd></div>
          <div><dt>Umsatz nach § 19 UStG</dt><dd>{countsAsTurnover(entry) ? 'Zählt mit' : 'Zählt nicht mit'}</dd></div>
          {entry.note && <div className="entry-note"><dt>Notiz</dt><dd>{entry.note}</dd></div>}
        </dl>
        {payment && <p className="ko-muted">Diese Buchung ist aus einer Zahlung zu {payment.invoice.number ? 'Rechnung ' + payment.invoice.number : 'einer Rechnung'} von {invoiceData(payment.invoice).customer} entstanden.</p>}
        <div className="actions">
          {payment && <Link kind="secondary" to={'invoices/' + encodeURIComponent(payment.invoice.id)}>Zur Rechnung</Link>}
          {entry.file_name
            ? <a className="ko-btn ko-btn--secondary" href={receiptUrl(entry.id)} target="_blank" rel="noopener">{linked && automatic ? 'Rechnung als Beleg ansehen' : 'Beleg ansehen'}</a>
            : missesReceipt(entry) && <Status tone="warn">Beleg fehlt</Status>}
        </div>
      </Dialog>
      {asking && <ReasonDialog entry={entry} paymentId={payment?.paymentId} onClose={() => setAsking(false)} onDone={onClose} />}
    </>
  );
}

/** Fragt nach dem Grund und storniert die Buchung oder nimmt eine falsch erfasste Zahlung zurück. */
function ReasonDialog({ entry, paymentId, onClose, onDone }: { entry: Entry; paymentId: string | undefined; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(''), [checked, setChecked] = useState(false);
  const save = useAction(() => paymentId
    ? api('payments/' + encodeURIComponent(paymentId) + '/void', { body: { reason: reason.trim() } })
    : api('entries/' + encodeURIComponent(entry.id), { method: 'DELETE', body: { reason: reason.trim() } }),
  { success: paymentId ? 'Zahlung korrigiert. Die Rechnung ist wieder offen, soweit etwas fehlt.' : 'Buchung storniert.', onDone });
  const submit = () => { setChecked(true); if (reason.trim()) void save.run(); };
  return (
    <Dialog title={paymentId ? 'Zahlung korrigieren?' : 'Buchung stornieren?'} onClose={onClose} onSubmit={submit} busy={save.busy} footer={<>
      <Button onClick={onClose} disabled={save.busy}>Abbrechen</Button>
      <Button kind="danger" type="submit" busy={save.busy}>{paymentId ? 'Zahlung zurücknehmen' : 'Stornieren'}</Button>
    </>}>
      <p>{paymentId
        ? 'Nur für eine falsch erfasste Zahlung. Die Buchung dazu wird storniert und bleibt in der Historie. Ist wirklich Geld zurückgeflossen, erfasse stattdessen bei der Rechnung eine Rückzahlung.'
        : 'Die Buchung zählt danach nicht mehr mit. Der ursprüngliche Stand und der Beleg bleiben in der Historie.'}</p>
      <TextField label="Grund" autoFocus maxLength={500} placeholder={paymentId ? 'z. B. falsche Rechnung gewählt' : 'z. B. doppelt erfasst'} value={reason} onValue={setReason} error={checked && !reason.trim() ? 'Bitte einen Grund angeben.' : save.error?.message} />
    </Dialog>
  );
}
