// Kunden: alle Kontakte mit Umsatz und offenen Beträgen. crm/customers?id=<kunde oder vorgang> öffnet die Akte.
import type { ScreenProps } from '../..';
import { today } from '../../../lib/format';
import { setQuery } from '../../../lib/router';
import { Button, Card, Empty, Link, Loaded, Money, PageHead, SearchField, Segment, Status } from '../../../ui';
import { customers, matches, type Crm, type Customer } from '../crm';
import { CustomerFile } from '../CustomerFile';
import { useCrm } from '../data';
import { ago, Avatar, CrmTabs, Pieces, StageStatus } from '../parts';

const filters = { all: ['Alle', () => true], open: ['Mit offenem Betrag', (customer: Customer) => customer.open > 0], late: ['Überfällig', (customer: Customer) => customer.late] } as const;
type Filter = keyof typeof filters;

const CustomerRow = ({ customer, back }: { customer: Customer; back: string }) => (
  <li>
    <Link className="row crm-customer" to={'crm/customers?' + (back ? back + '&' : '') + 'id=' + encodeURIComponent(customer.id)}>
      <Avatar name={customer.name} late={customer.late} />
      <span className="row-main"><span className="row-title">{customer.name}</span><span className="row-meta">{customer.email || 'Keine E-Mail'}</span></span>
      <span className="crm-cell-status"><StageStatus stage={customer.stage} /></span>
      <span className="crm-wide">{customer.projects.length}</span>
      <span className="crm-wide crm-num"><Money cent={customer.billed} /></span>
      <span className="crm-cell-open crm-num">{customer.open > 0 ? <span className={customer.late ? 'crm-late' : 'crm-open'}><Money cent={customer.open} /> <span className="crm-narrow">offen</span></span> : <span className="crm-wide"><Money cent={0} /></span>}{customer.late && <Status tone="bad">Überfällig</Status>}</span>
      <span className="crm-wide ko-muted">{ago(customer.last)}</span>
    </Link>
  </li>
);

function CustomerList({ crm, query }: { crm: Crm; query: URLSearchParams }) {
  const all = customers(crm, today()), search = query.get('q') ?? '', wanted = query.get('filter') ?? '', filter: Filter = wanted in filters ? wanted as Filter : 'all';
  const back = new URLSearchParams([...query].filter(([key]) => key !== 'id')).toString(), visible = all.filter(filters[filter][1]).filter(customer => customer.projects.some(project => matches(search, project.name, project.email, project.phone, project.package)));
  return (
    <>
      <div className="filter-bar">
        <Segment label="Kunden filtern" value={filter} onValue={value => setQuery({ filter: value === 'all' ? null : value })} options={(Object.keys(filters) as Filter[]).map(value => [value, <>{filters[value][0]} <span className="ko-count">{all.filter(filters[value][1]).length}</span></>] as const)} />
        <SearchField label="Kunden suchen" placeholder="Name, E-Mail, Paket …" value={search} onValue={q => setQuery({ q })} />
      </div>
      {visible.length
        ? <Card flush className="crm-customers">
          <div className="crm-customer crm-customer-head" aria-hidden="true"><span /><span>Kunde</span><span>Status</span><span>Vorgänge</span><span className="crm-num">Berechnet</span><span className="crm-num">Offen</span><span>Letzter Kontakt</span></div>
          <Pieces items={visible}>{shown => <ul className="crm-list">{shown.map(customer => <CustomerRow key={customer.id} customer={customer} back={back} />)}</ul>}</Pieces>
        </Card>
        : <Empty title={all.length ? 'Keine Kunden gefunden.' : 'Noch keine Kunden.'}>{all.length ? <Button onClick={() => setQuery({ q: null, filter: null })}>Alle Kunden zeigen</Button> : <p>Kunden entstehen aus Anfragen, Verträgen und Rechnungen.</p>}</Empty>}
    </>
  );
}

export default function Customers({ query }: ScreenProps) {
  const crm = useCrm(), id = query.get('id');
  if (id) return <CustomerFile crm={crm} id={id} back={{ screen: 'crm/customers', name: 'Alle Kunden', query }} />;
  return (
    <div className="stack crm">
      <PageHead title="Kunden" />
      <CrmTabs current="customers" />
      <Loaded query={crm} lines={8}>{data => <CustomerList crm={data} query={query} />}</Loaded>
    </div>
  );
}
