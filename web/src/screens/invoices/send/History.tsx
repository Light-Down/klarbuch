import type { UseQueryResult } from '@tanstack/react-query';
import { dateTime } from '../../../lib/format';
import { Loaded, Status, type Tone } from '../../../ui';
import type { Delivery } from './mail';
import './send.css';

const states: Record<string, [name: string, tone: Tone, plain?: string]> = {
  sent: ['Vom Mailserver angenommen', 'ok'], failed: ['Fehlgeschlagen', 'bad'], unknown: ['Unklar, im Postfach prüfen', 'warn', 'Unklar, bitte im Postfach prüfen'],
  queued: ['Vorbereitet', 'neutral'], pending: ['Ausstehend, neuer Versuch folgt', 'warn', 'Ausstehend, wird automatisch wiederholt'], sending: ['Versand läuft', 'info']
};
const copies: Record<string, string> = { accepted: 'vom Mailserver angenommen', failed: 'nicht angenommen', unknown: 'unklar', not_sent: 'nicht gesendet', pending: 'ausstehend' };

/** Versandverlauf. plain: schlichte Liste für die Karte der Einzelansicht, sonst Kästen für den Versanddialog. */
export function History({ query, plain = false }: { query: UseQueryResult<{ history: Delivery[] }, Error>; plain?: boolean }) {
  return <Loaded query={query} lines={2}>{({ history }) => history.length ? <ul className={plain ? 'inv-mails' : 'delivery-list'}>{history.map(item => {
    const [name, tone, longer] = states[item.state] ?? [item.state, 'neutral' as const], automatic = item.mode === 'payment-confirmation';
    const quiet = plain ? 'ko-subtle' : 'ko-muted', Subject = plain ? 'span' : 'strong';
    return <li key={item.id}>
      <div className="delivery-top"><Status tone={tone}>{plain && longer || name}</Status><span className={quiet}>{dateTime(item.sentAt || item.at)}</span></div>
      <Subject>{automatic && (plain ? <strong>Zahlungsbestätigung: </strong> : 'Automatische Zahlungsbestätigung · ')}{item.subject}</Subject>
      <span className="ko-muted">{plain ? 'an' : 'An'} {[item.to, item.to2].filter(Boolean).join(', ')}</span>
      {item.bcc && <span className={quiet}>Kopie an {item.bcc}: {copies[item.bccStatus ?? ''] ?? 'beim Versand vorgesehen'}</span>}
      {[item.recipientWarning, item.archiveWarning, item.error].filter(Boolean).map(text => <span key={text} className={plain ? 'inv-bad' : 'ko-field__error'}>{text}</span>)}
    </li>;
  })}</ul> : <p className="ko-muted">Noch kein Versand.</p>}</Loaded>;
}
