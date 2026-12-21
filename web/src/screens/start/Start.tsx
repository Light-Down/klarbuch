import { invoiceData, useRead } from '../../api/client';
import './start.css';

/** Platzhalter, bis die Übersicht umgezogen ist. Zeigt, dass Rahmen und Datenanbindung funktionieren. */
export default function Start() {
  const entries = useRead('entries'), invoices = useRead('invoices'), error = entries.error ?? invoices.error;
  const retry = () => { void entries.refetch(); void invoices.refetch(); };
  return (
    <>
      <h1>Neue Ansicht</h1>
      <p className="start-lead">Hier entsteht die neue Oberfläche von Klarbuch. Bereiche, die noch nicht umgezogen sind, öffnen sich in der alten Ansicht. Beide arbeiten mit denselben Daten.</p>
      <section className="card" aria-labelledby="start-data">
        <h2 id="start-data">Deine Daten</h2>
        {error
          ? <div role="alert"><p>{error.message}</p><button type="button" className="button" onClick={retry}>Erneut versuchen</button></div>
          : <dl className="start-counts"><div><dt>Buchungen</dt><dd>{entries.data?.length ?? '…'}</dd></div><div><dt>Rechnungen</dt><dd>{invoices.data?.filter(invoice => !invoiceData(invoice).draftDeletedAt).length ?? '…'}</dd></div></dl>}
      </section>
    </>
  );
}
