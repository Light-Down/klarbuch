// Eine Rechnung: nächster Schritt, Beträge, Zahlungen, Positionen, Dokumente, Versand und Zusammenhänge.
import { useMemo, useState, type ReactNode } from 'react';
import { api, useAction, useApi, useRead } from '../../api/client';
import type { Payment } from '../../api/types';
import { date, dateTime, euro, today } from '../../lib/format';
import { Button, Callout, Card, Empty, Link, Loaded, Menu, PageHead, Status, type Tone } from '../../ui';
import { stepLabel, useInvoiceActions } from './actions';
import { PaymentList, PaymentSums, VoidDialog } from './dialogs';
import './invoices.css';
import { buildItems, can, kindName, nextStep, type Item, type Row } from './logic';
import { DocLink, StateBadge } from './parts';
import { StripeState } from './stripe';

interface Delivery {
  id: string; state: 'sent' | 'failed' | 'unknown' | 'queued' | 'pending' | 'sending'; mode?: string; to?: string; to2?: string; subject?: string;
  bcc?: string; bccStatus?: string; at: string; sentAt?: string; recipientWarning?: string; archiveWarning?: string; error?: string;
}
const deliveryStates: Record<Delivery['state'], [name: string, tone: Tone]> = { sent: ['Vom Mailserver angenommen', 'ok'], failed: ['Fehlgeschlagen', 'bad'], unknown: ['Unklar, bitte im Postfach prüfen', 'warn'], queued: ['Vorbereitet', 'neutral'], pending: ['Ausstehend, wird automatisch wiederholt', 'warn'], sending: ['Versand läuft', 'info'] };
const bccStates: Record<string, string> = { accepted: 'vom Mailserver angenommen', failed: 'nicht angenommen', unknown: 'unklar', not_sent: 'nicht gesendet', pending: 'ausstehend' };

export default function Detail({ id }: { id: string }) {
  const invoices = useRead('invoices');
  return <Loaded query={invoices} lines={8}>{rows => <Content rows={rows} id={id} />}</Loaded>;
}

function Content({ rows, id }: { rows: Row[]; id: string }) {
  const items = useMemo(() => buildItems(rows, today()), [rows]), item = items.find(entry => entry.row.id === id), actions = useInvoiceActions();
  const mail = !!item && item.issued && item.row.kind !== 'cancellation' && !item.data.historical;
  const history = useApi<{ history: Delivery[] }>('local/invoices/' + encodeURIComponent(id) + '/delivery/history', { enabled: mail });
  const [voiding, setVoiding] = useState<Payment | null>(null), back = <Link to="invoices" className="inv-back">Alle Rechnungen</Link>;
  if (!item) return <>{back}<Empty title="Rechnung nicht gefunden"><p>Vielleicht gehört sie zu einer anderen Umgebung.</p></Empty></>;
  const { row, data } = item, allowed = can(item), document = '/invoice/' + encodeURIComponent(id), deleted = !!data.draftDeletedAt, busy = actions.busyId === id;
  const next = nextStep(item, history.data && history.data.history.some(entry => entry.mode !== 'payment-confirmation' && entry.state !== 'failed'));
  const title = row.kind === 'cancellation' ? 'Stornorechnung' : row.kind === 'advance' ? 'Anzahlungsrechnung' : kindName[row.kind];
  if (deleted) return <>{back}<PageHead title={data.customer} lead={title + ' über ' + euro(row.total)} /><Callout><p>Dieser Entwurf liegt im Papierkorb.</p><Button busy={busy} onClick={() => void actions.run('restore', item)}>Wiederherstellen</Button></Callout></>;
  const pay = next.step === 'send' && allowed.pay;
  return (
    <div className="stack inv-detail">
      <div>
        {back}
        <PageHead title={data.customer} lead={<span className="inv-lead"><span>{title}{row.number && <> <span className="ko-mono">{row.number}</span></>} vom {date(data.date)}</span><StateBadge item={item} />{data.historical && <span className="ko-badge ko-badge--backfilled">Nachgetragen</span>}</span>}>
          <div className="inv-bar">
            {next.step && <Button kind="primary" busy={busy} onClick={() => void actions.run(next.step!, item)}>{stepLabel(next.step, item, busy)}</Button>}
            {allowed.draft && <Link to={'invoices/' + encodeURIComponent(id) + '/edit'} kind="secondary">Bearbeiten</Link>}
            {row.number && <DocLink href={document}>PDF</DocLink>}
            <Menu label="Weitere Aktionen" items={actions.menu(item, next.step).filter(entry => !entry || (entry.name !== 'Bearbeiten' && entry.name !== 'PDF ansehen'))} />
          </div>
        </PageHead>
      </div>
      <Callout tone={item.overdue ? 'bad' : next.step === 'refund' ? 'warn' : next.title === 'Erledigt' ? 'ok' : 'info'}>
        <p><strong>{next.title}</strong></p><p>{next.text}</p>
        {pay && <Button small onClick={() => void actions.run('pay', item)}>Zahlung erfassen</Button>}
      </Callout>
      {item.issued && <StripeState id={id} />}
      {data.externalImport?.paymentDiscrepancy && <Callout tone="warn"><p>Die Original-PDF enthält abweichende Zahlungsangaben. Es gilt der Stand hier in Klarbuch.</p></Callout>}
      <div className="two-columns">
        <div className="stack">
          {item.issued && row.kind !== 'cancellation' && (
            <Card title="Zahlungen" action={row.payments.length > 0 && <Link to={'entries?q=' + encodeURIComponent(row.number!)} className="inv-link">In Buchungen</Link>}>
              <PaymentSums item={item} />
              {row.payments.length ? <PaymentList payments={row.payments} onVoid={setVoiding} /> : <p className="ko-muted inv-gap">Noch keine Zahlung erfasst.</p>}
              <div className="actions inv-gap">
                {allowed.pay && next.step !== 'pay' && !pay && <Button small onClick={() => void actions.run('pay', item)}>Zahlung erfassen</Button>}
                {allowed.pay && <Button small onClick={() => void actions.run('link', item)}>Zahlungslink und QR-Code</Button>}
                {allowed.refund && next.step !== 'refund' && <Button small kind="ghost" onClick={() => void actions.run('refund', item)}>Rückzahlung erfassen</Button>}
              </div>
            </Card>
          )}
          <Positions item={item} />
          <Documents item={item} document={document} />
        </div>
        <div className="stack">
          <Facts item={item} items={items} />
          {mail && (
            <Card title="Versand" action={allowed.send && <Button small onClick={() => void actions.run('send', item)}>{history.data?.history.length ? 'Erneut senden' : 'Senden'}</Button>}>
              <Loaded query={history} lines={2}>{({ history: list }) => list.length ? <ul className="inv-mails">{list.map(entry => <Mail key={entry.id} entry={entry} />)}</ul> : <p className="ko-muted">Noch kein Versand.</p>}</Loaded>
            </Card>
          )}
        </div>
      </div>
      {voiding && <VoidDialog payment={voiding} onClose={() => setVoiding(null)} />}
      {actions.dialog}
    </div>
  );
}

function Mail({ entry }: { entry: Delivery }) {
  const [name, tone] = deliveryStates[entry.state] ?? [entry.state, 'neutral'];
  return (
    <li>
      <div className="inv-mail-head"><Status tone={tone}>{name}</Status><span className="ko-subtle">{dateTime(entry.sentAt || entry.at)}</span></div>
      <p>{entry.mode === 'payment-confirmation' && <strong>Zahlungsbestätigung: </strong>}{entry.subject}</p>
      <p className="ko-muted">an {[entry.to, entry.to2].filter(Boolean).join(', ')}</p>
      {entry.bcc && <p className="ko-subtle">Kopie an {entry.bcc}: {bccStates[entry.bccStatus ?? ''] ?? 'beim Versand vorgesehen'}</p>}
      {[entry.recipientWarning, entry.archiveWarning, entry.error].filter(Boolean).map(text => <p key={text} className="inv-bad">{text}</p>)}
    </li>
  );
}

const count = (value: number) => value.toLocaleString('de-DE', { maximumFractionDigits: 2 });
function Positions({ item: { row, data } }: { item: Item }) {
  const sign = row.kind === 'cancellation' ? -1 : 1, advances = data.advances ?? [], settled = advances.reduce((total, advance) => total + advance.total, 0);
  return (
    <Card title="Positionen">
      <ul className="inv-items">{data.items.map((entry, index) => (
        <li key={index}><div><strong>{entry.description}</strong><span className="ko-subtle">{count(entry.quantity)}{entry.unit && ' ' + entry.unit} zu {euro(entry.price)}</span></div><span className="num">{euro(sign * Math.round(entry.quantity * entry.price))}</span></li>
      ))}</ul>
      <div className="ko-totals inv-gap">
        {settled > 0 && <><div><span>Leistungen</span><span className="num">{euro(row.total)}</span></div>{advances.map(advance => <div key={advance.number}><span className="ko-muted">Anzahlung {advance.number}</span><span className="num">− {euro(advance.total)}</span></div>)}</>}
        <div className="grand"><span>{settled > 0 ? 'Restbetrag' : 'Gesamt'}</span><span className="num">{euro(row.total - settled)}</span></div>
      </div>
      <p className="ko-subtle">Ohne Umsatzsteuer nach § 19 UStG.</p>
    </Card>
  );
}

function Documents({ item, document }: { item: Item; document: string }) {
  const { row, data } = item, allowed = can(item), base = '/api/local/invoices/' + encodeURIComponent(row.id) + '/', path = 'local/invoices/' + encodeURIComponent(row.id) + '/pdf-display';
  const display = useApi<{ corrected: boolean; repairAvailable: boolean }>(path, { enabled: item.issued }), repair = useAction(() => api(path, { body: {} }), { success: 'PDF-Darstellung korrigiert. Das Original bleibt erhalten.' });
  return (
    <Card title="Dokumente">
      <div className="inv-docs">
        <DocLink href={document}>{item.issued ? data.historical ? 'Rekonstruktion als PDF' : 'Rechnung als PDF' : 'Vorschau ansehen'}</DocLink>
        {allowed.send && <DocLink href={base + 'e-invoice'}>E-Rechnung (ZUGFeRD)</DocLink>}
        {allowed.statement && <DocLink href={base + 'payment-statement'}>Restbetrag als PDF</DocLink>}
        {allowed.confirmation && <DocLink href={base + 'payment-confirmation'}>Zahlungsbestätigung</DocLink>}
      </div>
      {allowed.send && <p className="ko-subtle inv-gap">Die E-Rechnung ist dieselbe PDF mit eingebetteten Rechnungsdaten für die Buchhaltung deines Kunden.</p>}
      {display.data?.repairAvailable && <div className="inv-gap"><Callout><p>Das Logo fehlt in dieser PDF oder ist falsch dargestellt. Inhalt und Nummer ändern sich nicht, das Original bleibt erhalten.</p><Button small busy={repair.busy} onClick={() => void repair.run()}>{repair.busy ? 'PDF wird erstellt …' : 'PDF-Darstellung mit Logo korrigieren'}</Button></Callout></div>}
    </Card>
  );
}

function Facts({ item, items }: { item: Item; items: Item[] }) {
  const { row, data } = item, link = (other: Row) => <Link to={'invoices/' + encodeURIComponent(other.id)}>{other.number ?? 'Entwurf'}</Link>, find = (id: string | null | undefined) => id ? items.find(entry => entry.row.id === id)?.row : undefined;
  const parent = find(row.parent_id), children = items.filter(entry => entry.row.parent_id === row.id && !entry.data.draftDeletedAt).map(entry => entry.row);
  const facts: [string, ReactNode][] = [
    ['Rechnungsdatum', date(data.date)], ['Leistungsdatum', date(data.serviceDate)], ['Fällig am', row.kind !== 'cancellation' && !data.historical && date(data.dueDate)],
    ['Anschrift', data.customerAddress], ['E-Mail', data.customerEmail && <a href={'mailto:' + data.customerEmail}>{data.customerEmail}</a>], ['Marke', data.brandSnapshot?.name],
    ['Vertrag', data.sourceContractId && <Link to={'crm/contracts?id=' + encodeURIComponent(data.sourceContractId)}>{data.sourceContractNumber || 'Ansehen'}</Link>],
    ['Schlussrechnung', item.final && link(item.final)],
    ...(data.advances ?? []).map(advance => { const other = find(advance.id); return ['Verrechnete Anzahlung', other ? link(other) : advance.number] as [string, ReactNode]; }),
    [row.kind === 'cancellation' ? 'Storniert' : 'Ersetzt', parent && link(parent)],
    ...children.map(other => [other.kind === 'cancellation' ? 'Stornorechnung' : 'Ersatzrechnung', link(other)] as [string, ReactNode]),
    ['Grund', data.correctionReason], ['Verwendungszweck', data.historical?.reference], ['Zahlungsnachweis', data.historical?.evidence], ['Einleitung', data.intro], ['Notiz', data.note]
  ];
  return <Card title="Angaben"><dl className="inv-facts">{facts.filter(([, value]) => value).map(([name, value], index) => <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></Card>;
}
