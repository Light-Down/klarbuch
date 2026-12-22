// Einnahmenübersicht für einen Zeitraum: Vorschau und Datei (PDF oder CSV). Rechnung und Dateien macht der Server.
import { useState } from 'react';
import { useApi } from '../../api/client';
import { date, euro, plural } from '../../lib/format';
import { Button, Callout, DateField, Dialog, Empty, Loaded, Money, Segment } from '../../ui';
import { useDownload } from './download';
import './report.css';

interface Income { from: string; to: string; count: number; total: number; rows: { id: string; date: string; customer: string; service: string; serviceDate: string; kind: string; method: string; reference: string; amount: number }[] }

export function IncomeDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const [from, setFrom] = useState(year + '-01-01'), [to, setTo] = useState(year + '-12-31'), [format, setFormat] = useState<'pdf' | 'csv'>('pdf'), [limit, setLimit] = useState(50);
  const valid = !!from && !!to && from <= to, query = 'local/income-overview?' + new URLSearchParams({ from, to });
  const income = useApi<Income>(query, { enabled: valid }), download = useDownload();
  return (
    <Dialog wide title="Einnahmenübersicht" onClose={onClose} footer={
      <Button kind="primary" busy={download.busy} disabled={!valid || !income.data?.count} onClick={() => void download.run(query + '&format=' + format, `Einnahmen_${from}_${to}.${format}`)}>{format.toUpperCase()} herunterladen</Button>
    }>
      <p>Tatsächlich erhaltene betriebliche Zahlungen für deine Steuerberatung. Anzahlungen sind enthalten, Beleganhänge nicht. Einnahmen sind nicht gleich Gewinn.</p>
      <div className="form-grid">
        <DateField label="Von" value={from} onValue={value => { setFrom(value); setLimit(50); }} required />
        <DateField label="Bis" value={to} onValue={value => { setTo(value); setLimit(50); }} required />
      </div>
      <Segment label="Dateiformat" value={format} onValue={setFormat} options={[['pdf', 'PDF zum Lesen'], ['csv', 'CSV für Numbers / Excel']]} />
      {!valid ? <Callout tone="bad"><p role="alert">Bitte einen gültigen Zeitraum eingeben. „Von“ muss vor oder gleich „Bis“ liegen.</p></Callout> :
        <Loaded query={income}>{data => data.count ? <>
          <div className="ko-group-head"><h3>{plural(data.count, 'Zahlung', 'Zahlungen')}</h3><strong className="num">{euro(data.total)}</strong></div>
          <ul className="plain-list">{data.rows.slice(0, limit).map((row, index) => (
            <li key={row.id + index} className="row">
              <span className="row-main"><span className="row-title">{row.customer}</span><span className="row-meta">{row.service}</span>
                <span className="row-meta">{date(row.date)} · {row.kind} · {row.method}{row.serviceDate ? ' · Leistung ' + date(row.serviceDate) : ''}{row.reference ? ' · ' + row.reference : ''}</span></span>
              <span className="row-right"><Money cent={row.amount} /></span>
            </li>
          ))}</ul>
          {data.count > limit && <div className="list-more"><Button onClick={() => setLimit(limit + 50)}>Mehr anzeigen ({data.count - limit})</Button></div>}
        </> : <Empty title="Keine Einnahmen in diesem Zeitraum"><p>Wähle einen anderen Zeitraum.</p></Empty>}</Loaded>}
    </Dialog>
  );
}
