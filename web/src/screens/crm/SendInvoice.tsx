import { lazy, Suspense } from 'react';
import { useRead } from '../../api/client';
import { Dialog, Empty, Loaded } from '../../ui';
import type { DocumentKind } from '../invoices/send/mail';

const SendDialog = lazy(() => import('../invoices/send/SendDialog').then(file => ({ default: file.SendDialog })));

/** Öffnet den Versand-Dialog der Rechnungen aus dem CRM heraus. */
export function SendInvoice({ id, document, onClose }: { id: string; document: DocumentKind; onClose: () => void }) {
  const invoices = useRead('invoices'), invoice = invoices.data?.find(item => item.id === id);
  const waiting = <Dialog title="Rechnung senden" onClose={onClose}><Loaded query={invoices}>{() => invoice ? <p role="status">Wird geöffnet …</p> : <Empty title="Diese Rechnung gibt es nicht mehr." />}</Loaded></Dialog>;
  return invoice ? <Suspense fallback={waiting}><SendDialog invoice={invoice} document={document} onClose={onClose} /></Suspense> : waiting;
}
