// Alle Bereiche mit ihrem Zustand. Jede Zeile lädt nur ihre eigene Quelle: Fällt eine aus, bleiben die anderen lesbar.
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useApi } from '../../api/client';
import type { Reads } from '../../api/types';
import { environment, environments } from '../../lib/environment';
import { monthNames, plural, today } from '../../lib/format';
import { useThemeMode } from '../../lib/theme';
import { Link } from '../../ui';
import { SettingIcon, type IconName } from './icons';
import { backupProblems, ownAccess, shortTime, usd } from './logic';
import type { AiUsage, Brands, ContractStatus, FullStatus, LinkStatus, LiveCopyStatus, Mailboxes, MailStatus, OnlineStatus, StripeStatus } from './types';
import { limitStates, turnoverText, type TurnoverLimit } from '../limits';

type State = { text: string; tone?: 'warn' | 'bad' | 'ok' } | null;
interface RowProps { to: string; icon: IconName; title: string; meta: ReactNode; state?: State; current?: boolean }
const warn = (text: string): State => ({ text, tone: 'warn' }), bad = (text: string): State => ({ text, tone: 'bad' }), ok = (text: string): State => ({ text, tone: 'ok' });

const SettingRow = ({ to, icon, title, meta, state, current }: RowProps) => (
  <Link to={to} className="setting" aria-current={current ? 'page' : undefined}>
    <span className="row-icon" aria-hidden="true"><SettingIcon name={icon} /></span>
    <span className="setting-main"><span className="setting-title">{title}</span><span className="setting-meta">{meta}</span></span>
    {state && <span className={'setting-state' + (state.tone ? ' setting-' + state.tone : '')}>{state.text}</span>}
    <svg className="setting-more" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
  </Link>
);
/** Zustand aus einer Abfrage: leer beim Laden, „Nicht erreichbar“ bei einem Fehler. */
const stateOf = <T,>(query: UseQueryResult<T, Error>, read: (data: T) => State): State => query.data !== undefined ? read(query.data) : query.error ? warn('Nicht erreichbar') : null;

interface AreaRow { current?: string | undefined }
const at = (area: string, current?: string) => ({ to: 'settings?bereich=' + area, current: area === current });

/** Zeile mit genau einer Quelle. area: Unterseite der Einstellungen, to: anderer Bildschirm. */
interface SourceRow<T> { path: string | (() => string); area?: string; to?: string; icon: IconName; title: string; meta: string | ((data: T | undefined) => string); state: (data: T) => State }
const sourceRow = <T,>({ path, area, to = '', icon, title, meta, state }: SourceRow<T>) => function Source({ current }: AreaRow) {
  const query = useApi<T>(typeof path === 'string' ? path : path());
  return <SettingRow {...(area ? at(area, current) : { to })} icon={icon} title={title} meta={typeof meta === 'string' ? meta : meta(query.data)} state={stateOf(query, state)} />;
};

const SenderRow = sourceRow<{ sender?: string }>({
  path: 'sender', area: 'absender', icon: 'sender', title: 'Absenderdaten', meta: 'Name, Anschrift, Steuernummer und IBAN auf deinen Rechnungen',
  state: data => data.sender ? null : warn('Fehlt noch')
});
const BrandsRow = sourceRow<Brands>({
  path: 'local/invoice-profiles', area: 'marken', icon: 'brands', title: 'Marken & E-Mail', meta: 'Logo, Rechnungsdesign und Nachrichten',
  state: ({ profiles }) => !profiles.length ? warn('Einrichten') : profiles.some(brand => brand.smtpStatus?.state === 'failed') ? bad('Postfach prüfen') : { text: plural(profiles.length, 'Marke', 'Marken') }
});
const BankRow = sourceRow<Reads['local/bank/notes']>({
  path: 'local/bank/notes', to: 'bank', icon: 'bank', title: 'Bankkonto', meta: 'Verbindung, Abruf und automatische Buchung',
  state: data => data.connected ? ok('Verbunden') : { text: environment.testing ? 'Aus in Test' : 'Nicht verbunden' }
});
const MailRow = sourceRow<MailStatus>({
  path: 'local/mail-receipts', to: 'receipts', icon: 'mail', title: 'Gmail-Belege', meta: 'Belege aus deinem Postfach abholen',
  state: data => !data.enabled || !data.passwordStored ? { text: 'Nicht verbunden' } : data.lastError ? warn('Bitte prüfen') : ok(data.lastRun ? shortTime(data.lastRun) : 'Verbunden')
});
const ContractsRow = sourceRow<ContractStatus>({
  path: 'local/contracts/status', area: 'vertraege', icon: 'contracts', title: 'Verträge von der Website', meta: 'Werden von selbst zu Rechnungsentwürfen',
  state: data => !data.enabled ? { text: 'Nicht verbunden' } : data.error ? warn('Bitte prüfen') : ok(data.lastSync ? shortTime(data.lastSync.at) : 'Erster Abgleich läuft')
});
const OnlineRow = sourceRow<OnlineStatus>({
  path: 'local/online/status', area: 'online', icon: 'online', title: 'Online-Abrechnung', meta: 'Verträge, Anzahlungen und Bestätigungen',
  state: data => data.error || data.conflicts.length ? warn('Bitte prüfen') : !data.enabled ? { text: 'Nicht verbunden' } : ok(data.lastSync ? shortTime(data.lastSync.at) : 'Verbunden')
});
const AiRow = sourceRow<AiUsage>({
  path: 'local/ai/usage', to: 'ki', icon: 'ki', title: 'KI',
  meta: usage => usage ? plural(usage.month.calls, 'Aufruf', 'Aufrufe') + ' im ' + monthNames[Number(usage.monthLabel.slice(5, 7)) - 1] : 'Rückfragen, Regeln und Verbrauch',
  state: data => ({ text: usd(data.month.usd) })
});
const BackupRow = sourceRow<FullStatus>({
  path: 'local/status', area: 'sicherung', icon: 'backup', title: 'Ablage & Sicherung', meta: 'Sichern, herunterladen, wiederherstellen',
  state: data => backupProblems(data).length ? (data.backupError ? bad : warn)('Bitte prüfen') : data.lastBackup ? ok(shortTime(data.lastBackup.at)) : warn('Noch keine')
});
const LiveCopyRow = sourceRow<LiveCopyStatus>({
  path: 'local/live-copy', area: 'daten', icon: 'copy', title: 'Echte Daten übernehmen', meta: 'Stand der Buchhaltung hier ausprobieren',
  state: data => ({ text: data.info ? 'Stand ' + shortTime(data.info.sourceAt) : 'Beispieldaten' })
});
const LimitsRow = sourceRow<TurnoverLimit>({
  path: () => 'tax?year=' + today().slice(0, 4), area: 'grenzen', icon: 'limits', title: 'Kleinunternehmer-Grenzen', meta: tax => tax ? turnoverText(tax) : 'Umsatz nach § 19 UStG',
  state: data => {
    const used = Math.round(Math.max(0, data.current) / data.limit * 100) + ' % genutzt';
    return data.status === 'unconfigured' ? warn('Einrichten') : limitStates[data.status].tone === 'bad' ? bad(limitStates[data.status].name) : data.status === 'near' ? warn(used) : { text: used };
  }
});
function MailboxesRow({ current }: AreaRow) {
  const query = useApi<Mailboxes>('local/mailboxes'), brands = useApi<Brands>('local/invoice-profiles');
  return <SettingRow {...at('postfaecher', current)} icon="outbox" title="Postfächer" meta="E-Mail-Adressen zum Verschicken (SMTP)" state={stateOf(query, ({ mailboxes }) => {
    const count = mailboxes.length + (brands.data?.profiles.filter(ownAccess).length ?? 0);
    if (mailboxes.some(box => box.smtpStatus?.state === 'failed')) return bad('Bitte prüfen');
    return mailboxes.some(box => !box.passwordConfigured) ? warn('Passwort fehlt') : count ? { text: plural(count, 'Postfach', 'Postfächer') } : warn('Einrichten');
  })} />;
}
function StripeRow({ current }: AreaRow) {
  const query = useApi<StripeStatus>('local/stripe/status'), links = useApi<LinkStatus>('local/stripe/links/status').data, count = (...states: string[]) => links?.payments.filter(item => states.includes(item.state)).length ?? 0;
  const waiting = count('ready'), check = count('failed', 'review') || links?.syncError;
  return <SettingRow {...at('stripe', current)} icon="stripe" title={environment.testing ? 'Stripe-Sandbox' : 'Stripe'} meta="Zahlungen übernehmen und Zahlungslinks"
    state={waiting ? warn(plural(waiting, 'Zahlung wartet', 'Zahlungen warten')) : check ? warn('Bitte prüfen') : stateOf(query, data => data.configured ? ok('Verbunden') : data.pending ? warn('Noch zuordnen') : { text: 'Nicht verbunden' })} />;
}
const LookRow = ({ current }: AreaRow) =>
  <SettingRow {...at('darstellung', current)} icon="look" title="Darstellung" meta="Dunkel, hell oder wie dein Gerät" state={{ text: { dark: 'Dunkel', light: 'Hell', system: 'Wie System' }[useThemeMode()] }} />;

const Group = ({ title, children }: { title: string; children: ReactNode }) => <section className="setting-group"><h2>{title}</h2><div className="ko-setgroup">{children}</div></section>;

export const Overview = ({ current }: AreaRow) => (
  <div className={current ? 'setting-groups setting-slim' : 'setting-groups'}>
    <Group title="Ich & Marken">
      <SenderRow current={current} /><BrandsRow current={current} /><MailboxesRow current={current} /><LimitsRow current={current} />
      <SettingRow to="invoices?nachtragen=1" icon="old" title="Alte Rechnung nachtragen" meta="Bezahlte Rechnungen aus der Zeit vor Klarbuch" />
    </Group>
    <Group title="Verbindungen">
      <BankRow /><StripeRow current={current} /><MailRow />{environment.testing ? <OnlineRow current={current} /> : <ContractsRow current={current} />}<AiRow />
    </Group>
    <Group title="Daten">
      <BackupRow current={current} />{environment.testing && <LiveCopyRow current={current} />}
      <SettingRow to="assets" icon="assets" title="Anlagen" meta="Teure Anschaffungen, die über Jahre abgeschrieben werden" />
      <SettingRow to="history" icon="history" title="Historie" meta="Was wann angelegt, versendet oder geändert wurde" />
    </Group>
    <Group title="Klarbuch">
      <LookRow current={current} />
      <SettingRow {...at('umgebung', current)} icon="environment" title="Umgebung wechseln" meta="Buchhaltung und Testumgebungen" state={{ text: environments.find(item => item.current)?.name ?? environment.label, ...(environment.testing && { tone: 'warn' as const }) }} />
      <SettingRow to="guide" icon="guide" title="Anleitung" meta="Schritt für Schritt erklärt" />
    </Group>
  </div>
);
