import { Button } from '../../ui';
import { setQuery } from '../../lib/router';
import { useBook } from './booking';
import { actionName, missing, type Decision } from './decision';
import { Amount, dayName, initial, nameOf, Plan } from './parts';
import type { BankState, BookResult, Tx } from './types';
import type { Item } from './booking';

/** Ein offener Umsatz: wer, wofür, wie viel, der Vorschlag und die Knöpfe dazu. */
export function TxCard({ tx, d, state, onBooked }: { tx: Tx; d: Decision; state: BankState; onBooked: (items: Item[], result: BookResult) => void }) {
  const book = useBook(onBooked), open = () => setQuery({ id: tx.id }), lacks = missing(d);
  return (
    <li className="ko-txn bank-card" data-id={tx.id} aria-busy={book.busy || undefined}>
      <button type="button" className="ko-txn__head bank-head" onClick={open} aria-label={nameOf(tx) + ' öffnen'}>
        <span className="ko-merchant" aria-hidden="true">{initial(tx)}</span>
        <span className="bank-who"><span className="ko-txn__name">{nameOf(tx)}</span><span className="ko-txn__sub">{[tx.what, tx.via && 'über ' + tx.via, dayName(tx.date)].filter(Boolean).join(' · ')}</span></span>
        <span className="ko-txn__amt"><Amount tx={tx} /></span>
      </button>
      <Plan tx={tx} d={d} state={state} />
      <div className="bank-buttons">
        {lacks ? <Button kind="primary" onClick={open}>{d.kind === 'invoice' ? 'Rechnung wählen' : 'Ergänzen'}</Button>
          : <Button kind="primary" busy={book.busy} onClick={() => void book.run([{ tx, decision: d }])}>{actionName(d)}</Button>}
        <Button disabled={book.busy} onClick={open}>Ändern</Button>
        {tx.amount < 0 && d.kind !== 'private' && <Button kind="ghost" disabled={book.busy} onClick={() => void book.run([{ tx, decision: { kind: 'private', reason: 'Privat (Bankkonto-Seite)' } }])}>Privat</Button>}
      </div>
    </li>
  );
}
