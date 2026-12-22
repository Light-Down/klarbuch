import { api, useAction, useApi } from '../../api/client';
import { dateTime, plural } from '../../lib/format';
import { Button, Callout, Card, Empty, Link, Loaded } from '../../ui';
import type { ContractStatus } from './types';

export default function Contracts() {
  // Der Abgleich läuft im Hintergrund, deshalb regelmäßig nachsehen, solange die Seite offen ist.
  const query = useApi<ContractStatus>('local/contracts/status', { refetchInterval: 15_000 });
  const sync = useAction(() => api('local/contracts/sync', { body: {} }), { success: 'Verträge abgeglichen.' });
  return (
    <Loaded query={query}>{status => !status.enabled ? <Empty title="Noch nicht verbunden"><p>Für diese Buchhaltung ist keine Website eingerichtet.</p></Empty> : (
      <Card title="Abgleich mit der Website" action={<Button kind="primary" small busy={sync.busy || status.running} onClick={() => void sync.run()}>Jetzt abgleichen</Button>}>
        <div className="stack">
          {status.error && <Callout tone="warn"><p>Der letzte Abgleich hat nicht geklappt: {status.error}</p></Callout>}
          <p>{status.lastSync ? plural(status.lastSync.total, 'Vertrag', 'Verträge') + ' übernommen, zuletzt ' + dateTime(status.lastSync.at) + '.' : 'Der erste Abgleich läuft.'}</p>
          <p className="ko-muted">Prüf vor dem Ausstellen der Rechnung den tatsächlichen Shooting-Tag.</p>
          <div className="actions"><Link to="crm/contracts" kind="secondary">Verträge ansehen</Link><Link to="invoices" kind="secondary">Zu den Rechnungen</Link></div>
        </div>
      </Card>
    )}</Loaded>
  );
}
