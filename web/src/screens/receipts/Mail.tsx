// Belege aus Gmail: Zustand, Abruf, Einstellungen. Das App-Passwort geht nur hin, der Server gibt es nie zurück.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { dateTime, plural } from '../../lib/format';
import { Button, Callout, Card, Dialog, Loaded, Status, TextField, Toggle } from '../../ui';
import type { MailState } from '../../../../server/receipts/types.ts';

const settingsPath = 'local/mail-receipts/settings', start = () => api('local/mail-receipts/run', { body: {} });

function Setup({ state, onClose }: { state: MailState; onClose: () => void }) {
  const first = !state.passwordStored, [user, setUser] = useState(state.user ?? ''), [folder, setFolder] = useState(state.folder || 'Klarbuch'), [password, setPassword] = useState('');
  const save = useAction(async () => { await api(settingsPath, { body: { user: user.trim(), folder: folder.trim(), enabled: true, ...(password && { password }) } }); await start(); }, { success: 'Gespeichert. Belege werden abgeholt.', onDone: onClose, onError: () => true });
  const dirty = user !== (state.user ?? '') || folder !== (state.folder || 'Klarbuch') || !!password;
  return (
    <Dialog title="Belege aus Gmail" onClose={onClose} busy={save.busy} dirty={dirty} onSubmit={() => void save.run()} footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button type="submit" kind="primary" busy={save.busy}>Speichern und abholen</Button></>}>
      {first && <ol className="steps">
        <li>Lege in Gmail das Label <strong>Klarbuch</strong> an und sortiere Rechnungen dorthin, am einfachsten mit einem Filter.</li>
        <li>Erstelle unter <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a> ein App-Passwort. Dafür muss die Bestätigung in zwei Schritten an sein.</li>
        <li>Trage beides hier ein.</li>
      </ol>}
      {save.error && <Callout tone="bad"><p role="alert">{save.error.message}</p></Callout>}
      <TextField label="Gmail-Adresse" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" required value={user} onValue={setUser} placeholder="name@gmail.com" />
      <TextField label="Label" required value={folder} onValue={setFolder} />
      <TextField label="App-Passwort" type="password" autoComplete="new-password" required={first} value={password} onValue={setPassword} placeholder={first ? '16 Buchstaben' : ''} hint={first ? undefined : 'Gespeichert. Nur ausfüllen, wenn du es ändern willst.'} />
    </Dialog>
  );
}

export function Mail() {
  const client = useQueryClient(), [setup, setSetup] = useState(false), query = useApi<MailState>('local/mail-receipts', { refetchInterval: ({ state }) => state.data?.running ? 3000 : false });
  const change = useAction((body: Partial<MailState>) => api(settingsPath, { body })), run = useAction(start, { success: 'Belege werden abgeholt' });
  const running = !!query.data?.running, before = useRef(running);
  // Abruf fertig: neue Entwürfe und angehängte Belege zeigen.
  useEffect(() => { if (before.current && !running) void client.invalidateQueries(); before.current = running; }, [running, client]);
  return (
    <Card title="Belege aus Gmail" action={query.data?.passwordStored && query.data.user ? <Toggle checked={query.data.enabled} disabled={change.busy} onValue={enabled => void change.run({ enabled })}>Abholen</Toggle> : undefined}>
      <Loaded query={query} lines={2}>{state => {
        if (!state.user || !state.passwordStored) return <div className="stack tight"><p className="ko-muted">Klarbuch kann Rechnungen selbst aus deinem Postfach holen und an die passende Buchung hängen.</p><div className="actions"><Button onClick={() => setSetup(true)}>Gmail einrichten</Button></div></div>;
        const last = state.lastResult, inbox = state.inboxResult;
        return (
          <div className="stack tight">
            <p aria-live="polite">{state.running ? <Status tone="ai">Wird gerade abgeholt …</Status> : state.lastRun ? <>Zuletzt {dateTime(state.lastRun)}{last && <>: {plural(last.mails, 'neue E-Mail', 'neue E-Mails')}, {plural(last.imported, 'Beleg', 'Belege')}{!!last.skipped && ', ' + last.skipped + ' aussortiert'}</>}</> : 'Noch nicht abgeholt.'}</p>
            {state.lastError && <Callout tone="bad"><p>{state.lastError}</p></Callout>}
            <p className="ko-muted">Klarbuch schaut alle {state.everyMinutes >= 120 && state.everyMinutes % 60 === 0 ? state.everyMinutes / 60 + ' Stunden' : state.everyMinutes + ' Minuten'} ins Label „{state.folder}“{state.inbox && ' und in den Posteingang'} von {state.user}.</p>
            <Toggle checked={state.inbox} disabled={change.busy} onValue={on => void change.run({ inbox: on })}>Auch den ganzen Posteingang durchsuchen</Toggle>
            {state.inbox && inbox && <p className="ko-muted">Posteingang zuletzt: {plural(inbox.checked, 'E-Mail', 'E-Mails')} angesehen, {plural(inbox.imported, 'Beleg', 'Belege')} eingelesen{inbox.aiSkipped > 0 && ', ' + inbox.aiSkipped + ' von der KI aussortiert'}.{inbox.postponed && ' Das Tageslimit der KI ist erreicht, der Rest kommt morgen dran.'}</p>}
            {!!last?.skippedList?.length && <details className="fold-plain"><summary>Aussortiert, weil kein Beleg</summary><ul>{last.skippedList.map((item, index) => <li key={index}>{item.subject || '(ohne Betreff)'} · {item.from}{item.reason && ' · ' + item.reason}</li>)}</ul><p className="ko-muted">War doch ein Beleg dabei? Speichere die E-Mail als PDF und lade sie oben hoch.</p></details>}
            <div className="actions"><Button busy={run.busy || state.running} disabled={!state.enabled} onClick={() => void run.run()}>Jetzt abholen</Button><Button kind="ghost" onClick={() => setSetup(true)}>Einstellungen ändern</Button></div>
          </div>
        );
      }}</Loaded>
      {setup && query.data && <Setup state={query.data} onClose={() => setSetup(false)} />}
    </Card>
  );
}
