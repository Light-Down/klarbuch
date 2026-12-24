// Einstellungen: Gruppen mit Unterseiten. Adresse: settings (Übersicht), settings?bereich=<name>.
// Weitere Angaben: marken&marke=<id|neu>, postfaecher&postfach=<id|neu>, stripe&von=JJJJ-MM-TT, grenzen&jahr=JJJJ.
import { lazy, Suspense, type ComponentType } from 'react';
import type { ScreenProps } from '..';
import { environment } from '../../lib/environment';
import { Empty, Link, PageHead, Skeleton } from '../../ui';
import { PaneHead, Panes } from '../../ui/panes';
import { Overview } from './Overview';
import './settings.css';

export interface AreaProps { query: URLSearchParams }
interface SettingsArea { title: string; lead?: string; View: ComponentType<AreaProps>; onlyIn?: 'main' | 'test' }

const areas: Record<string, SettingsArea> = {
  absender: { title: 'Absenderdaten', lead: 'Diese Daten kommen in neue Entwürfe. Bereits ausgestellte Rechnungen bleiben unverändert.', View: lazy(() => import('./Sender')) },
  postfaecher: { title: 'Postfächer', lead: 'E-Mail-Adressen, über die Klarbuch Rechnungen verschickt. Eine Adresse kann für mehrere Marken gelten.', View: lazy(() => import('./Mailboxes')) },
  marken: { title: 'Marken & E-Mail', lead: 'Mehrere Marken, eine gemeinsame Buchhaltung. Jede hat ihr Logo, ihr Rechnungsdesign und ihr Postfach.', View: lazy(() => import('./Brands')) },
  grenzen: { title: 'Kleinunternehmer-Grenzen', lead: 'Dein Umsatz nach § 19 UStG im Vergleich zur Grenze und deine eigene Steuerplanung.', View: lazy(() => import('./Limits')) },
  stripe: { title: environment.testing ? 'Stripe-Sandbox' : 'Stripe', lead: environment.testing ? 'Testzahlungen prüfen und in diese Testumgebung übernehmen. Deine echte Buchhaltung bleibt getrennt.' : 'Zahlungen und Gebühren prüfen und in deine Buchhaltung übernehmen.', View: lazy(() => import('./Stripe')) },
  vertraege: { title: 'Verträge von der Website', lead: 'Abgeschlossene Verträge erscheinen von selbst als Rechnungsentwurf.', View: lazy(() => import('./Contracts')), onlyIn: 'main' },
  online: { title: 'Online-Abrechnung', lead: 'Verträge, Anzahlungen und Bestätigungen im Zusammenhang. Abgeglichene Unterlagen bleiben auch ohne Internet verfügbar.', View: lazy(() => import('./Online')), onlyIn: 'test' },
  sicherung: { title: 'Ablage & Sicherung', lead: 'Klarbuch sichert nach Änderungen, beim Start und täglich.', View: lazy(() => import('./Backup')) },
  daten: { title: 'Echte Daten übernehmen', lead: 'Holt den Stand deiner Buchhaltung in diese Testumgebung.', View: lazy(() => import('./LiveCopy')), onlyIn: 'test' },
  darstellung: { title: 'Darstellung', lead: 'Gilt für dieses Gerät, auch in der alten Ansicht.', View: lazy(() => import('./Appearance')) },
  umgebung: { title: 'Umgebung wechseln', lead: 'Jede Umgebung hat eigene Daten, Dokumente und Sicherungen.', View: lazy(() => import('./Environments')) }
};

export default function Settings({ query }: ScreenProps) {
  const name = query.get('bereich'), area = name ? areas[name] : undefined;
  if (!name) return <><PageHead title="Einstellungen" /><Overview /></>;
  const elsewhere = area?.onlyIn && area.onlyIn !== (environment.testing ? 'test' : 'main');
  return (
    <Panes label="Einstellungen" list={<Overview current={name} />}>
      {!area || elsewhere
        ? <><PaneHead title={area?.title ?? 'Nicht gefunden'} back="settings" backName="Einstellungen" /><Empty title={elsewhere ? 'In dieser Umgebung gibt es diesen Bereich nicht.' : 'Diesen Bereich gibt es nicht.'}><Link to="settings" kind="secondary">Zu den Einstellungen</Link></Empty></>
        : <><PaneHead title={area.title} lead={area.lead} back="settings" backName="Einstellungen" /><Suspense key={name} fallback={<Skeleton lines={5} />}><area.View query={query} /></Suspense></>}
    </Panes>
  );
}
