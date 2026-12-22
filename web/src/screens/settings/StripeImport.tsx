import { useEffect, useRef, useState } from 'react';
import { api, useAction } from '../../api/client';
import { date, euro, plural, today } from '../../lib/format';
import { Button, Callout, Card, DateField, Empty, Select, Status } from '../../ui';
import { maxImport, stripeAmount, stripeKind } from './logic';
import type { StripePreview, StripeRow } from './types';

/** from: beginnt sofort mit der Vorschau ab diesem Tag (Knopf „Prüfen“ an einer Zahlung). */
export function StripeImport({ from: asked }: { from: string | null }) {
  const now = today(), [from, setFrom] = useState(asked ?? now.slice(0, 8) + '01'), [to, setTo] = useState(now), box = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<StripePreview | null>(null), [chosen, setChosen] = useState<Record<string, boolean>>({}), [invoices, setInvoices] = useState<Record<string, string>>({}), [limit, setLimit] = useState(50), [warning, setWarning] = useState('');
  const reset = () => { setPreview(null); setChosen({}); setLimit(50); setWarning(''); };
  const load = useAction(() => api<StripePreview>('local/stripe/preview', { body: { from, to } }), { onDone: result => { setPreview(result); setChosen({}); setInvoices(Object.fromEntries(result.rows.map(row => [row.id, row.invoiceId ?? '']))); } });
  const picked = preview?.rows.filter(row => row.importable && chosen[row.id]) ?? [];
  const take = useAction(() => api<{ transactions: number; backupWarning?: string | null }>('local/stripe/confirm', { body: { token: preview!.token, items: picked.map(row => ({ id: row.id, invoiceId: invoices[row.id] || null })) } }), {
    success: result => plural(result.transactions, 'Stripe-Vorgang', 'Stripe-Vorgänge') + ' übernommen.',
    onDone: result => { reset(); setWarning(result.backupWarning ?? ''); }
  });
  const started = useRef(false);
  useEffect(() => { if (!asked || started.current) return; started.current = true; box.current?.scrollIntoView({ block: 'start' }); void load.run(); }, [asked, load.run]);
  const free = preview?.rows.filter(row => row.importable) ?? [], full = picked.length >= maxImport;

  return (
    <div ref={box} className="stack">
      <Card title="Zahlungen übernehmen">
        <form className="stack" onSubmit={event => { event.preventDefault(); reset(); void load.run(); }}>
          <div className="form-grid">
            <DateField label="Von" required max={to || now} value={from} onValue={value => { setFrom(value); reset(); }} />
            <DateField label="Bis" required min={from} max={now} value={to} onValue={value => { setTo(value); reset(); }} />
          </div>
          <div className="actions"><Button type="submit" kind={preview ? 'secondary' : 'primary'} busy={load.busy}>{load.busy ? 'Stripe wird gelesen …' : preview ? 'Neu laden' : 'Vorschau laden'}</Button></div>
          {(take.error ?? load.error) && <Callout tone="bad"><p>{(take.error ?? load.error)!.message}</p></Callout>}
          {warning && <Callout tone="warn"><p>{warning}</p></Callout>}
        </form>
      </Card>
      {preview && !preview.rows.length && <Empty title="Keine Vorgänge in diesem Zeitraum" />}
      {preview && preview.rows.length > 0 && (
        <Card flush title={plural(preview.rows.length, 'Vorgang', 'Vorgänge')} action={<span className="ko-muted">{free.length} bereit, {preview.rows.filter(row => row.alreadyImported).length} schon übernommen</span>}>
          <div role="list">{preview.rows.slice(0, limit).map(row => (
            <ImportRow key={row.id} row={row} checked={!!chosen[row.id]} locked={full && !chosen[row.id]} onCheck={on => setChosen(now => ({ ...now, [row.id]: on }))} invoice={invoices[row.id] ?? ''} onInvoice={id => setInvoices(now => ({ ...now, [row.id]: id }))} choices={preview.invoices} />
          ))}</div>
          {preview.rows.length > limit && <div className="actions" style={{ padding: 'var(--space-3) var(--space-5)' }}><Button onClick={() => setLimit(limit + 50)}>Mehr anzeigen</Button></div>}
          {free.length > 0 && <div className="pick-bar">
            <Button kind="primary" busy={take.busy} disabled={!picked.length} onClick={() => void take.run()}>{take.busy ? 'Wird übernommen …' : picked.length ? picked.length + ' übernehmen' : 'Auswahl übernehmen'}</Button>
            <Button disabled={take.busy} onClick={() => setChosen(picked.length ? {} : Object.fromEntries(free.slice(0, maxImport).map(row => [row.id, true])))}>{picked.length ? 'Auswahl aufheben' : free.length > maxImport ? 'Die ersten ' + maxImport + ' auswählen' : 'Alle auswählen'}</Button>
          </div>}
        </Card>
      )}
    </div>
  );
}

function ImportRow({ row, checked, locked, onCheck, invoice, onInvoice, choices }: { row: StripeRow; checked: boolean; locked: boolean; onCheck: (on: boolean) => void; invoice: string; onInvoice: (id: string) => void; choices: StripePreview['invoices'] }) {
  const inEuro = row.currency === 'eur', assignable = row.kind === 'receipt' || row.kind === 'refund';
  return (
    <div className="stripe-row" role="listitem">
      {row.importable ? <label className="stripe-pick"><input type="checkbox" className="ko-check" checked={checked} disabled={locked} aria-label={row.description + ' übernehmen'} onChange={event => onCheck(event.target.checked)} /></label> : <span />}
      <div className="row-main"><span className="row-title">{row.description}</span><span className="row-meta">{date(row.date)}, {stripeKind[row.kind]}</span></div>
      <div className="stripe-amount"><strong className="num">{inEuro ? euro(row.amount) : stripeAmount(row.amount, row.currency)}</strong>{inEuro && row.fee !== 0 && <small>Gebühr {euro(row.fee)}<br />Netto {euro(row.net)}</small>}</div>
      {!row.importable && <span className="stripe-note"><Status tone={row.alreadyImported ? 'ok' : 'warn'}>{row.error}</Status></span>}
      {checked && assignable && <Select label="Zuordnen" value={invoice} onValue={onInvoice} options={[['', 'Als eigene Buchung'], ...choices.filter(item => row.kind === 'refund' || item.status !== 'cancelled').map(item => [item.id, item.number + ' ' + item.customer] as const)]} />}
    </div>
  );
}
