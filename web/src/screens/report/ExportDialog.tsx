import type { ReactNode } from 'react';
import { api, useAction } from '../../api/client';
import { euro, plural, today } from '../../lib/format';
import { Button, Callout, Dialog } from '../../ui';
import { ReportFile, useSavedHints } from './Archive';
import { useDownload } from './download';
import type { yearFigures } from './report';

const Export = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="export-item">
    <div>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
    {children}
  </div>
);

export function ExportDialog({
  year,
  figures,
  onIncome,
  onClose,
}: {
  year: number;
  figures: ReturnType<typeof yearFigures>;
  onIncome: () => void;
  onClose: () => void;
}) {
  const { onSaved, hints } = useSavedHints(),
    period = String(year);
  const backup = useAction(() => api('local/backup', { body: {} }), { success: 'Vollständige Sicherung im Buchhaltungsordner erstellt.' });
  const zip = useDownload('Vollständige Sicherung heruntergeladen. Bitte geschützt aufbewahren.');
  return (
    <>
      <Dialog wide title={'Exportieren ' + year} onClose={onClose}>
        <Callout>
          <p>
            <strong>
              {plural(figures.count, 'Buchung', 'Buchungen')} · {plural(figures.receipts, 'Beleg', 'Belege')} · {euro(figures.surplus)}{' '}
              Überschuss
            </strong>
          </p>
        </Callout>
        <div>
          <Export title="Jahres-PDF" text="Summen, Kategorien und EÜR-Vorbereitung zum Lesen und Weitergeben.">
            <ReportFile kind="annual" period={period} name="Jahres-PDF" onSaved={onSaved} />
          </Export>
          <Export title="Jahres-CSV" text="Alle Buchungen des Jahres mit Kategorien und Belegverweisen, für Numbers oder Excel.">
            <ReportFile kind="csv" period={period} name="Jahres-CSV" onSaved={onSaved} />
          </Export>
          <Export title="Einnahmen für einen Zeitraum" text="Nur Zahlungseingänge mit Kunde, Leistung und Gesamtsumme. Ohne Beleganhänge.">
            <Button small onClick={onIncome}>
              Einnahmenübersicht …
            </Button>
          </Export>
          <Export title="Vollständige Sicherung" text="Alle Buchungen, Rechnungen, Belege und die Historie, aus allen Jahren.">
            <div className="actions">
              <Button
                small
                busy={zip.busy}
                aria-label="Sicherung herunterladen"
                onClick={() => void zip.run('backup', 'Klarbuch-Sicherung-' + today() + '.zip')}
              >
                Herunterladen
              </Button>
              <Button small kind="ghost" busy={backup.busy} aria-label="Sicherung in Ablage speichern" onClick={() => void backup.run()}>
                In Ablage speichern
              </Button>
            </div>
          </Export>
        </div>
      </Dialog>
      {hints}
    </>
  );
}
