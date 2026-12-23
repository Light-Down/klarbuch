// Ein erledigter Umsatz: was daraus wurde, Beleg ergänzen, Aussortiertes zurückholen.
import { api, useAction } from '../../api/client';
import type { Entry } from '../../api/types';
import { Button, Callout, Dialog, FileButton, Link, Skeleton } from '../../ui';
import { date, euro } from '../../lib/format';
import { useReopen } from './booking';
import { sentence } from './decision';
import { BankDetails } from './OpenDialog';
import { Amount, nameOf } from './parts';
import type { Tx, TxDetail } from './types';

/** Hängt eine Datei an die Buchung, alle anderen Angaben bleiben gleich. */
function attach(entry: Entry, file: File) {
  if (file.size > 10 * 1024 * 1024) throw new Error('Der Beleg darf höchstens 10 MB groß sein.');
  const form = new FormData();
  for (const [key, value] of Object.entries({ id: entry.id, version: entry.version, date: entry.date, description: entry.description, type: entry.type, amount: (entry.amount / 100).toFixed(2), category: entry.category, note: entry.note, classification: entry.classification, turnover: entry.turnover === 1 ? 1 : 0, reason: 'Beleg ergänzt' })) form.set(key, String(value));
  form.set('file', file);
  return api('entries', { body: form });
}

export function Receipt({ entry }: { entry: Entry }) {
  const add = useAction(async (file: File) => attach(entry, file), { success: 'Beleg angehängt.' });
  if (entry.file_name) return <a className="ko-btn ko-btn--secondary" href={'/api/file/' + encodeURIComponent(entry.id)} target="_blank" rel="noreferrer">Beleg ansehen</a>;
  return <FileButton accept=".pdf,.jpg,.jpeg,.png,.xml,application/pdf,image/jpeg,image/png" busy={add.busy} onFiles={files => { if (files[0]) void add.run(files[0]); }}>{add.busy ? 'Wird angehängt …' : 'Beleg anhängen'}</FileButton>;
}

function Outcome({ tx, detail }: { tx: Tx; detail: TxDetail }) {
  const { entry, entryId } = detail, payment = !!tx.result?.invoiceId;
  if (payment) return <p>Als Zahlung zu Rechnung <b>{tx.result?.number}</b> gebucht.</p>;
  if (tx.status === 'booked') return entry
    ? <p>Als <b>{entry.description}</b> gebucht: {euro(entry.amount)}, {entry.category}, {date(entry.date)}.</p>
    : <Callout tone="warn">{entryId ? 'Die Buchung dazu wurde inzwischen gelöscht. Der Umsatz bleibt erledigt.' : 'Zu diesem Umsatz ist keine Buchung vermerkt.'}</Callout>;
  return <p>{tx.decision?.kind === 'skip' ? <><b>Schon erfasst</b>, deshalb nicht noch einmal gebucht.</> : <><b>Privat</b>, nicht in der Buchhaltung.</>} {sentence(tx.decision?.reason)}</p>;
}

export function DoneDialog({ tx, detail, error, onClose, onReopened }: { tx: Tx; detail: TxDetail | undefined; error: Error | null; onClose: () => void; onReopened: (id: string) => void }) {
  const reopen = useReopen(() => onReopened(tx.id)), entry = detail?.entry;
  return (
    <Dialog title={nameOf(tx)} onClose={onClose} busy={reopen.busy} footer={tx.status === 'ignored' && <Button busy={reopen.busy} onClick={() => void reopen.run(tx.id)}>Zurückholen</Button>}>
      <div className="bank-sum"><strong><Amount tx={tx} /></strong><span className="ko-muted">{[tx.what, tx.via && 'über ' + tx.via, date(tx.date)].filter(Boolean).join(' · ')}</span></div>
      {detail ? <Outcome tx={tx} detail={detail} /> : error ? <Callout tone="bad">{error.message}</Callout> : <Skeleton lines={2} />}
      {tx.result?.invoiceId ? <div className="actions"><Link kind="secondary" to={'invoices/' + tx.result.invoiceId}>Rechnung öffnen</Link></div>
        : entry && <div className="actions"><Link kind="secondary" to={'entries?id=' + encodeURIComponent(entry.id)}>Buchung öffnen</Link>{entry.type === 'expense' && <Receipt key={entry.version} entry={entry} />}</div>}
      {tx.status === 'booked' && <p className="ko-subtle">{tx.result?.invoiceId ? 'Stimmt etwas nicht? Die Zahlung lässt sich in der Rechnung stornieren.' : entry && 'Stimmt etwas nicht? Betrag, Kategorie und Text änderst du in der Buchung.'}</p>}
      <BankDetails tx={tx} />
    </Dialog>
  );
}
