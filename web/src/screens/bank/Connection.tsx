// Bankverbindung: Stand und Abruf, einrichten, erneuern, trennen.
import { useState, type ReactNode } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { addDays, date, dateShort, daysBetween, plural, today } from '../../lib/format';
import { Button, Callout, Card, confirm, DateField, Dialog, Field, FileButton, Link, Select, TextField } from '../../ui';
import type { BankState } from './types';

const clock = (at: string | number) => new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
function ago(at: string) {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 6e4);
  return minutes < 1 ? 'gerade eben' : minutes < 60 ? 'vor ' + minutes + ' Min.' : (dayOf(at) === today() ? 'heute' : 'am ' + dateShort(dayOf(at))) + ' um ' + clock(at);
}

export function useFetch() {
  return useAction(() => api<{ fetched: number; autoBooked?: number }>('local/bank/fetch', { body: {} }), {
    success: ({ fetched, autoBooked }) => fetched ? plural(fetched, 'neuer Umsatz', 'neue Umsätze') + (autoBooked ? ', davon ' + autoBooked + ' automatisch erledigt.' : '.') : 'Keine neuen Umsätze.'
  });
}

/** Ein Streifen mit dem Stand des Abrufs. */
export function StatusCard({ state, onManage }: { state: BankState; onManage: () => void }) {
  const fetchNow = useFetch(), busy = state.fetching || fetchNow.busy, session = state.session;
  const accounts = session?.accounts.map(account => account.iban || account.name).join(', ');
  const left = !state.mirrored && session?.validUntil ? daysBetween(today(), session.validUntil.slice(0, 10)) : null;
  return (
    <section className="ko-card bank-status" aria-label="Bankverbindung">
      <div className="bank-status-text"><span><strong>{session?.aspsp?.name || 'Bank'}</strong>{accounts && <span className="ko-muted"> {accounts}</span>}</span>
        <span className="ko-muted" role="status">{busy ? 'Umsätze werden abgerufen. Das kann eine Minute dauern.' : (state.lastFetch ? 'Abgerufen ' + ago(state.lastFetch) : 'Noch nie abgerufen') + (!state.mirrored && state.nextFetch ? ', nächster Abruf ' + state.nextFetch + ' Uhr' : '')}</span>
      </div>
      <div className="bank-status-buttons"><Button busy={busy} onClick={() => void fetchNow.run()}>{busy ? 'Wird abgerufen …' : state.mirrored ? 'Übernehmen' : 'Aktualisieren'}</Button><Button kind="ghost" onClick={onManage}>Verwalten</Button></div>
      {left !== null && left <= 14 && <Callout tone="warn"><p>{left < 0 ? 'Die Freigabe der Bank ist abgelaufen. Neue Umsätze kommen erst nach einer neuen Freigabe.' : left === 0 ? 'Die Freigabe der Bank läuft heute ab.' : 'Die Freigabe der Bank läuft in ' + plural(left, 'Tag', 'Tagen') + ' ab.'}</p><Button onClick={onManage}>Freigabe erneuern</Button></Callout>}
      {state.lastError && <Callout tone="warn">{state.lastError}</Callout>}
      {!state.aiReady && <p className="ko-muted bank-hint">Ohne KI-Schlüssel gibt es nur einfache Vorschläge. <Link to="ki?tab=einstellungen">Schlüssel eintragen</Link></p>}
    </section>
  );
}

function KeyForm({ state }: { state: BankState }) {
  const [appId, setAppId] = useState(state.appId), [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    if (file && file.size > 16384) throw new Error('Das ist keine Schlüsseldatei.');
    return api('local/bank/settings', { body: { appId: appId.trim(), ...(file ? { privateKey: await file.text() } : {}) } });
  }, { success: file ? 'Schlüssel gespeichert.' : 'Gespeichert.', onDone: () => setFile(null) });
  return (
    <form className="stack bank-form" onSubmit={event => { event.preventDefault(); void save.run(); }}>
      <TextField label="Application ID" value={appId} onValue={setAppId} autoComplete="off" spellCheck={false} />
      <div className="actions"><FileButton accept=".pem,.key,application/x-pem-file,text/plain" onFiles={files => setFile(files[0] ?? null)}>{file ? 'Andere Datei wählen' : 'Schlüsseldatei wählen (.pem)'}</FileButton>{file && <span className="bank-file">{file.name}</span>}</div>
      <p className="ko-muted">{state.keyStored ? 'Ein Schlüssel ist sicher gespeichert. Die .pem-Datei kannst du aus dem Downloads-Ordner löschen.' : 'Die Datei, die Enable Banking beim Registrieren heruntergeladen hat. Sie wird im Schlüsselbund gespeichert und nie wieder angezeigt.'}</p>
      <div><Button type="submit" kind={state.keyStored ? 'secondary' : 'primary'} busy={save.busy} disabled={!appId.trim() || (!state.keyStored && !file)}>{state.keyStored ? 'Ersetzen' : 'Speichern'}</Button></div>
    </form>
  );
}

function ConnectForm({ state, action }: { state: BankState; action: string }) {
  const [bank, setBank] = useState(state.session?.aspsp?.name || state.bankName || ''), [psuType, setType] = useState('personal'), [since, setSince] = useState(addDays(today(), -30)), [asked, setAsked] = useState(false), [leaving, setLeaving] = useState(false);
  // Die Bankenliste kommt vom Bankdienst, deshalb erst beim Tippen laden. Ohne Liste geht es auch.
  const names = useApi<{ name: string }[]>('local/bank/aspsps', { enabled: asked && state.keyStored, retry: false, staleTime: Infinity });
  const connect = useAction(() => api<{ url: string }>('local/bank/connect', { body: { aspsp: { name: bank.trim(), country: 'DE' }, psuType, since } }), { onDone: ({ url }) => { setLeaving(true); location.assign(url); } });
  return (
    <form className="stack bank-form" onSubmit={event => { event.preventDefault(); void connect.run(); }}>
      <TextField label="Bank" value={bank} onValue={setBank} onFocus={() => setAsked(true)} list="bank-names" autoComplete="off" />
      <datalist id="bank-names">{names.data?.map(({ name }) => <option key={name} value={name} />)}</datalist>
      <Select label="Zugang" value={psuType} onValue={setType} options={[['personal', 'Online-Banking für Privat- und Geschäftskunden'], ['business', 'Firmenkunden-Portal']]} />
      <DateField label="Umsätze ab" value={since} max={today()} onValue={setSince} />
      <p className="ko-muted bank-text">Du wirst zur Bank weitergeleitet, meldest dich an und bestätigst die Freigabe für 180 Tage. Danach kommst du über {state.redirectUrl} automatisch zu Klarbuch zurück.</p>
      <div><Button type="submit" kind="primary" busy={connect.busy || leaving} disabled={!state.keyStored || !bank.trim()}>{leaving ? 'Weiter zur Bank …' : action}</Button></div>
    </form>
  );
}

function ReturnForm() {
  const [url, setUrl] = useState('');
  const take = useAction(() => api<{ accounts: number }>('local/bank/return', { body: { url: url.trim() } }), { success: ({ accounts }) => 'Verbunden: ' + plural(accounts, 'Konto', 'Konten') + '.', onDone: () => setUrl('') });
  return (
    <form className="stack bank-form" onSubmit={event => { event.preventDefault(); void take.run(); }}>
      <Field label="Nicht zurückgekommen?" hint="Dann kopiere die ganze Adresse aus der Adresszeile des Browsers hierher.">{id => <input id={id} className="ko-input" type="url" inputMode="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…/?state=…&code=…" autoComplete="off" />}</Field>
      <div><Button type="submit" busy={take.busy} disabled={!url.trim()}>Übernehmen</Button></div>
    </form>
  );
}

const Step = ({ number, done, title, children }: { number: number; done: boolean; title: string; children: ReactNode }) => (
  <li className="bank-setup-step"><span className={'bank-mark' + (done ? ' bank-mark-done' : '')} aria-hidden="true">{done ? '✓' : number}</span><div className="stack"><h3>{title}{done && <span className="visually-hidden"> (erledigt)</span>}</h3>{children}</div></li>
);

/** Solange keine Bank verbunden ist. */
export function Setup({ state }: { state: BankState }) {
  const fetchNow = useFetch(), problem = state.lastError && <Callout tone="warn">{state.lastError}</Callout>;
  if (state.bankOff || state.mirrored) return (
    <Card title="Bankkonto"><div className="stack">
      <p className="ko-muted">{state.bankOff ? 'In dieser Testumgebung gibt es keinen Bankabruf und keine echten Bankdaten.' : 'Diese Testumgebung fragt die Bank nicht selbst ab. Sie übernimmt Konten und Umsätze aus der Buchhaltung, sobald diese erreichbar ist. Buchungen hier landen nur in den Testdaten.'}</p>
      {problem}{state.mirrored && <div><Button kind="primary" busy={fetchNow.busy || state.fetching} onClick={() => void fetchNow.run()}>Aus der Buchhaltung übernehmen</Button></div>}
    </div></Card>
  );
  return (
    <Card title="Bankkonto verbinden"><div className="stack">
      <p className="ko-muted">Klarbuch liest die Umsätze deines Geschäftskontos über Enable Banking und macht zu jedem einen Vorschlag: Eingänge zu offenen Rechnungen, Ausgaben mit Kategorie und Anteil.{state.environment === 'test' && ' Du bist in der Testumgebung, Buchungen landen nur in den Testdaten.'}</p>
      {problem}
      <ol className="bank-steps">
        <Step number={1} done={state.keyStored} title="Schlüssel hinterlegen"><KeyForm state={state} /></Step>
        <Step number={2} done={false} title="Mit der Bank verbinden">{state.keyStored ? <ConnectForm state={state} action="Mit Bank verbinden" /> : <p className="ko-muted">Geht, sobald der Schlüssel gespeichert ist.</p>}{state.pending && <ReturnForm />}</Step>
      </ol>
    </div></Card>
  );
}

/** Alles rund um die bestehende Verbindung und den Abruf. */
export function ManageDialog({ state, onClose, onSuggested }: { state: BankState; onClose: () => void; onSuggested: () => void }) {
  const suggest = useAction(() => api('local/bank/suggest', { body: {} }), { success: 'Vorschläge wurden neu erstellt.', onDone: onSuggested });
  const cut = useAction(() => api('local/bank/disconnect', { body: {} }), { success: 'Bank getrennt.', onDone: onClose });
  const askCut = async () => { if (await confirm({ title: 'Verbindung zur Bank trennen?', text: 'Gebuchte Umsätze bleiben erhalten. Für neue Abrufe musst du dich wieder bei der Bank anmelden.', action: 'Bank trennen', danger: true })) void cut.run(); };
  const session = state.session, times = state.schedule.join(', ');
  return (
    <Dialog title="Bankverbindung" onClose={onClose} busy={cut.busy || suggest.busy}>
      {session && <dl className="bank-facts">
        <div><dt>Bank</dt><dd>{session.aspsp?.name || 'Nicht angegeben'}</dd></div>
        {session.accounts.map((account, index) => <div key={index}><dt>Konto</dt><dd>{[account.name, account.iban].filter(Boolean).join(' · ')}</dd></div>)}
        {session.validUntil && <div><dt>Freigabe bis</dt><dd>{date(session.validUntil)}</dd></div>}
      </dl>}
      <p className="ko-muted">{state.mirrored ? 'Diese Testumgebung fragt die Bank nicht selbst ab. Die Umsätze stammen aus der Buchhaltung, dort wird auch die Verbindung verwaltet.' : 'Klarbuch ruft täglich um ' + times + ' Uhr ab und einmal beim Öffnen.'}</p>
      <section className="bank-section"><h3>Vorschläge</h3><p className="ko-muted">Neu erstellen lohnt sich, wenn du Regeln geändert hast. Entschieden wird dabei nichts.</p>
        <div className="actions"><Button busy={suggest.busy} onClick={() => void suggest.run()}>{suggest.busy ? 'Vorschläge werden erstellt …' : 'Vorschläge neu erstellen'}</Button></div>
        <div className="actions"><Link kind="ghost" to="ki?tab=regeln">Gelernte Regeln</Link><Link kind="ghost" to="ki?tab=einstellungen">Automatisch buchen</Link></div></section>
      {!state.mirrored && !state.bankOff && <>
        {state.pending && <section className="bank-section"><ReturnForm /></section>}
        <details className="bank-section"><summary>Freigabe erneuern oder Bank wechseln</summary><ConnectForm state={state} action="Bei der Bank freigeben" /></details>
        <details className="bank-section"><summary>Schlüssel ersetzen</summary><KeyForm state={state} /></details>
        <section className="bank-section"><Button kind="danger" busy={cut.busy} onClick={() => void askCut()}>Bank trennen</Button></section>
      </>}
    </Dialog>
  );
}
