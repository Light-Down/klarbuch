import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, dateTime, euro, plural, today } from '../../lib/format';
import { Button, Callout, Card, Checkbox, DateField, Dialog, Empty, Loaded, MoneyField, Status, TextField, type Tone } from '../../ui';
import { onlineContracts, onlineWarnings, type OnlineContract } from './logic';
import type { OnlineStatus } from './types';

const invoiceState: Record<string, [string, Tone]> = { paid: ['Bezahlt', 'ok'], open: ['Offen', 'warn'], partial: ['Teilweise bezahlt', 'warn'], cancelled: ['Storniert', 'neutral'] };

export default function Online() {
  const query = useApi<OnlineStatus>('local/online/status'), [limit, setLimit] = useState(50), [transfer, setTransfer] = useState<OnlineContract | null>(null);
  const sync = useAction(() => api('local/online/sync', { body: {} }), { success: 'Abgeglichen.' });
  return (
    <Loaded query={query}>{status => {
      const contracts = onlineContracts(status.objects), warnings = onlineWarnings(status.objects, status.conflicts);
      if (!status.enabled && !status.objects.length) return <><Empty title="Noch nicht eingerichtet"><p>Sobald die Online-Abrechnung mit dieser Umgebung verbunden ist, erscheinen hier Verträge, Anzahlungen und Bestätigungen.</p></Empty>{status.error && <Callout tone="warn"><p>{status.error}</p></Callout>}</>;
      return (
        <div className="stack">
          <Card title="Abgleich" action={status.enabled && <Button kind="primary" small busy={sync.busy} onClick={() => void sync.run()}>Jetzt abgleichen</Button>}>
            <div className="stack"><p>{status.lastSync ? 'Zuletzt ' + dateTime(status.lastSync.at) + ', Stand ' + status.lastSync.sequence + '.' : 'Noch kein Abgleich.'}</p>{status.error && <Callout tone="bad"><p>{status.error}</p></Callout>}</div>
          </Card>
          {warnings.length > 0 && <Callout tone="warn"><p><strong>Zur Prüfung</strong></p><ul className="problem-list">{warnings.map((text, index) => <li key={index}>{text}</li>)}</ul></Callout>}
          {!contracts.length ? <Empty title="Noch keine Verträge" /> : <Card flush title={plural(contracts.length, 'Vertrag', 'Verträge')}>{contracts.slice(0, limit).map(contract => <Contract key={contract.id} contract={contract} onTransfer={() => setTransfer(contract)} />)}</Card>}
          {contracts.length > limit && <div className="actions"><Button onClick={() => setLimit(limit + 50)}>Mehr anzeigen</Button></div>}
          {transfer && <Transfer contract={transfer} onClose={() => setTransfer(null)} />}
        </div>
      );
    }}</Loaded>
  );
}

function Contract({ contract, onTransfer }: { contract: OnlineContract; onTransfer: () => void }) {
  const { invoice } = contract, state = invoice ? invoiceState[invoice.status] ?? [invoice.status, 'neutral' as Tone] : null;
  return (
    <article className="contract">
      <div className="contract-head"><div className="row-main"><strong>{contract.customer}</strong><span className="row-meta">Abgeschlossen {dateTime(contract.acceptedAt)}</span></div>{state ? <Status tone={state[1]}>{state[0]}</Status> : <Status>Anzahlung wird vorbereitet</Status>}</div>
      <div className="actions">
        <a className="ko-btn ko-btn--secondary ko-btn--sm" href={'/api/documents/' + encodeURIComponent(contract.documentId)} target="_blank" rel="noopener">Vertrag {contract.reference}</a>
        {invoice && <a className="ko-btn ko-btn--secondary ko-btn--sm" href={'/invoice/' + encodeURIComponent(invoice.id)} target="_blank" rel="noopener">Rechnung {invoice.number}</a>}
        {contract.remaining > 0 && <Button small onClick={onTransfer}>Überweisung zuordnen</Button>}
      </div>
      {invoice && <p>{euro(contract.paid)} von {euro(invoice.total)} bezahlt</p>}
      {contract.deliveries.length > 0 && <ul>{contract.deliveries.map(item => <li key={item.id}>{item.bad ? <Status tone="warn">{item.text}</Status> : item.text}</li>)}</ul>}
      {contract.payments.length > 0 && <details className="fold"><summary>{plural(contract.payments.length, 'Zahlung', 'Zahlungen')} ansehen</summary><div>{contract.payments.map(payment => (
        <dl key={payment.id} className="facts">
          <dt>{payment.kind === 'refund' ? 'Rückzahlung' : payment.method === 'stripe' ? 'Zahlung über Stripe' : 'Bestätigte Überweisung'}</dt><dd>{euro(payment.amount)} am {date(payment.date)}</dd>
          <dt>Gebühr</dt><dd>{payment.fee != null ? euro(payment.fee) : 'Noch nicht abgerechnet'}</dd>
          {payment.chargeId && <><dt>Stripe-Kennung</dt><dd>{payment.chargeId}</dd></>}{payment.transactionId && <><dt>Abrechnung</dt><dd>{payment.transactionId}</dd></>}
        </dl>
      ))}</div></details>}
    </article>
  );
}

function Transfer({ contract, onClose }: { contract: OnlineContract; onClose: () => void }) {
  // Dieselbe Kennung bei jedem Versuch: Ein zweites Absenden bucht nicht doppelt.
  const [id] = useState(() => 'bank-' + crypto.randomUUID()), [day, setDay] = useState(today()), [amount, setAmount] = useState<number | null>(contract.remaining), [reference, setReference] = useState(''), [confirmed, setConfirmed] = useState(false);
  const save = useAction(() => api('local/online/bank', { body: { id, invoiceId: contract.invoice!.id, amount, date: day, reference: reference.trim(), confirmed } }), { success: 'Überweisung zugeordnet.', onDone: onClose });
  const wrong = amount !== null && (amount <= 0 || amount > contract.remaining);
  return (
    <Dialog title="Überweisung zuordnen" onClose={onClose} busy={save.busy} dirty={!!reference || confirmed} onSubmit={() => void save.run()} footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button type="submit" kind="primary" busy={save.busy} disabled={!confirmed || amount === null || wrong}>Zuordnen</Button></>}>
      <p>{contract.customer}, Rechnung {contract.invoice!.number}. Offen sind {euro(contract.remaining)}.</p>
      <div className="form-grid">
        <DateField label="Datum" required max={today()} value={day} onValue={setDay} />
        <MoneyField label="Betrag" value={amount} onValue={setAmount} error={wrong ? 'Höchstens ' + euro(contract.remaining) + '.' : null} />
        <TextField label="Verwendungszweck oder Bankreferenz" fieldClass="full" required maxLength={200} value={reference} onValue={setReference} />
      </div>
      <Checkbox checked={confirmed} onValue={setConfirmed}>Ich habe den Eingang auf meinem Bankkonto geprüft.</Checkbox>
      {save.error && <Callout tone="bad"><p>{save.error.message}</p></Callout>}
    </Dialog>
  );
}
