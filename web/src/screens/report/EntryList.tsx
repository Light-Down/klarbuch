// Buchungen als Liste: am Rechner in Spalten, am Handy zweizeilig. Ein Tipp öffnet die Buchung.
import { useState } from 'react';
import type { Entry } from '../../api/types';
import { date } from '../../lib/format';
import { Button, Link, Status } from '../../ui';
import { EntryMoney, entryPath } from '../entries/parts';
import './report.css';

const step = 50;
export function EntryList({ entries, all }: { entries: Entry[]; /** Alle Zeilen zeigen, z. B. beim Drucken. */ all?: boolean }) {
  const [limit, setLimit] = useState(step),
    shown = all ? entries : entries.slice(0, limit);
  return (
    <>
      <ul className="plain-list">
        {shown.map(entry => (
          <li key={entry.id}>
            <Link to={entryPath(entry.id)} className="row entry-line">
              <span className="entry-title">{entry.description}</span>
              <span className="entry-date num">{date(entry.date)}</span>
              <span className="entry-category">{entry.category}</span>
              <span className="entry-tags">
                {entry.classification === 'private' && <Status>Privat</Status>}
                {entry.classification === 'asset' && <Status tone="info">Anlage</Status>}
                {!entry.file_name && entry.classification !== 'private' && <Status tone="warn">Beleg fehlt</Status>}
              </span>
              <span className="entry-amount">
                <EntryMoney entry={entry} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {shown.length < entries.length && (
        <div className="list-more">
          <Button onClick={() => setLimit(limit + step)}>Mehr anzeigen ({entries.length - shown.length})</Button>
        </div>
      )}
    </>
  );
}
