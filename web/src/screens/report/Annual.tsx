// Vorbereitung der EÜR. Die Zahlen kommen fertig vom Server (annual-preparation).
import { useApi } from '../../api/client';
import type { Entry } from '../../api/types';
import { euro, plural } from '../../lib/format';
import { Callout, Card, Link, Loaded } from '../../ui';
import { Facts } from '../entries/parts';
import type { Asset } from '../assets/types';

interface Annual {
  year: number;
  income: number;
  operatingExpense: number;
  depreciation: number;
  preliminaryResult: number;
  assets: (Asset & { depreciation: number })[];
  pending: Asset[];
  unassigned: Entry[];
  privateEntries: number;
}

export function AnnualPreparation({ year }: { year: number }) {
  const annual = useApi<Annual>('annual-preparation?year=' + year);
  return (
    <Card title="EÜR vorbereiten">
      <Loaded query={annual} lines={5}>
        {data => (
          <div className="stack">
            <Facts
              className="sum-lines"
              num
              rows={[
                ['Betriebliche Einnahmen', euro(data.income)],
                ['Laufende Betriebsausgaben', euro(-data.operatingExpense)],
                ['Abschreibung und Sofortabzug', euro(-data.depreciation)],
                ['Vorläufiges Ergebnis', euro(data.preliminaryResult), 'sum-total'],
              ]}
            />
            {(data.pending.length > 0 || data.unassigned.length > 0) && (
              <Callout tone="warn">
                <p>
                  <strong>Noch zu prüfen, das Ergebnis ist unvollständig.</strong>
                </p>
                <ul className="plain-list">
                  {data.pending.length > 0 && <li>{plural(data.pending.length, 'Anlage', 'Anlagen')} ohne bestätigte Behandlung</li>}
                  {data.unassigned.map(entry => (
                    <li key={entry.id}>
                      {entry.description}, {euro(entry.amount)}: {entry.type === 'income' ? 'Anlagenverkauf' : 'Anschaffung'} ohne Anlage
                    </li>
                  ))}
                </ul>
                <Link kind="secondary" small to="assets">
                  Anlagen prüfen
                </Link>
              </Callout>
            )}
            {data.assets.length > 0 && (
              <details className="fold">
                <summary>Abschreibung je Anlage</summary>
                <Facts
                  className="sum-lines"
                  num
                  rows={data.assets.map(
                    asset => [asset.name + (asset.method === 'pending' ? ' · Noch prüfen' : ''), euro(asset.depreciation)] as const,
                  )}
                />
              </details>
            )}
            <p className="small-print">
              Private Vorgänge{data.privateEntries ? ' (' + data.privateEntries + ')' : ''} und volle Kaufpreise von Anlagen zählen hier
              nicht als laufende Betriebsausgaben. Weitere steuerliche Anpassungen, Anlagenverkäufe und Sonderfälle sind gesondert zu
              prüfen.
            </p>
          </div>
        )}
      </Loaded>
    </Card>
  );
}
