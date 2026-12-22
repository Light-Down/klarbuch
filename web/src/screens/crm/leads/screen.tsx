// Leads: Anfragen mit Status und Wiedervorlage. crm/leads?id=<vorgang> öffnet die Akte dazu.
import { useState } from 'react';
import type { ScreenProps } from '../..';
import { api, useAction } from '../../../api/client';
import { date, today } from '../../../lib/format';
import { setQuery } from '../../../lib/router';
import { Button, Card, Dialog, Empty, Link, Loaded, PageHead, SearchField, Segment, Select, Status, TextArea, TextField } from '../../../ui';
import { inFilter, isDue, isLead, lastActivity, leadGroups, matches, sourceNames, stageNames, stages, type Crm, type LeadFilter, type Project } from '../crm';
import { CustomerFile } from '../CustomerFile';
import { useCrm } from '../data';
import { ago, Avatar, CrmIcon, CrmTabs, followUpText, Pieces, ReplyLinks, SourceTag, StageStatus, SyncState } from '../parts';

const emptyLead = { name: '', email: '', phone: '', package: '', source: 'manual', message: '' };
function NewLead({ onClose }: { onClose: () => void }) {
  const [lead, setLead] = useState(emptyLead), set = (key: keyof typeof emptyLead) => (value: string) => setLead(old => ({ ...old, [key]: value }));
  const save = useAction(() => api('local/crm/leads', { body: lead }), { success: 'Lead gespeichert.', onDone: () => { setQuery({ q: null, status: null }); onClose(); } });
  return (
    <Dialog title="Neuer Lead" onClose={onClose} busy={save.busy} dirty={JSON.stringify(lead) !== JSON.stringify(emptyLead)} onSubmit={() => void save.run()}
      footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={save.busy}>Lead speichern</Button></>}>
      <div className="form-grid">
        <TextField label="Name" fieldClass="full" value={lead.name} onValue={set('name')} required maxLength={120} autoComplete="off" autoFocus />
        <TextField label="E-Mail" type="email" value={lead.email} onValue={set('email')} maxLength={254} autoComplete="off" />
        <TextField label="Telefon" type="tel" value={lead.phone} onValue={set('phone')} maxLength={80} autoComplete="off" />
        <TextField label="Wunschpaket" value={lead.package} onValue={set('package')} maxLength={120} />
        <Select label="Quelle" value={lead.source} onValue={set('source')} options={(['manual', 'whatsapp', 'phone', 'email'] as const).map(source => [source, sourceNames[source]] as const)} />
        <TextArea label="Anfrage" fieldClass="full" value={lead.message} onValue={set('message')} maxLength={3000} rows={4} />
      </div>
      {save.error && <p className="ko-field__error" role="alert">{save.error.message}</p>}
    </Dialog>
  );
}

function LeadRow({ lead, last, back }: { lead: Project; last: string; back: string }) {
  const due = isDue(lead, today());
  return (
    <li className="crm-item">
      <Link className="row" to={'crm/leads?' + (back ? back + '&' : '') + 'id=' + encodeURIComponent(lead.id)}>
        <Avatar name={lead.name} />
        <span className="row-main">
          <span className="row-title crm-title">{lead.name} {due ? <Status tone="warn">{followUpText(lead)}</Status> : <StageStatus stage={lead.stage} />}</span>
          <span className="row-meta crm-facts"><SourceTag source={lead.source} />{(lead.package || lead.date) && <span>{[lead.package, date(lead.date)].filter(Boolean).join(' ')}</span>}<span>{ago(last)}</span></span>
          {lead.nextStep ? <span className="row-meta">Nächster Schritt: {lead.nextStep}</span> : lead.stage === 'new' && lead.message && <span className="row-meta crm-clip">{lead.message}</span>}
          {!due && lead.nextDate && <span className="row-meta">{followUpText(lead)}</span>}
        </span>
      </Link>
      {lead.stage === 'new' && <ReplyLinks compact person={lead} project={lead} />}
    </li>
  );
}

function LeadList({ crm, query }: { crm: Crm; query: URLSearchParams }) {
  const search = query.get('q') ?? '', status = query.get('status') ?? '', filter: LeadFilter = status === 'all' || (stages as string[]).includes(status) ? status as LeadFilter : 'open';
  const leads = crm.projects.filter(isLead), last = lastActivity(crm), back = new URLSearchParams([...query].filter(([key]) => key !== 'id')).toString();
  const count = (value: LeadFilter) => leads.filter(lead => inFilter(lead, value)).length;
  const filters: LeadFilter[] = ['open', ...stages.filter(stage => stage === filter || count(stage)), 'all'];
  const visible = leads.filter(lead => inFilter(lead, filter) && matches(search, lead.name, lead.email, lead.phone, lead.package, lead.message, lead.nextStep)).sort((a, b) => last.get(b.id)!.localeCompare(last.get(a.id)!));
  return (
    <>
      <div className="crm-tools">
        <SearchField label="Leads suchen" placeholder="Name, E-Mail, Paket …" value={search} onValue={q => setQuery({ q })} />
        <Segment label="Status" value={filter} onValue={value => setQuery({ status: value === 'open' ? null : value })} options={filters.map(value => [value, <>{value === 'open' ? 'Offen' : value === 'all' ? 'Alle' : stageNames[value]} <span className="crm-count">{count(value)}</span></>] as const)} />
      </div>
      <SyncState sync={crm.sync} off="Anfragen von der Website kommen in dieser Umgebung nicht automatisch an. Neue Leads legst du hier von Hand an." />
      {!visible.length && <Empty title={leads.length ? 'Keine Leads für diesen Filter.' : 'Noch keine Anfragen.'}>{leads.length ? <Button onClick={() => setQuery({ q: null, status: 'all' })}>Alle Leads zeigen</Button> : <p>Neue Anfragen erscheinen hier, sobald sie eingehen oder du sie anlegst.</p>}</Empty>}
      {leadGroups(visible, today()).map(group => (
        <Card key={group.title} flush title={<>{group.title} <span className="crm-count">{group.leads.length}</span></>}>
          <Pieces items={group.leads}>{shown => <ul className="crm-list">{shown.map(lead => <LeadRow key={lead.id} lead={lead} last={last.get(lead.id)!} back={back} />)}</ul>}</Pieces>
        </Card>
      ))}
    </>
  );
}

export default function Leads({ query }: ScreenProps) {
  const crm = useCrm(), [creating, setCreating] = useState(false), id = query.get('id');
  if (id) return <CustomerFile crm={crm} id={id} back={{ screen: 'crm/leads', name: 'Alle Leads', query }} />;
  return (
    <div className="stack crm">
      <PageHead title="Leads"><Button kind="primary" onClick={() => setCreating(true)}><CrmIcon name="plus" />Neuer Lead</Button></PageHead>
      <CrmTabs current="leads" />
      <Loaded query={crm} lines={8}>{data => <LeadList crm={data} query={query} />}</Loaded>
      {creating && <NewLead onClose={() => setCreating(false)} />}
    </div>
  );
}
