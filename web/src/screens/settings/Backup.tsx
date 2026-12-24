import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError, useAction, useApi } from '../../api/client';
import { date, dateTime, euro, plural } from '../../lib/format';
import { Button, Callout, Card, Checkbox, confirm, FileButton, Loaded, toast } from '../../ui';
import { backupProblems } from './logic';
import type { FullStatus, RestorePreview } from './types';

export default function Backup() {
  const query = useApi<FullStatus>('local/status');
  return <div className="stack"><Loaded query={query} lines={5}>{status => <><Standing status={status} /><Folders status={status} /></>}</Loaded><Download /><Restore /></div>;
}

function Standing({ status }: { status: FullStatus }) {
  const problems = backupProblems(status);
  const backup = useAction(() => api('local/backup', { body: {} }), { success: 'Sicherung angelegt.' }), retry = useAction(() => api('local/retry-archive', { body: {} }), { success: 'Ablage geprüft.' });
  return (
    <Card title="Sicherung">
      <div className="stack">
        <dl className="facts">
          <dt>Letzte Sicherung</dt><dd>{status.lastBackup ? dateTime(status.lastBackup.at) : 'Noch keine'}</dd>
          {status.driveRoot && <><dt>Kopie in Google Drive</dt><dd>{status.driveCopy ? dateTime(status.driveCopy.at) : 'Noch keine'}</dd></>}
          {status.yearArchive && <><dt>Jahresarchiv</dt><dd>{status.yearArchive.due ? 'Für ' + status.yearArchive.due + ' fällig, entsteht in der nächsten Nacht' : status.yearArchive.last ? status.yearArchive.last.year + ', Stand ' + dateTime(status.yearArchive.last.at) : 'Entsteht von selbst am ' + date(status.yearArchive.next)}</dd></>}
        </dl>
        {problems.length > 0
          ? <Callout tone={status.backupError ? 'bad' : 'warn'}><ul className="problem-list">{problems.map(item => <li key={item.title}><strong>{item.title}</strong>{item.text}</li>)}</ul></Callout>
          : status.lastBackup && <Callout tone="ok"><p>Alles gesichert und abgelegt.</p></Callout>}
        {!status.pdfAvailable && <Callout tone="warn"><p>Auf dem Rechner, auf dem Klarbuch läuft, fehlt Google Chrome. Ohne Chrome entstehen keine PDFs.</p></Callout>}
        <div className="actions">
          <Button kind="primary" busy={backup.busy} onClick={() => void backup.run()}>{backup.busy ? 'Wird gesichert …' : 'Jetzt sichern'}</Button>
          {(status.archiveError || (status.driveRoot && !!status.driveArchive?.pending)) && <Button busy={retry.busy} onClick={() => void retry.run()}>Ablage erneut prüfen</Button>}
        </div>
      </div>
    </Card>
  );
}

function Folders({ status }: { status: FullStatus }) {
  const [shown, setShown] = useState<string | null>(null);
  const open = useAction((target: 'archive' | 'backups' | 'drive') => api<{ path?: string }>('local/open', { body: { target } }), { onDone: result => { setShown(result.path ?? null); if (!result.path) toast('Der Ordner ist auf dem Rechner geöffnet, auf dem Klarbuch läuft.'); } });
  return (
    <Card title="Ablage">
      <div className="stack">
        <p>Fertige Rechnungen und Belege liegen zusätzlich als Dateien in Ordnern, sortiert nach Jahr.</p>
        <dl className="facts"><dt>Buchhaltungsordner</dt><dd>{status.archiveRoot}</dd><dt>Google Drive</dt><dd>{status.driveRoot || 'Nicht eingerichtet'}</dd>{status.driveRoot && status.driveArchive?.label && <><dt>PDF-Kopien</dt><dd>{status.driveArchive.label}</dd></>}</dl>
        <div className="actions">
          <Button busy={open.busy} onClick={() => void open.run('archive')}>Buchhaltungsordner öffnen</Button>
          <Button busy={open.busy} onClick={() => void open.run('backups')}>Sicherungen öffnen</Button>
          {status.driveRoot && <Button busy={open.busy} onClick={() => void open.run('drive')}>Drive-Ordner öffnen</Button>}
        </div>
        {shown && <Callout><p>Klarbuch läuft auf einem Server ohne Bildschirm. Der Ordner liegt dort unter:</p><p style={{ overflowWrap: 'anywhere' }}><strong>{shown}</strong></p></Callout>}
        <p className="ko-muted">Klarbuch räumt ältere Sicherungen von selbst auf: Die letzten bleiben alle, danach je eine pro Tag, Woche, Monat und Jahr.</p>
      </div>
    </Card>
  );
}

const Download = () => (
  <Card title="Sicherung herunterladen">
    <div className="stack">
      <p>Eine ZIP-Datei mit allen Daten und Belegen, zum Aufheben oder zum Umzug auf ein anderes Gerät. Zugangsdaten sind nicht enthalten.</p>
      <div className="actions"><a className="ko-btn ko-btn--secondary" href="/api/backup" download>ZIP herunterladen</a></div>
    </div>
  </Card>
);

function Restore() {
  const [preview, setPreview] = useState<RestorePreview | null>(null), [name, setName] = useState(''), [agreed, setAgreed] = useState(false), client = useQueryClient();
  const check = useAction((file: File) => { const form = new FormData(); form.set('file', file); return api<RestorePreview>('local/restore/preview', { body: form }); }, { onDone: setPreview, onError: () => true });
  const restore = useAction((token: string) => api('local/restore/confirm', { body: { token } }), { success: 'Sicherung wiederhergestellt.', onDone: () => { setPreview(null); void client.resetQueries(); } });
  const choose = (file: File) => { setPreview(null); setAgreed(false); setName(file.name); void check.run(file); };
  const start = async () => { if (preview && await confirm({ title: 'Diesen Stand übernehmen?', text: 'Er ersetzt deine aktuellen Daten. Der bisherige Stand wird vorher gesichert und bleibt erhalten.', action: 'Stand übernehmen', danger: true })) void restore.run(preview.token); };
  return (
    <Card title="Wiederherstellen">
      <div className="stack">
        <p>Wähle eine vollständige Klarbuch-Sicherung als ZIP. Klarbuch prüft sie zuerst und zeigt dir, was darin steckt. Dabei ändert sich noch nichts.</p>
        <div className="actions"><FileButton accept=".zip,application/zip" busy={check.busy || restore.busy} onFiles={([file]) => file && choose(file)}>{check.busy ? 'Wird geprüft …' : 'ZIP-Sicherung auswählen'}</FileButton></div>
        {check.error && <Callout tone="bad"><p>{name}: {check.error instanceof ApiError && check.error.status >= 500 ? 'Diese Datei ließ sich nicht als Klarbuch-Sicherung lesen. An deinen Daten wurde nichts geändert.' : check.error.message}</p></Callout>}
        {preview && <>
          <Callout>
            <p><strong>Sicherung vom {dateTime(preview.created)}</strong></p>
            <p>{[plural(preview.entries, 'Buchung', 'Buchungen'), plural(preview.invoices, 'Rechnung', 'Rechnungen'), plural(preview.payments, 'Zahlung', 'Zahlungen'), plural(preview.files, 'Originalbeleg', 'Originalbelege')].join(', ')}.</p>
            <p>Betriebliche Einnahmen {euro(preview.income)}, Ausgaben {euro(preview.expense)}.</p>
            <p>{preview.native ? 'Mit archivierten Dokumenten.' : 'Datenexport ohne Rechnungs-PDFs. Klarbuch erzeugt sie nach der Übernahme.'}</p>
          </Callout>
          <Checkbox checked={agreed} onValue={setAgreed}>Ich habe Datum und Zahlen geprüft und möchte diesen Stand übernehmen.</Checkbox>
          <div className="actions"><Button kind="danger" disabled={!agreed} busy={restore.busy} onClick={() => void start()}>{restore.busy ? 'Wird übernommen …' : 'Geprüften Stand übernehmen'}</Button><Button disabled={restore.busy} onClick={() => setPreview(null)}>Abbrechen</Button></div>
        </>}
      </div>
    </Card>
  );
}
