// Alle Bereiche mit ihrem Zustand. Jede Zeile lädt nur ihre eigene Quelle: Fällt eine aus, bleiben die anderen lesbar.
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useApi, useRead } from '../../api/client';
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

const SettingRow = ({ to, icon, title, meta, state, current }: RowProps) => (
  <Link to={to} className="setting" aria-current={current ? 'page' : undefined}>
    <span className="row-icon" aria-hidden="true"><SettingIcon name={icon} /></span>
    <span className="setting-main"><span className="setting-title">{title}</span><span className="setting-meta">{meta}</span></span>
    {state && <span className={'setting-state' + (state.tone ? ' setting-' + state.tone : '')}>{state.text}</span>}
    <svg className="setting-more" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
  </Link>
);
/** Zustand aus einer Abfrage: leer beim Laden, „Nicht erreichbar“ bei einem Fehler. */
const stateOf = <T,>(query: UseQueryResult<T, Error>, read: (data: T) => State): State => query.data !== undefined ? read(query.data) : query.error ? { text: 'Nicht erreichbar', tone: 'warn' } : null;

interface AreaRow { current?: string | undefined }
const at = (area: string, current?: string) => ({ to: 'settings?bereich=' + area, current: area === current });

function SenderRow({ current }: AreaRow) {
  const query = useApi<{ sender?: string }>('sender');
  return <SettingRow {...at('absender', current)} icon="sender" title="Absenderdaten" meta="Name, Anschrift, Steuernummer und IBAN auf deinen Rechnungen" state={stateOf(query, data => data.sender ? null : { text: 'Fehlt noch', tone: 'warn' })} />;
}
function BrandsRow({ current }: AreaRow) {
  const query = useApi<Brands>('local/invoice-profiles');
  return <SettingRow {...at('marken', current)} icon="brands" title="Marken & E-Mail" meta="Logo, Rechnungsdesign und Nachrichten" state={stateOf(query, ({ profiles }) =>
    !profiles.length ? { text: 'Einrichten', tone: 'warn' } : profiles.some(brand => brand.smtpStatus?.state === 'failed') ? { text: 'Postfach prüfen', tone: 'bad' } : { text: plural(profiles.length, 'Marke', 'Marken') })} />;
}
function MailboxesRow({ current }: AreaRow) {
  const query = useApi<Mailboxes>('local/mailboxes'), brands = useApi<Brands>('local/invoice-profiles');
  return <SettingRow {...at('postfaecher', current)} icon="outbox" title="Postfächer" meta="E-Mail-Adressen zum Verschicken (SMTP)" state={stateOf(query, ({ mailboxes }) => {
    const count = mailboxes.length + (brands.data?.profiles.filter(ownAccess).length ?? 0);
    return mailboxes.some(box => box.smtpStatus?.state === 'failed') ? { text: 'Bitte prüfen', tone: 'bad' } : mailboxes.some(box => !box.passwordConfigured) ? { text: 'Passwort fehlt', tone: 'warn' } : count ? { text: plural(count, 'Postfach', 'Postfächer') } : { text: 'Einrichten', tone: 'warn' };
  })} />;
}
function LimitsRow({ current }: AreaRow) {
  const query = useApi<TurnoverLimit>('tax?year=' + today().slice(0, 4)), tax = query.data;
  return <SettingRow {...at('grenzen', current)} icon="limits" title="Kleinunternehmer-Grenzen" meta={tax ? turnoverText(tax) : 'Umsatz nach § 19 UStG'} state={stateOf(query, data =>
    data.status === 'unconfigured' ? { text: 'Einrichten', tone: 'warn' } : limitStates[data.status].tone === 'bad' ? { text: limitStates[data.status].name, tone: 'bad' } : { text: Math.round(Math.max(0, data.current) / data.limit * 100) + ' % genutzt', ...(data.status === 'near' && { tone: 'warn' as const }) })} />;
}
function BankRow() {
  const query = useRead('local/bank/notes');
  return <SettingRow to="bank" icon="bank" title="Bankkonto" meta="Verbindung, Abruf und automatische Buchung" state={stateOf(query, data => data.connected ? { text: 'Verbunden', tone: 'ok' } : { text: environment.testing ? 'Aus in Test' : 'Nicht verbunden' })} />;
}
function StripeRow({ current }: AreaRow) {
  const query = useApi<StripeStatus>('local/stripe/status'), links = useApi<LinkStatus>('local/stripe/links/status'), waiting = links.data?.payments.filter(item => item.state === 'ready').length ?? 0;
  const check = links.data?.payments.some(item => item.state === 'failed' || item.state === 'review');
  return <SettingRow {...at('stripe', current)} icon="stripe" title={environment.testing ? 'Stripe-Sandbox' : 'Stripe'} meta="Zahlungen übernehmen und Zahlungslinks" state={
    waiting ? { text: plural(waiting, 'Zahlung wartet', 'Zahlungen warten'), tone: 'warn' } : check || links.data?.syncError ? { text: 'Bitte prüfen', tone: 'warn' } : stateOf(query, data => data.configured ? { text: 'Verbunden', tone: 'ok' } : data.pending ? { text: 'Noch zuordnen', tone: 'warn' } : { text: 'Nicht verbunden' })} />;
}
function MailRow() {
  const query = useApi<MailStatus>('local/mail-receipts');
  return <SettingRow to="receipts" icon="mail" title="Gmail-Belege" meta="Belege aus deinem Postfach abholen" state={stateOf(query, data => !data.enabled || !data.passwordStored ? { text: 'Nicht verbunden' } : data.lastError ? { text: 'Bitte prüfen', tone: 'warn' } : { text: data.lastRun ? shortTime(data.lastRun) : 'Verbunden', tone: 'ok' })} />;
}
function ContractsRow({ current }: AreaRow) {
  const query = useApi<ContractStatus>('local/contracts/status');
  return <SettingRow {...at('vertraege', current)} icon="contracts" title="Verträge von der Website" meta="Werden von selbst zu Rechnungsentwürfen" state={stateOf(query, data => !data.enabled ? { text: 'Nicht verbunden' } : data.error ? { text: 'Bitte prüfen', tone: 'warn' } : { text: data.lastSync ? shortTime(data.lastSync.at) : 'Erster Abgleich läuft', tone: 'ok' })} />;
}
function OnlineRow({ current }: AreaRow) {
  const query = useApi<OnlineStatus>('local/online/status');
  return <SettingRow {...at('online', current)} icon="online" title="Online-Abrechnung" meta="Verträge, Anzahlungen und Bestätigungen" state={stateOf(query, data => data.error || data.conflicts.length ? { text: 'Bitte prüfen', tone: 'warn' } : !data.enabled ? { text: 'Nicht verbunden' } : { text: data.lastSync ? shortTime(data.lastSync.at) : 'Verbunden', tone: 'ok' })} />;
}
function AiRow() {
  const query = useApi<AiUsage>('local/ai/usage'), usage = query.data;
  return <SettingRow to="ki" icon="ki" title="KI" meta={usage ? plural(usage.month.calls, 'Aufruf', 'Aufrufe') + ' im ' + monthNames[Number(usage.monthLabel.slice(5, 7)) - 1] : 'Rückfragen, Regeln und Verbrauch'} state={stateOf(query, data => ({ text: usd(data.month.usd) }))} />;
}
function BackupRow({ current }: AreaRow) {
  const query = useApi<FullStatus>('local/status');
  return <SettingRow {...at('sicherung', current)} icon="backup" title="Ablage & Sicherung" meta="Sichern, herunterladen, wiederherstellen" state={stateOf(query, data => {
    const problems = backupProblems(data);
    return problems.length ? { text: 'Bitte prüfen', tone: data.backupError ? 'bad' : 'warn' } : data.lastBackup ? { text: shortTime(data.lastBackup.at), tone: 'ok' } : { text: 'Noch keine', tone: 'warn' };
  })} />;
}
function LiveCopyRow({ current }: AreaRow) {
  const query = useApi<LiveCopyStatus>('local/live-copy');
  return <SettingRow {...at('daten', current)} icon="copy" title="Echte Daten übernehmen" meta="Stand der Buchhaltung hier ausprobieren" state={stateOf(query, data => data.info ? { text: 'Stand ' + shortTime(data.info.sourceAt) } : { text: 'Beispieldaten' })} />;
}
function LookRow({ current }: AreaRow) {
  return <SettingRow {...at('darstellung', current)} icon="look" title="Darstellung" meta="Dunkel, hell oder wie dein Gerät" state={{ text: { dark: 'Dunkel', light: 'Hell', system: 'Wie System' }[useThemeMode()] }} />;
}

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
