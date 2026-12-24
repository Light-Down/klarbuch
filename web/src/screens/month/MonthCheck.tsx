// Monats-Check: feste Prüfungen des Servers, auf Wunsch zusätzlich mit Claude. Eigenständig nutzbar: <MonthCheck key={monat} month={monat} />
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { Button, Card, Link, Loaded, Status, type Tone } from '../../ui';
import { entryPath } from '../entries/parts';
import './month.css';

interface Check {
  month: string;
  entries: number;
  items: { kind: string; severity: 'hoch' | 'mittel' | 'niedrig'; title: string; detail?: string; entryIds?: string[] }[];
  ai?: { status?: string; count?: number; text?: string } | null;
}
const levels: Record<Check['items'][number]['severity'], [Tone, string]> = {
  hoch: ['bad', 'Wichtig'],
  mittel: ['warn', 'Prüfen'],
  niedrig: ['neutral', 'Hinweis'],
};

export function MonthCheck({ month }: { month: string }) {
  const path = 'local/assist/month-check?month=' + month,
    basic = useApi<Check>(path),
    [withAi, setWithAi] = useState<Check | null>(null);
  const ask = useAction(() => api<Check>(path + '&ai=1'), { onDone: setWithAi });
  return (
    <Card title="Monats-Check" className="no-print">
      <Loaded query={basic}>
        {plain => {
          const data = withAi ?? plain;
          return (
            <div className="stack">
              {data.items.length ? (
                <ul className="check-list">
                  {data.items.map((item, index) => {
                    const [tone, name] = levels[item.severity] ?? levels.niedrig,
                      ids = item.entryIds ?? [];
                    return (
                      <li key={index}>
                        <Status tone={tone}>{name}</Status>
                        <div>
                          <strong>{item.title}</strong>
                          {item.detail && <p className="ko-muted">{item.detail}</p>}
                          {ids.length > 0 && ids.length <= 2 && (
                            <div className="actions">
                              {ids.map((id, at) => (
                                <Link key={id} small kind="secondary" to={entryPath(id)}>
                                  {ids.length > 1 ? 'Buchung ' + (at + 1) + ' öffnen' : 'Buchung öffnen'}
                                </Link>
                              ))}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p>
                  {data.entries
                    ? 'Alles in Ordnung: Belege vollständig, keine Doppelbuchungen, keine fehlenden Abos.'
                    : 'In diesem Monat gibt es noch keine Buchungen.'}
                </p>
              )}
              {data.ai?.status === 'ok' && !data.ai.count && (
                <p className="ko-muted">Claude hat bei den Kategorien nichts Auffälliges gefunden.</p>
              )}
              {data.ai?.text && <p className="ko-muted">{data.ai.text}</p>}
              {data.entries > 0 && (
                <div className="actions">
                  <Button busy={ask.busy} onClick={() => void ask.run()}>
                    {ask.busy ? 'Claude prüft …' : withAi ? 'Erneut mit Claude prüfen' : 'Kategorien mit Claude prüfen'}
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      </Loaded>
    </Card>
  );
}
