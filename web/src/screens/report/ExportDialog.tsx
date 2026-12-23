import { api, useAction } from '../../api/client';
import { euro, plural, today } from '../../lib/format';
import { Button, Callout, Dialog } from '../../ui';
import { ReportFile, useSavedHints } from './Archive';
import { useDownload } from './download';
import type { yearFigures } from './report';

export function ExportDialog({ year, figures, onIncome, onClose }: { year: number; figures: ReturnType<typeof yearFigures>; onIncome: () => void; onClose: () => void }) {
  const { onSaved, hints } = useSavedHints(), period = String(year);
  const backup = useAction(() => api('local/backup', { body: {} }), { success: 'Vollständige Sicherung im Buchhaltungsordner erstellt.' });
  const zip = useDownload('Vollständige Sicherung heruntergeladen. Bitte geschützt aufbewahren.');
  return <>
    <Dialog wide title={'Exportieren ' + year} onClose={onClose}>
      <Callout><p><strong>{plural(figures.count, 'Buchung', 'Buchungen')} · {plural(figures.receipts, 'Beleg', 'Belege')} · {euro(figures.surplus)} Überschuss</strong></p></Callout>
      <div>
        <div className="export-item"><div><h3>Jahres-PDF</h3><p>Summen, Kategorien und EÜR-Vorbereitung zum Lesen und Weitergeben.</p></div><ReportFile kind="annual" period={period} name="Jahres-PDF" onSaved={onSaved} /></div>
        <div className="export-item"><div><h3>Jahres-CSV</h3><p>Alle Buchungen des Jahres mit Kategorien und Belegverweisen, für Numbers oder Excel.</p></div><ReportFile kind="csv" period={period} name="Jahres-CSV" onSaved={onSaved} /></div>
        <div className="export-item"><div><h3>Einnahmen für einen Zeitraum</h3><p>Nur Zahlungseingänge mit Kunde, Leistung und Gesamtsumme. Ohne Beleganhänge.</p></div><Button small onClick={onIncome}>Einnahmenübersicht …</Button></div>
        <div className="export-item"><div><h3>Vollständige Sicherung</h3><p>Alle Buchungen, Rechnungen, Belege und die Historie, aus allen Jahren.</p></div><div className="actions">
          <Button small busy={zip.busy} aria-label="Sicherung herunterladen" onClick={() => void zip.run('backup', 'Klarbuch-Sicherung-' + today() + '.zip')}>Herunterladen</Button>
          <Button small kind="ghost" busy={backup.busy} aria-label="Sicherung in Ablage speichern" onClick={() => void backup.run()}>In Ablage speichern</Button>
        </div></div>
      </div>
    </Dialog>
    {hints}
  </>;
}
