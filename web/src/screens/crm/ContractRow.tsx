import { dateShort, euro } from '../../lib/format';
import { Row, Status } from '../../ui';
import type { Contract, Crm } from './crm';
import { Avatar, InvoiceStatus } from './parts';

/** Vertrag als Zeile, in der Liste und in der Kundenakte (dort ohne Namen). */
export function ContractRow({ contract, crm, inFile, onOpen }: { contract: Contract; crm: Crm; inFile?: boolean; onOpen: () => void }) {
  const project = crm.projects.find(item => item.id === contract.projectId), invoice = crm.invoices.find(item => item.id === contract.invoiceId);
  return (
    <span className="crm-contract">
      {!inFile && <Avatar name={project?.name ?? contract.reference} />}
      <Row onClick={onOpen}
        title={<span className="crm-title">{inFile ? contract.reference : project?.name ?? contract.reference} <Status tone={contract.withdrawn ? 'bad' : 'ok'}>{contract.withdrawn ? 'Widerrufen' : 'Unterschrieben'}</Status>{contract.assignmentOptions.length > 0 && <Status tone="warn">Vorgang zuordnen</Status>}</span>}
        meta={<>{!inFile && <>{[project?.package || 'Vertrag', invoice && euro(invoice.amount)].filter(Boolean).join(' · ')}<br /></>}{dateShort(contract.date)}{!inFile && ' · ' + contract.reference}</>}
        right={invoice && <InvoiceStatus invoice={invoice} prefix={invoice.kind === 'advance' ? 'Anzahlung' : 'Rechnung'} />} />
    </span>
  );
}
