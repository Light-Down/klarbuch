// Rückfragen der KI zu Bankumsätzen und das Protokoll dessen, was sie selbst gebucht hat.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { dateTime, euro, month as monthName, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Card, Dialog, Empty, Field, Link, Loaded, Segment, Select, Status, TextField, type Tone } from '../../ui';
import { parseShare, shareOf } from './numbers';
import type { Decision, Note, NoteKind, Notes } from './types';

const kinds: Record<NoteKind, readonly [name: string, tone: Tone]> = { frage: ['Frage an dich', 'warn'], gebucht: ['Automatisch gebucht', 'ok'], plan: ['Abruf', 'neutral'] };
const filters = ['offen', 'gebucht', 'plan', 'alles'] as const;
type Filter = typeof filters[number];
const step = 50;

function BookDialog({ note, categories, onClose }: { note: Note; categories: Notes['categories']; onClose: () => void }) {
  const amount = note.txAmount ?? 0, income = amount > 0, list = categories[income ? 'income' : 'expense'], suggestion = note.txSuggestion;
  const [description, setDescription] = useState((suggestion?.description || note.txParty || '').slice(0, 150));
  const [category, setCategory] = useState(suggestion && list.includes(suggestion.category) ? suggestion.category : list[0] ?? '');
  const [shareText, setShare] = useState(String(suggestion?.share || 100)), [touched, setTouched] = useState(false);
  const share = income ? 100 : parseShare(shareText);
  const book = useAction((decision: Decision) => api('local/bank/notes/' + note.id + '/decide', { body: { decision } }), { success: income ? 'Als Einnahme gebucht.' : 'Gebucht.', onDone: onClose });
  const submit = () => { setTouched(true); if (description.trim() && share) void book.run({ kind: income ? 'income' : 'expense', description: description.trim(), category, share }); };
  return (
    <Dialog title={income ? 'Als Einnahme buchen' : 'Geschäftlich buchen'} onClose={onClose} onSubmit={submit} busy={book.busy}
      footer={<><Button onClick={onClose} disabled={book.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={book.busy}>{share ? euro(shareOf(amount, share)) + ' buchen' : 'Buchen'}</Button></>}>
      <p className="ko-muted">{note.txParty || 'Unbekannt'}: <span className="num">{euro(amount)}</span></p>
      <TextField label="Beschreibung" maxLength={150} value={description} onValue={setDescription} error={touched && !description.trim() ? 'Bitte eine Beschreibung eintragen.' : null} />
      <Select label="Kategorie" value={category} onValue={setCategory} options={list.map(name => [name, name] as const)} />
      {!income && (
        <>
          <Field label="Geschäftlicher Anteil" error={share ? null : 'Bitte ganze Prozent von 1 bis 100 eintragen.'} hint="Bei gemischten Kosten wie Internet oder Handy nur den geschäftlichen Teil.">{id =>
            <span className="ko-input-wrap"><input id={id} className="ko-input ko-input--amount" inputMode="numeric" autoComplete="off" value={shareText} onChange={event => setShare(event.target.value)} /><span className="ko-input__suffix">%</span></span>}
          </Field>
          <div className="actions" role="group" aria-label="Häufige Anteile">{[100, 50, 20].map(value => <Button key={value} small aria-pressed={share === value} onClick={() => setShare(String(value))}>{value} %</Button>)}</div>
        </>
      )}
    </Dialog>
  );
}

function NoteItem({ note, onBook }: { note: Note; onBook: () => void }) {
  const [kind, tone] = kinds[note.kind] ?? [note.kind, 'neutral'], undecided = Boolean(note.txId) && note.txStatus === 'open';
  const sort = useAction(() => api('local/bank/notes/' + note.id + '/decide', { body: { decision: { kind: 'private', reason: 'Privat (aus der KI-Liste)' } satisfies Decision } }), { success: 'Als privat aussortiert. Unter Bankkonto kannst du den Umsatz wieder öffnen.' });
  const mark = useAction((status: 'done' | 'open') => api('local/bank/notes/' + note.id + '/' + status, { method: 'POST', body: {} }), { success: note.status === 'open' ? 'Frage erledigt.' : 'Frage ist wieder offen.' });
  const busy = sort.busy || mark.busy;
  return (
    <li className="ki-note">
      <div className="ki-note-meta"><Status tone={note.kind === 'frage' && note.status !== 'open' ? 'neutral' : tone}>{kind}</Status><time dateTime={note.created}>{dateTime(note.created)}</time>
        {note.txStatus === 'ignored' && <Status>Aussortiert</Status>}{note.txStatus === 'booked' && note.kind === 'frage' && <Status tone="ok">Gebucht</Status>}</div>
      <h3>{note.title}</h3>
      <p>{note.text}</p>
      {(note.txId || note.kind === 'frage') && (
        <div className="actions">
          {undecided && <><Button kind="primary" small disabled={busy} onClick={onBook}>{(note.txAmount ?? 0) > 0 ? 'Als Einnahme buchen' : 'Geschäftlich buchen'}</Button><Button small busy={sort.busy} disabled={busy} onClick={() => void sort.run()}>Privat</Button></>}
          {note.txId && <Link kind="ghost" small to={'bank?id=' + encodeURIComponent(note.txId)}>Zum Umsatz</Link>}
          {note.kind === 'frage' && (note.status === 'open'
            ? <Button kind={undecided ? 'ghost' : 'primary'} small busy={mark.busy} disabled={busy} onClick={() => void mark.run('done')}>{undecided ? 'Nur Frage erledigen' : 'Erledigt'}</Button>
            : <Button kind="ghost" small busy={mark.busy} disabled={busy} onClick={() => void mark.run('open')}>Wieder offen</Button>)}
        </div>
      )}
    </li>
  );
}

function BankState({ data }: { data: Notes }) {
  return (
    <Card title="Bankkonto">
      <div className="ki-facts">
        {data.mirrored ? <p>In dieser Testumgebung frage ich die Bank nicht selbst ab. Die Umsätze übernehme ich aus der Buchhaltung.</p>
          : data.connected ? <p>Ich schaue täglich um {data.schedule.join(', ')} Uhr nach. {data.nextFetch && <>Nächster Abruf: <strong>{data.nextFetch} Uhr</strong>{data.lastFetch && ', zuletzt ' + dateTime(data.lastFetch)}.</>}</p>
            : <p>Das Bankkonto ist noch nicht verbunden.</p>}
        <p>{data.autoBook ? 'Eindeutige Rechnungszahlungen buche ich selbst.' : 'Automatisches Buchen von Rechnungszahlungen ist aus.'} <Link to="ki?tab=einstellungen">Ändern</Link></p>
        <Link kind="secondary" to="bank">{data.waiting ? 'Bankkonto öffnen (' + data.waiting + ' zu prüfen)' : 'Bankkonto öffnen'}</Link>
      </div>
    </Card>
  );
}

function MonthCheckLink() {
  const current = today().slice(0, 7);
  return (
    <Card title="Monats-Check">
      <div className="ki-facts">
        <p>Fehlende Belege, doppelte Buchungen und offene Posten für einen Monat prüfen lassen.</p>
        <Link kind="secondary" to={'month?monat=' + current}>{monthName(current)} prüfen</Link>
      </div>
    </Card>
  );
}

export function NotesTab({ query }: { query: URLSearchParams }) {
  const notes = useApi<Notes>('local/bank/notes'), wanted = query.get('zeigen'), filter: Filter = filters.find(item => item === wanted) ?? 'offen';
  const [limit, setLimit] = useState(step), [booking, setBooking] = useState<string | null>(null);
  return (
    <Loaded query={notes} lines={6}>{data => {
      const list = data.notes.filter(note => filter === 'alles' || (filter === 'offen' ? note.status === 'open' : note.kind === filter));
      const chosen = data.notes.find(note => note.id === booking && note.txStatus === 'open');
      return (
        <div className="ki-columns">
          <div className="stack">
            {!data.aiReady && <Callout tone="warn"><p>Ohne Claude-Schlüssel kann ich nur einfache Regeln anwenden.</p><Link kind="secondary" small to="ki?tab=einstellungen">Schlüssel eintragen</Link></Callout>}
            <Segment<Filter> label="Notizen anzeigen" value={filter} onValue={value => { setLimit(step); setQuery({ zeigen: value === 'offen' ? null : value }); }}
              options={[['offen', <>Offen <span className="ko-count">{data.open}</span></>], ['gebucht', 'Automatisch gebucht'], ['plan', 'Abrufe'], ['alles', 'Alles']]} />
            {list.length > 0 ? (
              <Card flush><ul className="ki-notes">{list.slice(0, limit).map(note => <NoteItem key={note.id} note={note} onBook={() => setBooking(note.id)} />)}</ul></Card>
            ) : (
              <Card>{filter === 'offen'
                ? data.open > 0 ? <Empty title="Nur noch ältere Fragen offen"><p>Sie stehen nicht mehr in dieser Liste. Die Umsätze dazu findest du unter Bankkonto.</p></Empty> : <Empty title="Keine offenen Fragen"><p>Alles klar. Wenn mir etwas unklar ist, schreibe ich es hier auf.</p></Empty>
                : <Empty title="Noch nichts hier"><p>Nach dem nächsten Abruf schreibe ich auf, was passiert ist.</p></Empty>}</Card>
            )}
            {list.length > limit && <Button onClick={() => setLimit(limit + step)}>Mehr anzeigen ({list.length - limit})</Button>}
          </div>
          <div className="stack"><BankState data={data} /><MonthCheckLink /></div>
          {chosen && <BookDialog key={chosen.id} note={chosen} categories={data.categories} onClose={() => setBooking(null)} />}
        </div>
      );
    }}</Loaded>
  );
}
