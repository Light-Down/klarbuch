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

const needsCheck = ({ state }: LinkPayment) => state === 'ready' || state === 'review';
const CheckLink = () => <Link to="settings?bereich=stripe" kind="secondary" small>Zahlung prüfen</Link>;

function Payment({ payment: { state, amount, fee, net, message }, number }: { payment: LinkPayment; number?: string }) {
  const facts = [names[state], amount && 'Zahlung ' + euro(amount), fee != null && 'Gebühr ' + euro(fee), net != null && 'Netto ' + euro(net)].filter(Boolean).join(' · ');
  return <p>{number && <><span className="ko-mono">{number}</span> · </>}{facts}{message && <><br />{message}</>}</p>;
}

export function StripeNotice({ rows }: { rows: Row[] }) {
  const waiting = useLinkPayments().filter(needsCheck);
  if (!waiting.length) return null;
  return (
    <Callout tone="warn">
      <p><strong>{waiting.length === 1 ? 'Eine Stripe-Zahlung wartet' : waiting.length + ' Stripe-Zahlungen warten'} auf deine Prüfung.</strong></p>
      <p>Noch keine Einnahme gebucht. Prüfe Zahlung und Gebühr im Stripe-Import und bestätige die Übernahme.</p>
      {waiting.map(payment => <Payment key={payment.sessionId} payment={payment} number={rows.find(row => row.id === payment.invoiceId)?.number ?? 'Rechnung'} />)}
      <CheckLink />
    </Callout>
  );
}

export function StripeState({ id }: { id: string }) {
  const own = useLinkPayments().filter(payment => payment.invoiceId === id && payment.state !== 'imported');
  if (!own.length) return null;
  return (
    <Callout tone={own.some(payment => payment.state === 'failed') ? 'bad' : 'warn'}>
      <p><strong>Zahlung über Stripe</strong></p>{own.map(payment => <Payment key={payment.sessionId} payment={payment} />)}{own.some(needsCheck) && <CheckLink />}
    </Callout>
  );
}
