import { Empty } from '../../../ui';

/** Neue Rechnung (id null) oder Entwurf bearbeiten. query: customer (Kunden-Id aus dem CRM), kind, copy (Rechnungs-Id). */
export default function Editor(_: { id: string | null; query: URLSearchParams }) {
  return <Empty title="Dieser Bereich wird gerade umgezogen." />;
}
