// Kundenakte: Kontakt, nächster Schritt, Beträge und je Vorgang Status, Rechnungen, Verträge und Verlauf.
import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { date, daysBetween, euro, today } from '../../lib/format';
import { Button, Card, Empty, Link, Loaded, Meter, Money, useLeaveGuard } from '../../ui';
import { customers, findCustomer, isDue, kindNames, overdueDays, type Crm, type Customer } from './crm';
import { useSaveProject } from './data';
import { Avatar, CrmIcon, dayOf, followUpText, ReplyLinks, SourceTag, StageStatus } from './parts';
import { ProjectSection, type OnSend } from './ProjectSection';
import { SendInvoice } from './SendInvoice';
import type { DocumentKind } from '../invoices/send/mail';

/** Der wichtigste nächste Schritt: erst Geld, dann Wiedervorlage. */
function NextStep({ customer, onSend }: { customer: Customer; onSend: OnSend }) {
  const day = today(), done = useSaveProject('Erledigt. Die Wiedervorlage ist weg.');
  const late = customer.invoices.filter(invoice => overdueDays(invoice, day)).sort((a, b) => overdueDays(b, day) - overdueDays(a, day))[0];
  const planned = customer.projects.filter(project => project.stage !== 'completed' && project.stage !== 'archived' && (project.nextStep || project.nextDate)).sort((a, b) => (a.nextDate || '9').localeCompare(b.nextDate || '9'))[0];
  if (!late && !planned) return null;
  const box = (when: string, strong: boolean, children: ReactNode) => <section className={strong ? 'ko-next' : 'ko-next crm-next-calm'} aria-label="Nächster Schritt"><span className="ko-next__when">{when}</span>{children}</section>;
  return (
    <>
      {late && box(kindNames[late.kind] + ' seit ' + overdueDays(late, day) + (overdueDays(late, day) === 1 ? ' Tag' : ' Tagen') + ' überfällig', true, <>
        <p>{late.number} über {euro(late.remaining)} ist noch offen. Freundlich erinnern.</p>
        <div className="actions">{!late.historical && <Button kind="primary" onClick={() => onSend(late.id, 'invoice')}>Erinnerung senden</Button>}<Link kind="secondary" to={'invoices/' + encodeURIComponent(late.id)}>Rechnung öffnen</Link></div>
      </>)}
      {planned && box(followUpText(planned) || 'Nächster Schritt', isDue(planned, day), <>
        <p>{planned.nextStep || 'Wiedervorlage ohne Notiz. Was ist zu tun?'}</p>
        <div className="actions"><Button kind={isDue(planned, day) && !late ? 'primary' : 'secondary'} busy={done.busy} onClick={() => void done.run(planned, { nextDate: '', nextStep: '' }, planned.nextStep ? 'Erledigt: ' + planned.nextStep : undefined)}>Erledigt</Button></div>
      </>)}
    </>
  );
}

function Appointment({ customer }: { customer: Customer }) {
  const day = today(), dated = customer.projects.filter(project => project.date).sort((a, b) => a.date!.localeCompare(b.date!)), project = dated.find(item => item.date! >= day) ?? dated.at(-1);
  if (!project) return null;
  const at = new Date(project.date! + 'T12:00:00'), ahead = daysBetween(day, project.date!);
  return (
    <Card title={ahead >= 0 ? 'Nächster Termin' : 'Letzter Termin'}>
      <div className="crm-appointment"><span className={ahead >= 0 && ahead < 30 ? 'ko-date ko-date--soon' : 'ko-date'} aria-hidden="true"><b>{at.getDate()}</b><span>{at.toLocaleDateString('de-DE', { month: 'short' }).replace('.', '')}</span></span>
        <div>{project.package || 'Shooting'}<div className="ko-muted">{at.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div></div>
    </Card>
  );
}

function FileContent({ crm, customer, id }: { crm: Crm; customer: Customer; id: string }) {
  const [sending, setSending] = useState<{ id: string; document: DocumentKind } | null>(null), [unsaved, setUnsaved] = useState<string[]>([]), { projects } = customer, send: OnSend = (id, document) => setSending({ id, document });
  // Jeder Vorgang meldet offene Eingaben; vor dem Verlassen wird einmal gefragt.
  const onDirty = useCallback((key: string, dirty: boolean) => setUnsaved(old => old.includes(key) === dirty ? old : dirty ? [...old, key] : old.filter(item => item !== key)), []);
  useLeaveGuard(unsaved.length > 0);
  const chosen = projects.some(project => project.id === id) ? id : projects[0]!.id, fresh = projects.find(project => project.stage === 'new');
  const answering = fresh ?? projects[0]!, hasContact = customer.email || customer.phone, hasAmounts = crm.invoices.some(invoice => projects.some(project => project.id === invoice.projectId));
  return (
    <>
      <header className="crm-head">
        <Avatar name={customer.name} late={customer.late} />
        <div className="crm-head-name"><h1>{customer.name}</h1><StageStatus stage={customer.stage} /></div>
        {hasContact && <div className="crm-contact-actions"><ReplyLinks person={{ name: customer.name, email: customer.email, phone: customer.phone, package: answering.package ?? '', source: answering.source }} project={fresh} /></div>}
      </header>
      <div className="crm-file">
        <div className="crm-file-next"><NextStep customer={customer} onSend={send} /></div>
        <aside className="crm-file-side">
          {hasAmounts && <Card title="Beträge">
            <dl className="crm-details">
              <div><dt>Offen</dt><dd className={customer.open > 0 ? (customer.late ? 'crm-late crm-big' : 'crm-open crm-big') : 'crm-big'}><Money cent={customer.open} /></dd></div>
              <div><dt>Berechnet gesamt</dt><dd><Money cent={customer.billed} /></dd></div>
              <div><dt>Bezahlt</dt><dd><Money cent={customer.paid} /></dd></div>
            </dl>
            {customer.billed > 0 && <Meter value={customer.paid} max={customer.billed} label="Bezahlter Anteil" />}
          </Card>}
          <Appointment customer={customer} />
          <Card className="crm-file-contact" title="Kontakt">
            <dl className="crm-details">
              {customer.email && <div><dt>E-Mail</dt><dd>{customer.email}</dd></div>}
              {customer.phone && <div><dt>Telefon</dt><dd>{customer.phone}</dd></div>}
              {customer.address && <div><dt>Adresse</dt><dd className="crm-lines">{customer.address}</dd></div>}
              <div><dt>Quelle</dt><dd className="crm-sources">{[...new Set(projects.map(project => project.source))].map(source => <SourceTag key={source} source={source} />)}</dd></div>
              <div><dt>Kunde seit</dt><dd>{dayOf(customer.since)}</dd></div>
            </dl>
          </Card>
        </aside>
        <div className="crm-file-main">
          {projects.length === 1
            ? <ProjectSection crm={crm} project={projects[0]!} onSend={send} onDirty={onDirty} />
            : <>
              <h2>{projects.length} Vorgänge</h2>
              {projects.map(project => (
                <details key={project.id} className="crm-project" open={project.id === chosen || undefined}>
                  <summary><span className="crm-title"><strong>{project.package || 'Shooting'}</strong><StageStatus stage={project.stage} /></span><span className="row-meta">{project.date ? 'Termin ' + date(project.date) : 'Angelegt ' + dayOf(project.createdAt)}</span><CrmIcon name="next" /></summary>
                  <ProjectSection crm={crm} project={project} onSend={send} onDirty={onDirty} />
                </details>
              ))}
            </>}
        </div>
      </div>
      {sending && <SendInvoice {...sending} onClose={() => setSending(null)} />}
    </>
  );
}

export function CustomerFile({ crm, id, back }: { crm: UseQueryResult<Crm, Error>; id: string; back: { screen: string; name: string; query: URLSearchParams } }) {
  const rest = new URLSearchParams([...back.query].filter(([key]) => key !== 'id')).toString();
  useEffect(() => { scrollTo(0, 0); }, [id]);
  return (
    <div className="stack crm">
      <div><Link kind="ghost" className="crm-back" to={back.screen + (rest ? '?' + rest : '')}><CrmIcon name="back" />{back.name}</Link></div>
      <Loaded query={crm} lines={8}>{data => {
        const customer = findCustomer(customers(data, today()), id);
        return customer ? <FileContent key={customer.id} crm={data} customer={customer} id={id} /> : <Empty title="Diese Akte gibt es nicht mehr."><p>Der Vorgang wurde vielleicht einem anderen Kunden zugeordnet.</p></Empty>;
      }}</Loaded>
    </div>
  );
}
