// Anlagen: Ausrüstung erfassen, einer Ausgabe zuordnen, korrigieren, archivieren.
import { useState } from 'react';
import { useApi, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, plural } from '../../lib/format';
import { Button, Callout, Card, Empty, Link, Loaded, Money, PageHead, Status } from '../../ui';
import { fromPayment } from '../entries/list';
import { entryPath } from '../entries/parts';
import { ArchiveDialog, AssetDialog } from './AssetDialog';
import type { Asset } from './types';
import '../report/report.css';
import './assets.css';

const treatment = (asset: Asset) =>
  asset.method === 'pending' ? (
    <Status tone="warn">Noch prüfen</Status>
  ) : asset.method === 'immediate' ? (
    <Status tone="ok">Sofortabzug</Status>
  ) : (
    <Status tone="info">Linear · {plural(asset.years, 'Jahr', 'Jahre')}</Status>
  );
type Open = { kind: 'new'; entry?: Entry } | { kind: 'edit' | 'archive'; asset: Asset };

export default function Assets() {
  const assets = useApi<Asset[]>('assets'),
    entries = useRead('entries'),
    [open, setOpen] = useState<Open | null>(null);
  const used = new Set(assets.data?.map(asset => asset.entry_id));
  // Rechnungszahlungen und schon zugeordnete Ausgaben nimmt der Server nicht an.
  const linkable = assets.data
    ? (entries.data ?? []).filter(entry => entry.type === 'expense' && !fromPayment(entry) && !used.has(entry.id))
    : [];
  const waiting = linkable.filter(entry => entry.classification === 'asset');
  const ready = !!assets.data && !!entries.data;
  return (
    <>
      <PageHead
        title="Anlagen"
        lead="Kamera, Objektive und weitere Anschaffungen. Nutzungsdauer und Methode legst du nach steuerlicher Prüfung fest."
        more={[{ name: 'Jahresübersicht', to: 'report', kind: 'ghost' }]}
      >
        <Button kind="primary" disabled={!ready} onClick={() => setOpen({ kind: 'new' })}>
          Neue Anlage
        </Button>
      </PageHead>
      <div className="stack">
        {entries.error && !entries.data && <Loaded query={entries}>{() => null}</Loaded>}
        {waiting.length > 0 && (
          <Card flush title="Anschaffungen ohne Anlage">
            <ul className="plain-list">
              {waiting.map(entry => (
                <li key={entry.id} className="row">
                  <span className="row-main">
                    <span className="row-title">{entry.description}</span>
                    <span className="row-meta">
                      {date(entry.date)} · {euro(entry.amount)}
                    </span>
                  </span>
                  <Button small aria-label={entry.description + ' als Anlage erfassen'} onClick={() => setOpen({ kind: 'new', entry })}>
                    Erfassen
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card flush title="Deine Ausrüstung">
          <Loaded query={assets}>
            {list =>
              list.length ? (
                <>
                  <ul className="plain-list">
                    {list.map(asset => (
                      <li key={asset.id} className="asset">
                        <div className="asset-main">
                          <strong>{asset.name}</strong>
                          {treatment(asset)}
                        </div>
                        <span className="asset-cost">
                          <Money cent={asset.cost} />
                        </span>
                        <p className="asset-meta">
                          Gekauft {date(asset.date)} · {asset.business_percent} % betrieblich{asset.note && ' · ' + asset.note}
                        </p>
                        <div className="actions asset-actions">
                          <Button small aria-label={asset.name + ' korrigieren'} onClick={() => setOpen({ kind: 'edit', asset })}>
                            Korrigieren
                          </Button>
                          <Link small kind="ghost" aria-label={'Buchung zu ' + asset.name} to={entryPath(asset.entry_id)}>
                            Buchung
                          </Link>
                          <Button
                            small
                            kind="ghost"
                            aria-label={asset.name + ' archivieren'}
                            onClick={() => setOpen({ kind: 'archive', asset })}
                          >
                            Archivieren
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="asset-total">
                    <span>{plural(list.length, 'Anlage', 'Anlagen')}</span>
                    <Money cent={list.reduce((sum, asset) => sum + asset.cost, 0)} />
                  </div>
                </>
              ) : (
                <Empty title="Noch keine Anlagen erfasst">
                  <p>Füge deine Ausrüstung hinzu oder ordne eine vorhandene Ausgabe zu.</p>
                </Empty>
              )
            }
          </Loaded>
        </Card>
        <Callout>
          <p>
            Anlagenkäufe bleiben in der Zahlungsübersicht sichtbar. In der EÜR-Vorbereitung zählt die Abschreibung statt des vollen
            Kaufpreises. Noch ungeprüfte Anlagen sind markiert.
          </p>
        </Callout>
      </div>
      {open?.kind === 'new' && <AssetDialog entry={open.entry} linkable={linkable} onClose={() => setOpen(null)} />}
      {open?.kind === 'edit' && <AssetDialog asset={open.asset} linkable={[]} onClose={() => setOpen(null)} />}
      {open?.kind === 'archive' && <ArchiveDialog asset={open.asset} onClose={() => setOpen(null)} />}
    </>
  );
}
