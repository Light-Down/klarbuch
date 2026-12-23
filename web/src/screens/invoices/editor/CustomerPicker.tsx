import { useMemo, useState } from 'react';
import { useApi } from '../../../api/client';
import { Button, Row, SearchField } from '../../../ui';

/** Vorgang im CRM. Mehrere Vorgänge desselben Kunden erscheinen in der Suche nur einmal. */
export interface CrmProject { id: string; name: string; email?: string; address?: string; date?: string; updatedAt?: string }
export const useCrm = (enabled = true) => useApi<{ projects: CrmProject[] }>('local/crm', { enabled });

function customersOf(projects: readonly CrmProject[]) {
  const seen = new Map<string, CrmProject>();
  for (const project of projects) {
    if (!project.name) continue;
    const key = (project.email || project.name).toLowerCase(), before = seen.get(key);
    if (!before || (project.updatedAt ?? '') > (before.updatedAt ?? '')) seen.set(key, { ...project, email: project.email || before?.email || '', address: project.address || before?.address || '' });
    else if (!before.address && project.address) seen.set(key, { ...before, address: project.address });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export function CustomerPicker({ onPick }: { onPick: (customer: CrmProject) => void }) {
  const crm = useCrm(), [text, setText] = useState('');
  const customers = useMemo(() => customersOf(crm.data?.projects ?? []), [crm.data]);
  const wanted = text.trim().toLowerCase();
  const hits = wanted ? customers.filter(customer => customer.name.toLowerCase().includes(wanted) || (customer.email ?? '').toLowerCase().includes(wanted)).slice(0, 6) : [];
  const pick = (customer: CrmProject) => { onPick(customer); setText(''); };
  return (
    <div className="customer-picker" onKeyDown={event => { if (event.key === 'Enter' && hits[0] && event.target instanceof HTMLInputElement) { event.preventDefault(); pick(hits[0]); } }}>
      <SearchField label="Aus der Kundenakte übernehmen" placeholder="Kunde suchen: Name oder E-Mail" value={text} onValue={setText} />
      {wanted && <div className="customer-hits" aria-live="polite">
        {hits.map(customer => <Row key={customer.id} title={customer.name} meta={[customer.email, customer.address?.split('\n')[0]].filter(Boolean).join(' · ') || 'Keine weiteren Angaben'} onClick={() => pick(customer)} />)}
        {!hits.length && (crm.error && !crm.data
          ? <div className="picker-note"><p>Die Kundenakte lädt gerade nicht. Trage die Angaben einfach unten ein.</p><Button small busy={crm.isFetching} onClick={() => void crm.refetch()}>Erneut versuchen</Button></div>
          : <p className="picker-note">{crm.data ? 'Kein Kunde gefunden. Trage die Angaben einfach unten ein.' : 'Kunden werden geladen …'}</p>)}
      </div>}
    </div>
  );
}
