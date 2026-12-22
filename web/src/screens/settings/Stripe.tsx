// Stripe: Verbindung, eingegangene Zahlungen über Zahlungslinks und Import geprüfter Vorgänge. Klarbuch löst bei Stripe hier nichts aus.
import { useState } from 'react';
import { api, useAction, useApi, useRead } from '../../api/client';
import { environment } from '../../lib/environment';
import { dateTime, euro, plural } from '../../lib/format';
import { Button, Callout, Card, Loaded, Row, Status, TextField } from '../../ui';
import { linkState, maskAccount, openPayments } from './logic';
import type { AreaProps } from './screen';
import { StripeImport } from './StripeImport';
import type { LinkStatus, StripeStatus } from './types';

const mode = environment.testing ? 'Sandbox' : 'Live', prefix = environment.testing ? 'rk_test_' : 'rk_live_';
const lists = 'Accounts, Balance, Charges and Refunds';

/** Eingabe für einen Schlüssel. Er wird nur verschickt, nie wieder angezeigt. */
function KeyForm({ label, path, action, success, rights }: { label: string; path: string; action: string; success: string; rights: string[] }) {
  const [key, setKey] = useState('');
  const connect = useAction((value: string) => api(path, { body: { key: value } }), { success, onDone: () => setKey('') });
  return (
    <form className="stack" style={{ gap: 'var(--space-4)' }} onSubmit={event => { event.preventDefault(); void connect.run(key.trim()); }}>
      <TextField label={label} type="password" autoComplete="off" required placeholder={prefix + '…'} value={key} onValue={setKey} error={connect.error?.message ?? null} hint="Liegt nur im geschützten Schlüsselspeicher und kommt nicht in Sicherungen." />
      <div className="ko-muted"><p>Lege in Stripe einen eingeschränkten Schlüssel ({prefix}) mit diesen Rechten an:</p>{rights.map(text => <p key={text}>{text}</p>)}</div>
      <div className="actions"><Button type="submit" kind="primary" busy={connect.busy} disabled={!key.trim()}>{action}</Button></div>
    </form>
  );
}

export default function Stripe({ query }: AreaProps) {
  const status = useApi<StripeStatus>('local/stripe/status'), links = useApi<LinkStatus>('local/stripe/links/status');
  const [from, setFrom] = useState<{ day: string; run: number } | null>(() => { const day = query.get('von'); return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { day, run: 1 } : null; });
  return (
    <div className="stack">
      <Loaded query={status}>{data => <>
        <Card title="Konto" action={<Status tone={data.configured ? 'ok' : 'neutral'}>{data.configured ? 'Verbunden' : 'Nicht verbunden'}</Status>}>
          <div className="stack">
            {data.configured && <dl className="facts"><dt>Konto</dt><dd>{data.name ?? 'Stripe'} ({maskAccount(data.account)})</dd>{data.expires && <><dt>Gilt bis</dt><dd>{new Date(data.expires).toLocaleDateString('de-DE')}</dd></>}</dl>}
            {!data.configured && data.pending && <Callout tone="warn"><p>Eine Sandbox ist angelegt ({maskAccount(data.pending.account)}). Ordne sie bis {new Date(data.pending.expires).toLocaleDateString('de-DE')} deinem Stripe-Konto zu und verbinde danach den Schlüssel.</p><a className="ko-btn ko-btn--secondary" href={data.pending.claimUrl} target="_blank" rel="noreferrer noopener">Sandbox zuordnen</a></Callout>}
            <details className="fold" open={!data.configured}><summary>{data.configured ? 'Schlüssel ändern' : 'Schlüssel hinterlegen'}</summary><div>
              <KeyForm label={mode + '-Schlüssel'} path="local/stripe/connect" action={environment.testing ? 'Sandbox verbinden' : 'Live-Konto verbinden'} success="Stripe verbunden." rights={['Nur lesen: ' + lists + ', Balance Transaction Sources.']} />
            </div></details>
          </div>
        </Card>
      </>}</Loaded>
      <Loaded query={links}>{data => <PaymentLinks status={data} onCheck={day => setFrom(old => ({ day, run: (old?.run ?? 0) + 1 }))} canImport={!!status.data?.configured} />}</Loaded>
      {status.data?.configured && <StripeImport key={from?.run ?? 0} from={from?.day ?? null} />}
      <p className="ko-muted">Der Import liest nur. Klarbuch bucht erst, wenn du bestätigst, und löst bei Stripe keine Auszahlungen oder Erstattungen aus.</p>
    </div>
  );
}

function PaymentLinks({ status, onCheck, canImport }: { status: LinkStatus; onCheck: (from: string) => void; canImport: boolean }) {
  const [all, setAll] = useState(false), sync = useAction(() => api('local/stripe/sync', { body: {} }), { success: 'Zahlungen abgeglichen.' });
  const open = openPayments(status.payments), shown = all ? status.payments : open, invoices = useRead('invoices', { enabled: status.payments.length > 0 });
  const last = typeof status.lastSync === 'string' ? status.lastSync : status.lastSync?.at;
  const row = (id: string) => { const invoice = invoices.data?.find(item => item.id === id), data = invoice && JSON.parse(invoice.data) as { customer: string; date: string }; return { title: invoice ? (invoice.number ?? 'Entwurf') + ' ' + data!.customer : 'Rechnung', day: data?.date }; };
  return (
    <Card title="Zahlungslinks" action={<Status tone={status.configured ? 'ok' : 'neutral'}>{status.configured ? 'Verbunden' : 'Nicht verbunden'}</Status>}>
      <div className="stack">
        <p>Mit einem Zahlungslink zahlen Kunden direkt aus der Rechnungs-E-Mail. Klarbuch gleicht die Zahlungen von selbst ab.</p>
        {status.syncError && <Callout tone="warn"><p>Der letzte Abgleich hat nicht geklappt: {status.syncError}</p></Callout>}
        {status.configured && <dl className="facts"><dt>Letzter Abgleich</dt><dd>{last ? dateTime(last) : 'Noch keiner'}</dd><dt>Sofortmeldung von Stripe</dt><dd>{status.listener}</dd></dl>}
        {shown.length > 0 && <div className="ko-setgroup">{shown.slice(0, 50).map((payment, index) => {
          const invoice = row(payment.invoiceId), state = linkState[payment.state] ?? { name: payment.state, tone: 'info' as const };
          return <Row key={index} title={invoice.title} meta={<>{euro(payment.amount)}{payment.message && <><br />{payment.message}</>}</>} right={<><Status tone={state.tone}>{state.name}</Status>{payment.state === 'ready' && canImport && invoice.day && <Button small onClick={() => onCheck(invoice.day!)}>Prüfen</Button>}</>} />;
        })}</div>}
        {status.configured && <div className="actions">
          <Button busy={sync.busy} onClick={() => void sync.run()}>{sync.busy ? 'Wird abgeglichen …' : 'Zahlungen abgleichen'}</Button>
          {status.payments.length > open.length && <Button kind="ghost" onClick={() => setAll(!all)}>{all ? 'Übernommene ausblenden' : plural(status.payments.length - open.length, 'übernommene Zahlung', 'übernommene Zahlungen') + ' zeigen'}</Button>}
        </div>}
        <details className="fold"><summary>{status.configured ? 'Schlüssel für Zahlungslinks ändern' : 'Schlüssel für Zahlungslinks hinterlegen'}</summary><div>
          <KeyForm label={mode + '-Schlüssel für Zahlungslinks'} path="local/stripe/links/connect" action="Zahlungslinks verbinden" success="Zahlungslinks verbunden." rights={['Lesen: ' + lists + ', Payment Intents, Events.', 'Schreiben: Products, Prices, Payment Links, Checkout Sessions, Stripe CLI.', 'Der Schlüssel für den Import bleibt davon unberührt.']} />
        </div></details>
      </div>
    </Card>
  );
}
