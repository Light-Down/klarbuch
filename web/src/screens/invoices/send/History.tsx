import type { UseQueryResult } from '@tanstack/react-query';
import { dateTime } from '../../../lib/format';
import { Loaded, Status, type Tone } from '../../../ui';
import type { Delivery } from './mail';

const states: Record<string, [string, Tone]> = {
  sent: ['Vom Mailserver angenommen', 'ok'], failed: ['Fehlgeschlagen', 'bad'], unknown: ['Unklar, im Postfach prüfen', 'warn'],
  queued: ['Vorbereitet', 'neutral'], pending: ['Ausstehend, neuer Versuch folgt', 'warn'], sending: ['Versand läuft', 'info']
};
const copies: Record<string, string> = { accepted: 'vom Mailserver angenommen', failed: 'nicht angenommen', unknown: 'unklar', not_sent: 'nicht gesendet', pending: 'ausstehend' };

export function History({ query }: { query: UseQueryResult<{ history: Delivery[] }, Error> }) {
  return <Loaded query={query} lines={2}>{({ history }) => history.length ? <ul className="delivery-list">{history.map(item => {
    const [name, tone] = states[item.state] ?? [item.state, 'neutral' as const], problems = [item.recipientWarning, item.archiveWarning, item.error].filter(Boolean);
    return <li key={item.id}>
      <div className="delivery-top"><Status tone={tone}>{name}</Status><span className="ko-muted">{dateTime(item.sentAt ?? item.at)}</span></div>
      <strong>{item.mode === 'payment-confirmation' && 'Automatische Zahlungsbestätigung · '}{item.subject}</strong>
      <span className="ko-muted">An {[item.to, item.to2].filter(Boolean).join(', ')}</span>
      {item.bcc && <span className="ko-muted">Kopie an {item.bcc}: {copies[item.bccStatus ?? ''] ?? 'beim Versand vorgesehen'}</span>}
      {problems.map(text => <span key={text} className="ko-field__error">{text}</span>)}
    </li>;
  })}</ul> : <p className="ko-muted">Noch kein Versand.</p>}</Loaded>;
}
