// Hinweis auf Zahlungen über Stripe, die noch nicht als Einnahme gebucht sind.
import { useApi } from '../../api/client';
import { euro } from '../../lib/format';
import { Callout, Link } from '../../ui';
import type { Row } from './logic';

type LinkState = 'ready' | 'pending' | 'pending_balance' | 'failed' | 'review' | 'imported';
interface LinkPayment { invoiceId: string; sessionId: string; state: LinkState; amount?: number; fee?: number | null; net?: number | null; message?: string | null }
interface LinkStatus { configured: boolean; payments: LinkPayment[] }

const names: Record<LinkState, string> = { ready: 'Zur Prüfung im Stripe-Import bereit', pending: 'Zahlung wird bestätigt', pending_balance: 'Gebührenabrechnung wird erwartet', failed: 'Zahlung fehlgeschlagen', review: 'Manuell prüfen', imported: 'Übernommen' };

/** Fragt nur nach, solange Zahlungslinks eingerichtet sind. Im Hintergrund pausiert die Abfrage. */
const useLinkPayments = () => useApi<LinkStatus>('local/stripe/links/status', { refetchInterval: query => query.state.data?.configured ? 15_000 : false }).data?.payments ?? [];

const Payment = ({ payment, number }: { payment: LinkPayment; number?: string | null | undefined }) => (
  <p>{number && <><span className="ko-mono">{number}</span> · </>}{names[payment.state] + (payment.amount ? ' · ' : '')}{!!payment.amount && 'Zahlung ' + euro(payment.amount)}{payment.fee != null && ' · Gebühr ' + euro(payment.fee)}{payment.net != null && ' · Netto ' + euro(payment.net)}{payment.message && <><br />{payment.message}</>}</p>
);

export function StripeNotice({ rows }: { rows: Row[] }) {
  const waiting = useLinkPayments().filter(payment => payment.state === 'ready' || payment.state === 'review');
  if (!waiting.length) return null;
  return (
    <Callout tone="warn">
      <p><strong>{waiting.length === 1 ? 'Eine Stripe-Zahlung wartet' : waiting.length + ' Stripe-Zahlungen warten'} auf deine Prüfung.</strong></p>
      <p>Noch keine Einnahme gebucht. Prüfe Zahlung und Gebühr im Stripe-Import und bestätige die Übernahme.</p>
      {waiting.map(payment => <Payment key={payment.sessionId} payment={payment} number={rows.find(row => row.id === payment.invoiceId)?.number ?? 'Rechnung'} />)}
      <Link to="settings?bereich=stripe" kind="secondary" small>Zahlung prüfen</Link>
    </Callout>
  );
}

export function StripeState({ id }: { id: string }) {
  const own = useLinkPayments().filter(payment => payment.invoiceId === id && payment.state !== 'imported');
  if (!own.length) return null;
  return <Callout tone={own.some(payment => payment.state === 'failed') ? 'bad' : 'warn'}><p><strong>Zahlung über Stripe</strong></p>{own.map(payment => <Payment key={payment.sessionId} payment={payment} />)}{own.some(payment => payment.state === 'ready' || payment.state === 'review') && <Link to="settings?bereich=stripe" kind="secondary" small>Zahlung prüfen</Link>}</Callout>;
}
