// Dialoge rund um eine Rechnung: Zahlung, Rückzahlung, falsche Zahlung stornieren, Rechnung stornieren.
import { useState } from 'react';
import { api, ApiError, useAction, useRead } from '../../api/client';
import type { Payment } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { Button, Callout, DateField, Dialog, MoneyField, TextArea } from '../../ui';
import { buildItems, paymentEffect, paymentName, type Item, type Row } from './logic';
import { Icon, StateBadge } from './parts';

const path = (id: string, action: string) => 'invoices/' + encodeURIComponent(id) + '/' + action;
const Problem = ({ error }: { error: Error | null }) => error && <div className="ko-callout callout-bad" role="alert"><p>{error.message}</p></div>;

export function PaymentSums({ item }: { item: Item }) {
  const { row } = item, settled = row.paid_amount - row.direct_paid, share = row.total > 0 ? Math.min(100, Math.round(row.paid_amount / row.total * 1000) / 10) : 0;
  return (
    <div className="inv-sums">
      <div className="ko-paysum">
        <div><span className="ko-label">Rechnungsbetrag</span><strong>{euro(row.total)}</strong></div>
        <div><span className="ko-label">Eingegangen</span><strong className={row.direct_paid > 0 ? 'num--pos' : undefined}>{euro(row.direct_paid)}</strong></div>
        <div><span className="ko-label">{row.status === 'cancelled' ? 'Offen (storniert)' : 'Offen'}</span><strong className={item.overdue ? 'inv-bad' : item.remaining ? 'inv-warn' : undefined}>{euro(item.remaining)}</strong></div>
      </div>
      <div className="ko-progress" role="img" aria-label={share + ' Prozent bezahlt'}><span style={{ width: share + '%', background: 'var(--positive)' }} /></div>
      {settled > 0 && <p className="ko-muted">Dazu {euro(settled)} aus verrechneten Anzahlungen.</p>}
    </div>
  );
}

export function PaymentList({ payments, onVoid }: { payments: Payment[]; onVoid?: (payment: Payment) => void }) {
  return <div>{payments.map(payment => (
    <div key={payment.id} className="ko-payrow">
      <span className="ko-todo__icon"><Icon name={payment.kind === 'refund' ? 'back' : 'bank'} /></span>
      <span>{paymentName(payment)}<small>{date(payment.date)}</small></span>
      <span className={'ko-payrow__amt num ' + (payment.kind === 'refund' ? 'num--neg' : 'num--pos')}>{payment.kind === 'refund' ? '− ' : '+ '}{euro(Math.abs(payment.amount))}</span>
      {onVoid && <div className="inv-void"><Button small kind="ghost" onClick={() => onVoid(payment)}>Falsch erfasst? Stornieren</Button></div>}
    </div>
  ))}</div>;
}

/** Zahlung oder tatsächliche Rückzahlung erfassen. */
export function PaymentDialog({ item: opened, action, onClose }: { item: Item; action: 'pay' | 'refund'; onClose: () => void }) {
  // Immer der aktuelle Stand, auch wenn inzwischen eine Zahlung dazukam.
  const rows = useRead('invoices').data, fresh = rows?.find(entry => entry.id === opened.row.id), item = fresh && fresh !== opened.row && rows ? buildItems(rows as Row[], today()).find(entry => entry.row.id === fresh.id) ?? opened : opened;
  const { row, data } = item, refund = action === 'refund', preset = refund ? opened.row.direct_paid : opened.row.remaining;
  // Eine Kennung je geöffnetem Formular: Kommt derselbe Auftrag doppelt an, bucht der Server nur einmal.
  const [key] = useState(() => crypto.randomUUID()), [amount, setAmount] = useState<number | null>(preset), [day, setDay] = useState(today), [first] = useState(today);
  const save = useAction(() => api<Row>(path(row.id, action), { body: { date: day, amount, idempotencyKey: key } }), {
    success: refund ? 'Rückzahlung dokumentiert.' : 'Zahlung als Einnahme gespeichert.', onDone: onClose, onError: () => true
  });
  // Ging nur die Antwort verloren, steht die Zahlung nach dem Neuladen schon da.
  const unsure = save.error instanceof ApiError && !save.error.status;
  const arrived = unsure ? row.payments.find(payment => payment.kind === (refund ? 'refund' : 'receipt') && payment.amount === amount && payment.date === day && !opened.row.payments.some(old => old.id === payment.id)) : undefined;
  const effect = paymentEffect(row, action, amount);
  if (arrived) return (
    <Dialog title={refund ? 'Rückzahlung ist gespeichert' : 'Zahlung ist gespeichert'} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Fertig</Button>}>
      <Callout tone="ok"><p role="status">{refund ? 'Die Rückzahlung' : 'Die Zahlung'} über {euro(arrived.amount)} vom {date(arrived.date)} ist trotz der Unterbrechung angekommen. Du musst nichts wiederholen.</p></Callout>
      <PaymentSums item={item} />
    </Dialog>
  );
  return (
    <Dialog title={refund ? 'Tatsächliche Rückzahlung erfassen' : 'Zahlung erfassen'} onClose={onClose} busy={save.busy} dirty={amount !== preset || day !== first} onSubmit={() => { if (effect && !effect.wrong) void save.run(); }}
      footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={save.busy} disabled={!effect || effect.wrong || !day}>{refund ? 'Rückzahlung speichern' : 'Zahlung speichern'}</Button></>}>
      <div className="inv-who"><div><strong>{data.customer}</strong><span className="ko-muted"><span className="ko-mono">{row.number}</span>{data.dueDate && ' · fällig ' + date(data.dueDate)}</span></div><StateBadge item={item} /></div>
      <PaymentSums item={item} />
      {row.payments.length > 0 && <details className="inv-details"><summary>Zahlungsverlauf ({row.payments.length})</summary><PaymentList payments={row.payments} /></details>}
      <div className="form-grid">
        <MoneyField label={refund ? 'Zurückgezahlter Betrag' : 'Betrag'} value={amount} onValue={setAmount} />
        <DateField label={refund ? 'Tag der Rückzahlung' : 'Tag des Zahlungseingangs'} value={day} onValue={setDay} max={today()} required />
      </div>
      {effect && <p className={effect.wrong ? 'inv-bad' : 'ko-muted'} role="status">{effect.text}</p>}
      <p className="ko-subtle">{refund ? 'Nur eintragen, wenn das Geld wirklich zurückgezahlt wurde. Es entsteht eine Ausgabe.' : 'Es entsteht eine Einnahme in deinen Buchungen. Bitte nur erfassen, wenn sie dort noch nicht steht.'}</p>
      <Problem error={save.error} />
    </Dialog>
  );
}

function ReasonDialog({ title, text, action, withDate, minDate, work, success, onClose }: { title: string; text: string; action: string; withDate?: boolean; minDate?: string; work: (reason: string, day: string) => Promise<unknown>; success: string; onClose: () => void }) {
  const [reason, setReason] = useState(''), [day, setDay] = useState(today), [first] = useState(today);
  const save = useAction(work, { success, onDone: onClose, onError: () => true });
  return (
    <Dialog title={title} onClose={onClose} busy={save.busy} dirty={!!reason || day !== first} onSubmit={() => { if (reason.trim()) void save.run(reason.trim(), day); }}
      footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button kind="danger" type="submit" busy={save.busy} disabled={!reason.trim() || (withDate && !day)}>{action}</Button></>}>
      <p>{text}</p>
      <TextArea label="Grund" value={reason} onValue={setReason} maxLength={500} rows={3} required autoFocus />
      {withDate && <DateField label="Datum der Stornorechnung" value={day} onValue={setDay} min={minDate} max={today()} required />}
      <Problem error={save.error} />
    </Dialog>
  );
}

export const CancelDialog = ({ item, onClose }: { item: Item; onClose: () => void }) => <ReasonDialog title="Rechnung stornieren" action="Rechnung stornieren" withDate minDate={item.data.date}
  text={item.row.number + ' für ' + item.data.customer + ': Es wird eine eigene Stornorechnung erstellt. Das Original bleibt erhalten. Tatsächliche Rückzahlungen erfasst du anschließend separat. Für eine korrigierte Rechnung kannst du danach einen Ersatzentwurf erstellen.'}
  work={(reason, date) => api(path(item.row.id, 'cancel'), { body: { reason, date } })} success="Rechnung storniert. Die Stornorechnung liegt in der Liste." onClose={onClose} />;

export const VoidDialog = ({ payment, onClose }: { payment: Payment; onClose: () => void }) => <ReasonDialog title={payment.kind === 'refund' ? 'Fehlerhafte Rückzahlung stornieren' : 'Fehlerhafte Zahlung stornieren'} action="Erfassung stornieren"
  text={paymentName(payment) + ' über ' + euro(payment.amount) + ' vom ' + date(payment.date) + '. Nur für eine falsch erfasste Zahlung. Die zugehörige Buchung wird mit Historie storniert. Wenn tatsächlich Geld zurückgezahlt wurde, nutze stattdessen „Rückzahlung“.'}
  work={reason => api('payments/' + encodeURIComponent(payment.id) + '/void', { body: { reason } })} success="Korrektur mit Historie dokumentiert." onClose={onClose} />;

export { Problem };
