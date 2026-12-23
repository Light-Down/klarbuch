import { useQueryClient } from '@tanstack/react-query';
import { api, useAction, useApi } from '../../api/client';
import { dateTime } from '../../lib/format';
import { Button, Callout, Card, confirm, Loaded } from '../../ui';
import type { LiveCopyStatus } from './types';

export default function LiveCopy() {
  const query = useApi<LiveCopyStatus>('local/live-copy'), client = useQueryClient();
  const copy = useAction(() => api<{ warning?: string | null; secretError?: string }>('local/live-copy', { body: {} }), {
    success: result => result.warning || result.secretError ? 'Daten übernommen. Nicht alles hat geklappt: ' + [result.warning, result.secretError].filter(Boolean).join(' ') : 'Echte Daten übernommen.',
    // Danach gilt ein ganz anderer Datenstand: nichts Altes mehr zeigen.
    onDone: () => void client.resetQueries()
  });
  const start = async () => { if (await confirm({ title: 'Testdaten ersetzen?', text: 'Die bisherigen Daten dieser Testumgebung werden gesichert und dann durch den Stand deiner Buchhaltung ersetzt.', action: 'Daten übernehmen' })) void copy.run(); };
  return (
    <Loaded query={query}>{status => (
      <Card>
        <div className="stack">
          {status.info
            ? <p>Hier liegt der Stand der Buchhaltung vom {dateTime(status.info.sourceAt)}: {status.info.invoices} Rechnungen, {status.info.entries} Buchungen und {status.info.bank} Bankumsätze.</p>
            : <p>Übernimmt Rechnungen, Buchungen, Belege, Kunden und Bankumsätze aus deiner Buchhaltung.</p>}
          <p className="ko-muted">Deine Buchhaltung bleibt unverändert. Die Testdaten werden vorher gesichert und dann ersetzt. Mit echten Daten verschickt die Testumgebung keine E-Mails und fragt die Bank nicht ab.</p>
          {status.available
            ? <><p>Stand der Buchhaltung jetzt: {dateTime(status.sourceAt!)}</p><div className="actions"><Button kind="primary" busy={copy.busy || status.running} onClick={() => void start()}>{copy.busy ? 'Wird übernommen …' : status.info ? 'Auf aktuellen Stand bringen' : 'Echte Daten übernehmen'}</Button></div></>
            : <Callout tone="warn"><p>{status.reason ?? 'Hier lassen sich keine echten Daten übernehmen. Das geht nur in der festen Testumgebung auf dem Rechner, auf dem auch deine Buchhaltung liegt.'}</p></Callout>}
        </div>
      </Card>
    )}</Loaded>
  );
}
