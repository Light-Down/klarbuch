// Berichte herunterladen oder in die Ablage des Klarbuch-Rechners legen, samt Hinweisen auf fehlende Belege.
import { useState } from 'react';
import { api, useAction, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date } from '../../lib/format';
import { Button, Dialog, Link, Row } from '../../ui';
import { EntryMoney, entryPath } from '../entries/parts';
import { useDownload } from './download';
import './report.css';

type ReportKind = 'annual' | 'month' | 'csv';
interface Saved {
  name: string;
  missing: number;
  missingEntries: Pick<Entry, 'id' | 'date' | 'description' | 'amount' | 'type' | 'category'>[];
  reconstructions: { id: string; number: string; customer: string }[];
}
const fileNames: Record<ReportKind, string> = { annual: 'Jahresuebersicht.pdf', month: 'Monatsbericht.pdf', csv: 'Jahresbuchungen.csv' };

/** Zwei Knöpfe für einen Bericht: Herunterladen und In Ablage speichern. onSaved bekommt die Hinweise aus der Ablage. */
export function ReportFile({
  kind,
  period,
  name,
  onSaved,
}: {
  kind: ReportKind;
  period: string;
  name: string;
  onSaved: (saved: Saved) => void;
}) {
  const status = useRead('local/status'),
    noPdf = kind !== 'csv' && status.data?.pdfAvailable === false;
  const download = useDownload();
  const save = useAction(() => api<Saved>('local/export', { body: { kind, period } }), {
    success: saved =>
      saved.name +
      ' gespeichert.' +
      (saved.missing ? ' ' + saved.missing + (saved.missing === 1 ? ' Beleg fehlt noch.' : ' Belege fehlen noch.') : ''),
    onDone: saved => {
      if (saved.missingEntries.length || saved.reconstructions.length) onSaved(saved);
    },
  });
  if (noPdf)
    return <p className="small-print">PDFs brauchen Google Chrome auf dem Rechner, auf dem Klarbuch läuft. Nutze solange „Drucken“.</p>;
  return (
    <div className="actions">
      <Button
        small
        busy={download.busy}
        aria-label={name + ' herunterladen'}
        onClick={() => void download.run('local/report-file?' + new URLSearchParams({ kind, period }), period + '_' + fileNames[kind])}
      >
        Herunterladen
      </Button>
      <Button small kind="ghost" busy={save.busy} aria-label={name + ' in Ablage speichern'} onClick={() => void save.run()}>
        In Ablage speichern
      </Button>
    </div>
  );
}

function SavedHints({ saved, onClose }: { saved: Saved; onClose: () => void }) {
  return (
    <Dialog
      wide
      title="Gespeichert, mit Hinweisen"
      onClose={onClose}
      footer={
        <Button kind="primary" onClick={onClose}>
          Fertig
        </Button>
      }
    >
      <p>{saved.name} liegt in deiner Ablage.</p>
      {saved.missingEntries.length > 0 && (
        <section>
          <h3>Hier fehlt noch ein Beleg</h3>
          <ul className="plain-list">
            {saved.missingEntries.map(entry => (
              <li key={entry.id}>
                <Link to={entryPath(entry.id)} className="row" onClick={onClose}>
                  <span className="row-main">
                    <span className="row-title">{entry.description}</span>
                    <span className="row-meta">
                      {date(entry.date)} · {entry.category}
                    </span>
                  </span>
                  <span className="row-right">
                    <EntryMoney entry={entry} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {saved.reconstructions.length > 0 && (
        <section>
          <h3>Nachgetragene Rechnungen ohne Original</h3>
          <p className="small-print">
            Eine Rekonstruktion ist kein wiedergefundenes Original. Bank- und Auftragsnachweise zusammen mit der PDF aufbewahren.
          </p>
          <ul className="plain-list">
            {saved.reconstructions.map(invoice => (
              <li key={invoice.id}>
                <Row
                  title={invoice.number + ' · ' + invoice.customer}
                  right={
                    <a
                      className="ko-btn ko-btn--secondary ko-btn--sm"
                      href={'/invoice/' + encodeURIComponent(invoice.id)}
                      target="_blank"
                      rel="noopener"
                    >
                      Ansehen
                    </a>
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}

export function useSavedHints() {
  const [saved, setSaved] = useState<Saved | null>(null);
  return { onSaved: setSaved, hints: saved && <SavedHints saved={saved} onClose={() => setSaved(null)} /> };
}
