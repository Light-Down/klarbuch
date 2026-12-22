// Ein offener Umsatz im Blatt: alles ändern, dann buchen. Mit `step` nacheinander durch mehrere Umsätze.
import { useState, type ReactNode } from 'react';
import { Button, Callout, Dialog, Select, TextField } from '../../ui';
import { date, euro } from '../../lib/format';
import { useBook, type Item } from './booking';
import { actionName, businessPart, isChanged, kindName, kindsFor, missing, rankInvoices, withKind, type Decision } from './decision';
import { Amount, nameOf, Plan } from './parts';
import type { BankState, BookResult, OpenInvoice, Tx } from './types';

export interface Step { position: number; count: number; onLater: () => void; note: ReactNode }

function ShareField({ share, onShare }: { share: number; onShare: (share: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return <TextField label="Anteil in Prozent" type="number" inputMode="numeric" min={0} max={100} step={1} value={text ?? String(share)} onBlur={() => setText(null)}
    onValue={value => { setText(value); const number = Math.round(Number(value)); if (value.trim() && Number.isFinite(number)) onShare(Math.max(0, Math.min(100, number))); }} />;
}

function InvoiceChoice({ tx, invoices, value, onValue }: { tx: Tx; invoices: OpenInvoice[]; value: string; onValue: (id: string) => void }) {
  const ranked = rankInvoices(invoices, tx), [all, setAll] = useState(false), shown = all ? ranked : ranked.filter((invoice, index) => index < 5 || invoice.id === value);
  if (!invoices.length) return <Callout>Es gibt gerade keine offene Rechnung. Du kannst den Eingang als Einnahme buchen.</Callout>;
  return (
    <fieldset className="bank-invoices"><legend className="ko-field__label">Rechnung</legend>
      {shown.map(invoice => {
        const small = invoice.remaining < tx.amount;
        return <label key={invoice.id} className="bank-invoice"><input type="radio" name="rechnung" checked={invoice.id === value} disabled={small} onChange={() => onValue(invoice.id)} />
          <span><strong>{invoice.number}</strong> {invoice.customer}<small>{small ? 'Offen sind nur ' + euro(invoice.remaining) : 'Offen ' + euro(invoice.remaining) + (invoice.remaining === tx.amount ? ', Betrag passt genau' : '')}</small></span></label>;
      })}
      {shown.length < ranked.length && <Button kind="ghost" onClick={() => setAll(true)}>Alle {ranked.length} Rechnungen zeigen</Button>}
    </fieldset>
  );
}

const sources: Record<string, string> = { ki: 'Vorschlag der KI', regel: 'Regel' };
export function BankDetails({ tx }: { tx: Tx }) {
  const s = tx.suggestion;
  return (
    <details className="ko-raw bank-raw"><summary>Details von der Bank</summary>
      <dl>
        <dt>Datum</dt><dd>{date(tx.date)}</dd>
        <dt>{tx.amount > 0 ? 'Absender' : 'Empfänger'}</dt><dd>{[tx.party || 'Nicht angegeben', tx.iban].filter(Boolean).join(' · ')}</dd>
        {tx.text && <><dt>Verwendungszweck</dt><dd className="bank-text">{tx.text}</dd></>}
        {s?.reason && <><dt>Warum dieser Vorschlag</dt><dd>{sources[s.source ?? ''] ?? 'Hinweis'}: {s.reason}{s.confidence && s.confidence !== 'hoch' && ' (Sicherheit ' + s.confidence + ')'}</dd></>}
      </dl>
    </details>
  );
}

export function OpenDialog({ tx, d, state, step, onChange, onClose, onBooked }: { tx: Tx; d: Decision; state: BankState; step?: Step | undefined; onChange: (d: Decision | null) => void; onClose: () => void; onBooked: (items: Item[], result: BookResult) => void }) {
  const book = useBook(onBooked), lacks = missing(d), set = (part: Partial<Decision>) => onChange({ ...d, ...part });
  const booking = d.kind === 'income' || d.kind === 'expense', names = d.kind === 'income' ? state.categories.income : state.categories.expense;
  return (
    <Dialog title={nameOf(tx)} onClose={onClose} busy={book.busy} onSubmit={() => { if (!lacks) void book.run([{ tx, decision: d }]); }} footer={<>
      {step ? <Button disabled={book.busy} onClick={step.onLater}>Später</Button> : <Button disabled={book.busy} onClick={onClose}>Abbrechen</Button>}
      <Button kind="primary" type="submit" className="bank-submit" busy={book.busy} disabled={!!lacks}>{actionName(d)}</Button>
    </>}>
      {step && <div className="bank-step"><span className="ko-muted">{step.position} von {step.count}</span>{step.note}</div>}
      <div className="bank-sum"><strong><Amount tx={tx} /></strong><span className="ko-muted">{[tx.what, tx.via && 'über ' + tx.via, date(tx.date)].filter(Boolean).join(' · ')}</span></div>
      <Plan tx={tx} d={d} state={state} />
      <div className="bank-choice" role="group" aria-label="Zuordnung">{kindsFor(tx).map(kind => <button key={kind} type="button" className="ko-tag" aria-pressed={kind === d.kind} disabled={book.busy} onClick={() => onChange(withKind(d, kind, state.categories))}>{kindName[kind]}</button>)}</div>
      {d.kind === 'invoice' && <InvoiceChoice tx={tx} invoices={state.invoices} value={d.invoiceId} onValue={invoiceId => set({ invoiceId })} />}
      {booking && <div className="form-grid">
        <TextField label="Beschreibung" value={d.description} maxLength={150} error={d.description.trim() ? null : lacks} onValue={description => set({ description })} />
        <Select label="Kategorie" value={d.category} onValue={category => set({ category })} options={[...new Set([...names, d.category])].map(name => [name, name] as const)} />
      </div>}
      {d.kind === 'expense' && <div className="bank-share">
        <div className="bank-choice" role="group" aria-label="Geschäftlicher Anteil">{[100, 50, 20].map(share => <button key={share} type="button" className="ko-tag" aria-pressed={share === d.share} onClick={() => set({ share })}>{share} %</button>)}</div>
        <ShareField share={d.share} onShare={share => set({ share })} />
        {d.share < 100 && <p className="ko-muted">{d.share ? <>Gebucht werden {euro(businessPart(tx, d.share))} von {euro(Math.abs(tx.amount))}.</> : 'Mit 0 % wird der Umsatz als privat aussortiert.'}</p>}
      </div>}
      {isChanged(tx, d) && <div><Button kind="ghost" onClick={() => onChange(null)}>Vorschlag wiederherstellen</Button></div>}
      <BankDetails tx={tx} />
    </Dialog>
  );
}
