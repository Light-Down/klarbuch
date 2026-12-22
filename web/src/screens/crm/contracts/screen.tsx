// Verträge von der Website. crm/contracts?id=<vertrag> öffnet die Einzelheiten.
import type { ScreenProps } from '../..';
import { setQuery } from '../../../lib/router';
import { Button, Card, Empty, Loaded, PageHead, SearchField, Segment, Status } from '../../../ui';
import { ContractDialog } from '../ContractDialog';
import { contractFilters, matches, type ContractFilter, type Crm } from '../crm';
import { useCrm } from '../data';
import { ContractRow } from '../ContractRow';
import { CrmTabs, Pieces, SyncState } from '../parts';

function ContractList({ crm, query }: { crm: Crm; query: URLSearchParams }) {
  const search = query.get('q') ?? '', wanted = query.get('filter') ?? '', filter: ContractFilter = wanted in contractFilters ? wanted as ContractFilter : 'all';
  const project = new Map(crm.projects.map(item => [item.id, item])), sorted = [...crm.contracts].sort((a, b) => b.date.localeCompare(a.date));
  const count = (value: ContractFilter) => sorted.filter(contractFilters[value].test).length, unassigned = count('assign');
  const visible = sorted.filter(contractFilters[filter].test).filter(contract => { const owner = project.get(contract.projectId); return matches(search, contract.reference, owner?.name, owner?.email, owner?.package); });
  return (
    <>
      <div className="filter-bar">
        <Segment label="Verträge filtern" value={filter} onValue={value => setQuery({ filter: value === 'all' ? null : value })} options={(Object.keys(contractFilters) as ContractFilter[]).filter(value => value === 'all' || value === filter || count(value)).map(value => [value, <>{contractFilters[value].name} <span className="ko-count">{count(value)}</span></>] as const)} />
        <SearchField label="Verträge suchen" placeholder="Name, E-Mail, Vertragsnummer …" value={search} onValue={q => setQuery({ q })} />
      </div>
      <SyncState sync={crm.sync} off="Verträge von der Website kommen in dieser Umgebung nicht automatisch an." />
      {visible.length
        ? <Card flush title="Unterschriebene Verträge" action={unassigned > 0 && filter !== 'assign' && <Status tone="warn">{unassigned} zuzuordnen</Status>}>
          <Pieces items={visible}>{shown => <ul className="crm-list">{shown.map(contract => <li key={contract.id}><ContractRow contract={contract} crm={crm} onOpen={() => setQuery({ id: contract.id })} /></li>)}</ul>}</Pieces>
        </Card>
        : <Empty title={sorted.length ? 'Keine Verträge gefunden.' : 'Noch keine Verträge.'}>{sorted.length ? <Button onClick={() => setQuery({ q: null, filter: null })}>Alle Verträge zeigen</Button> : <p>Auf der Website unterschriebene Verträge erscheinen hier von selbst, zusammen mit dem Entwurf der Anzahlungsrechnung.</p>}</Empty>}
    </>
  );
}

export default function Contracts({ query }: ScreenProps) {
  const crm = useCrm(), id = query.get('id');
  return (
    <div className="stack crm">
      <PageHead title="Verträge" />
      <CrmTabs current="contracts" />
      <Loaded query={crm} lines={8}>{data => <><ContractList crm={data} query={query} />{id && <ContractDialog key={id} crm={data} id={id} onClose={() => setQuery({ id: null })} />}</>}</Loaded>
    </div>
  );
}
