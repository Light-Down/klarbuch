// Ein Vorgang in der Kundenakte.
import { useEffect, useState } from 'react';
import { api, useAction } from '../../api/client';
import { addDays, date, dateShort, dateTime, euro, today } from '../../lib/format';
import { plannedDay } from '../../lib/planned';
import { navigate } from '../../lib/router';
import { Button, Card, DateField, FormDialog, Link, Menu, Select, TextArea, TextField, toast } from '../../ui';
import { kindNames, sourceNames, stageNames, stages, type Crm, type CrmInvoice, type CrmEvent, type Project, type Stage } from './crm';
import { ContractDialog } from './ContractDialog';
import { ContractRow } from './ContractRow';
import { useSaveProject } from './data';
import { dayOf, InvoiceStatus } from './parts';
import type { DocumentKind } from '../invoices/send/mail';

export type OnSend = (invoice: string, document: DocumentKind) => void;
type OnDirty = (key: string, dirty: boolean) => void;
const deviceNames = { pc: 'am Rechner', phone: 'am Handy' }, placeNames = { home: 'zu Hause', away: 'unterwegs' };
const mailStates: Record<NonNullable<CrmEvent['state']>, string> = { sent: 'Verschickt', failed: 'Fehlgeschlagen', unknown: 'Unklar, bitte im Postfach prüfen' };

function useReportDirty(key: string, dirty: boolean, onDirty: OnDirty) {
  useEffect(() => { onDirty(key, dirty); }, [key, dirty, onDirty]);
  useEffect(() => () => onDirty(key, false), [key, onDirty]);
}

function State({ project, onDirty }: { project: Project; onDirty: OnDirty }) {
  // Nur geänderte Felder merken: Kommt nebenbei ein neuer Stand vom Server, bleibt die Eingabe stehen.
  const [draft, setDraft] = useState<Partial<Pick<Project, 'stage' | 'nextDate' | 'nextStep'>>>({}), save = useSaveProject('Vorgang gespeichert.');
  const now = { stage: project.stage, nextDate: project.nextDate ?? '', nextStep: project.nextStep ?? '' }, shown = { ...now, ...draft };
  const changed: typeof draft = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== now[key as keyof typeof now]));
  const dirty = Object.keys(changed).length > 0, set = (changes: typeof draft) => setDraft(old => ({ ...old, ...changes }));
  useReportDirty(project.id + '/state', dirty, onDirty);
  return (
    <Card title="Status und Wiedervorlage">
      <form className="stack" onSubmit={async event => { event.preventDefault(); if (await save.run(project, changed)) setDraft({}); }}>
        <div className="form-grid">
          <Select label="Status" value={shown.stage} onValue={stage => set({ stage: stage as Stage })} options={stages.map(stage => [stage, stageNames[stage]] as const)} />
          <DateField label="Wiedervorlage" value={shown.nextDate} onValue={nextDate => set({ nextDate })} />
          <div className="full actions" role="group" aria-label="Wiedervorlage schnell setzen">{([['Morgen', 1], ['In 3 Tagen', 3], ['In 1 Woche', 7]] as const).map(([name, days]) => <Button key={days} small onClick={() => set({ nextDate: addDays(today(), days) })}>{name}</Button>)}{shown.nextDate && <Button small kind="ghost" onClick={() => set({ nextDate: '' })}>Datum entfernen</Button>}</div>
          <TextField label="Nächster Schritt" fieldClass="full" maxLength={250} placeholder="z. B. Vorgespräch vereinbaren" value={shown.nextStep} onValue={nextStep => set({ nextStep })} />
        </div>
        <div className="actions"><Button type="submit" kind={dirty ? 'primary' : 'secondary'} disabled={!dirty} busy={save.busy}>Speichern</Button>{dirty && !save.busy && <Button kind="ghost" onClick={() => setDraft({})}>Verwerfen</Button>}</div>
      </form>
    </Card>
  );
}

function AssignInvoice({ crm, project, candidates, onClose }: { crm: Crm; project: Project; candidates: CrmInvoice[]; onClose: () => void }) {
  const [id, setId] = useState(''), names = new Map(crm.projects.map(item => [item.id, item.name]));
  const assign = useAction(() => api('local/crm/assign-invoice', { body: { id, projectId: project.id } }), { success: 'Rechnung zugeordnet.', onDone: onClose });
  return (
    <FormDialog title="Bestehende Rechnung zuordnen" onClose={onClose} busy={assign.busy} onSubmit={() => void assign.run()} action="Zuordnen" valid={!!id}>
      <p>Die Rechnung erscheint danach in diesem Vorgang von {project.name}. An der Rechnung selbst ändert sich nichts.</p>
      <Select label="Rechnung" required value={id} onValue={setId} options={[['', 'Bitte auswählen'], ...candidates.map(invoice => [invoice.id, [invoice.number ?? 'Entwurf', names.get(invoice.projectId), euro(invoice.amount)].filter(Boolean).join(' · ')] as const)]} />
    </FormDialog>
  );
}

function Invoices({ crm, project, onSend }: { crm: Crm; project: Project; onSend: OnSend }) {
  const [assigning, setAssigning] = useState(false), invoices = crm.invoices.filter(invoice => invoice.projectId === project.id), sources = new Map(crm.projects.map(item => [item.id, item.source]));
  const candidates = crm.invoices.filter(invoice => invoice.projectId !== project.id && sources.get(invoice.projectId) === 'accounting'), here = 'invoices/new?customer=' + encodeURIComponent(project.id) + '&kind=';
  const final = useAction((id: string) => api<{ draft: { id: string; number: string | null } | null }>('local/invoices/' + encodeURIComponent(id) + '/final-draft', { body: {} }), {
    onDone: ({ draft }) => {
      if (draft) void navigate('invoices/' + encodeURIComponent(draft.id) + (draft.number ? '' : '/edit'));
      else { toast('Zur Anzahlung fehlen die vollständigen Leistungen. Bitte hier ergänzen und die Anzahlung verrechnen.'); void navigate(here + 'final'); }
    }
  });
  const valid = invoices.filter(invoice => invoice.number && invoice.status !== 'cancelled'), advances = valid.filter(invoice => invoice.kind === 'advance'), hasFinal = invoices.some(invoice => invoice.kind === 'final' && invoice.status !== 'cancelled');
  const settled = advances.find(invoice => invoice.directPaid === invoice.amount);
  const planned = settled && plannedDay(settled, settled, today());
  return (
    <Card flush title="Rechnungen" action={<Menu label="Rechnung anlegen" items={[
      { name: 'Rechnung', onSelect: () => void navigate(here + 'standard') }, { name: 'Anzahlung', onSelect: () => void navigate(here + 'advance') },
      candidates.length > 0 && { name: 'Bestehende zuordnen', onSelect: () => setAssigning(true) }
    ]}>Anlegen</Menu>}>
      {!invoices.length && <p className="crm-none ko-muted">Noch keine Rechnung.</p>}
      <ul className="crm-list">{invoices.map(invoice => {
        const sendable = Boolean(invoice.number) && !invoice.historical && invoice.status !== 'cancelled';
        // Ist die Schlussrechnung bezahlt, geht als Nächstes die Bestätigung raus. Alles andere wählt man im Versand-Dialog.
        const confirmable = sendable && invoice.kind === 'final' && invoice.remaining === 0 && invoice.paidAmount > 0;
        const due = invoice.number && invoice.remaining > 0 && invoice.dueDate && invoice.status !== 'cancelled';
        return (
          <li key={invoice.id} className="crm-item">
            <Link className="row" to={'invoices/' + encodeURIComponent(invoice.id)}>
              <span className="row-main"><span className="row-title">{invoice.number ?? kindNames[invoice.kind]}</span><span className="row-meta">{[invoice.number && kindNames[invoice.kind], due && 'fällig ' + dateShort(invoice.dueDate!)].filter(Boolean).join(' · ')}</span></span>
              <span className="row-right"><span className="num crm-amount">{euro(invoice.amount)}</span><InvoiceStatus invoice={invoice} /></span>
            </Link>
            {!invoice.number ? <Link kind="secondary" to={'invoices/' + encodeURIComponent(invoice.id) + '/edit'} aria-label={'Entwurf ' + kindNames[invoice.kind] + ' bearbeiten'}>Bearbeiten</Link>
              : sendable && (confirmable
                ? <Button aria-label={'Zahlungsbestätigung zu ' + invoice.number + ' senden'} onClick={() => onSend(invoice.id, 'receipt')}>Zahlungsbestätigung</Button>
                : <Button aria-label={invoice.number + ' senden'} onClick={() => onSend(invoice.id, 'invoice')}>Senden</Button>)}
          </li>
        );
      })}</ul>
      {advances.length > 0 && !hasFinal && <div className="crm-final"><span>{planned ? 'Die Schlussrechnung ist für den ' + date(planned) + ' geplant.' : settled ? 'Die Schlussrechnung fehlt noch.' : 'Die Schlussrechnung folgt, sobald die Anzahlung bezahlt ist.'}</span>{settled && <Button kind={planned ? 'secondary' : 'primary'} busy={final.busy} onClick={() => void final.run(settled.id)}>Schlussrechnung anlegen</Button>}</div>}
      {assigning && <AssignInvoice crm={crm} project={project} candidates={candidates} onClose={() => setAssigning(false)} />}
    </Card>
  );
}

function History({ crm, project, onDirty }: { crm: Crm; project: Project; onDirty: OnDirty }) {
  const [text, setText] = useState(''), [all, setAll] = useState(false);
  const save = useAction(() => api('local/crm/notes', { body: { projectId: project.id, text } }), { success: 'Notiz gespeichert.', onDone: () => setText('') });
  useReportDirty(project.id + '/note', text.trim() !== '', onDirty);
  // Ohne Buchung zeigt der Verlauf den Wunschtermin aus dem Angebot, solange er noch kommt.
  const shootings = crm.shootings.filter(item => item.projectId === project.id), booked = shootings.map(item => item.day), signed = shootings.some(item => item.contract), days = booked.length ? booked : project.source === 'offer' && project.date && project.date > today() ? [project.date] : [];
  const events: { key: string; date: string; text: string; note?: boolean; state?: CrmEvent['state']; by?: string }[] = [
    // Beim Angebot von der Website steht der Anfang schon in den Schritten.
    ...project.source === 'offer' ? [] : [{ key: 'start', date: project.createdAt, text: project.source === 'contract' ? 'Vertrag über die Website' : project.source === 'accounting' ? 'Aus der Buchhaltung übernommen' : 'Anfrage über ' + sourceNames[project.source] }],
    ...crm.notes.filter(note => note.projectId === project.id).map(note => ({ key: note.id, date: note.date, text: note.text, note: true })),
    ...crm.events.filter(event => event.projectId === project.id).map((event, index) => ({ key: 'event-' + index, date: event.date, text: event.text, state: event.state, by: event.auto ? 'automatisch' : [event.device && deviceNames[event.device], event.place && placeNames[event.place]].filter(Boolean).join(', ') })),
    ...days.map(day => ({ key: 'shooting-' + day, date: day, text: booked.length && !signed ? 'Leistungstag laut Rechnung' : day > today() ? 'Shooting geplant' : 'Shooting-Tag' }))
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const shown = all ? events : events.slice(0, 10);
  return (
    <Card title="Verlauf">
      <div className="stack">
        <form className="crm-note" onSubmit={event => { event.preventDefault(); if (text.trim()) void save.run(); }}>
          <TextArea label="Neue Notiz" rows={2} maxLength={3000} value={text} onValue={setText} placeholder="Was ist passiert?" />
          <Button type="submit" busy={save.busy} disabled={!text.trim()}>Notiz speichern</Button>
        </form>
        <ul className="ko-feed">{shown.map(event => <li key={event.key}><span className={event.note ? 'is-note crm-lines' : undefined}>{event.text}<small>{event.date.length === 10 ? date(event.date) : dateTime(event.date)}{event.note && ' · Notiz'}{event.by && ' · ' + event.by}{event.state && <> · <span className={event.state === 'sent' ? undefined : 'crm-late'}>{mailStates[event.state]}</span></>}</small></span></li>)}</ul>
        {shown.length < events.length && <Button onClick={() => setAll(true)}>Älteres anzeigen ({events.length - shown.length})</Button>}
      </div>
    </Card>
  );
}

export function ProjectSection({ crm, project, onSend, onDirty }: { crm: Crm; project: Project; onSend: OnSend; onDirty: OnDirty }) {
  const [open, setOpen] = useState<string | null>(null), contracts = crm.contracts.filter(contract => contract.projectId === project.id);
  return (
    <div className="stack">
      {project.message && <Card title="Anfrage"><p className="crm-lines">{project.message}</p><p className="ko-subtle crm-message-foot">{[project.package, dayOf(project.createdAt)].filter(Boolean).join(' · ')}</p></Card>}
      <State project={project} onDirty={onDirty} />
      <Invoices crm={crm} project={project} onSend={onSend} />
      {contracts.length > 0 && <Card flush title="Verträge"><ul className="crm-list">{contracts.map(contract => <li key={contract.id}><ContractRow inFile contract={contract} crm={crm} onOpen={() => setOpen(contract.id)} /></li>)}</ul></Card>}
      <History crm={crm} project={project} onDirty={onDirty} />
      {open && <ContractDialog crm={crm} id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
