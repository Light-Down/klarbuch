// Ein Beleg zum Prüfen: links das Original, rechts die Felder (am Handy untereinander). Danach geht es zum nächsten.
import { useState } from 'react';
import { api, useAction } from '../../api/client';
import { addDays, date, dateShort, euro, today } from '../../lib/format';
import { navigate } from '../../lib/router';
import { Button, Callout, Card, confirm, DateField, Empty, Link, Loaded, MoneyField, Segment, Select, Status, TextField } from '../../ui';
import { FilePreview } from './FilePreview';
import { useBook, useDrafts } from './Inbox';
import { groupDrafts, isForeign, money, statusOf, vendorOf } from './logic';
import type { Draft, PrivateReceipt, ReceiptState } from './types';
import { useDraftForm } from './useDraftForm';
import './receipts.css';

const base = 'local/receipt-ai/', fileOf = (id: string) => '/api/' + base + id + '/file', back = 'receipts';

function useRemove(item: Draft | PrivateReceipt, onDone: () => void, before: () => Promise<unknown> = async () => {}) {
  const action = useAction(async () => { await before(); await api(base + item.id + '/discard', { body: {} }); }, { success: 'Beleg verworfen', onDone });
  const ask = async () => { if (await confirm({ title: 'Beleg verwerfen?', text: `„${vendorOf(item)}“ wird gelöscht. Gebucht wurde noch nichts.`, action: 'Verwerfen', danger: true })) await action.run(); };
  return { ask, run: action.run, busy: action.busy };
}

/** Was an diesem Beleg noch zu klären ist. */
function Hint({ item, twin, apply, discard, busy }: { item: Draft; twin: Draft | undefined; apply: (amount: number, day: string) => void; discard: () => void; busy: boolean }) {
  const { draft, extraction, fx } = item, empty = !((draft?.gross ?? 0) > 0);
  if (twin?.draft) return <Callout tone="warn"><p>Das ist derselbe Kauf wie {twin.extraction?.documentType || 'der Beleg'} vom {date(twin.draft.date)} über {twin.draft.gross ? euro(twin.draft.gross) : money(twin.extraction?.gross ?? 0, twin.extraction?.currency)}. Einer reicht.</p><div className="actions"><Button small busy={busy} onClick={discard}>Diesen verwerfen</Button><Link kind="ghost" small to={'receipts/' + twin.id}>Den anderen ansehen</Link></div></Callout>;
  if (item.error) return <Callout tone="warn"><p>{item.error}</p></Callout>;
  if (empty && fx.length) return <Callout><p>Passende Abbuchung auf dem Konto:</p><div className="actions">{fx.map(hit => <Button key={hit.id} small onClick={() => apply(hit.amount, hit.date)}>{euro(hit.amount)} am {dateShort(hit.date)} übernehmen</Button>)}</div></Callout>;
  if (empty && isForeign(item)) return <Callout><p>{draft!.date > addDays(today(), -20) ? `Der Beleg ist in ${extraction!.currency}. Sobald die Abbuchung auf dem Konto ist, trägt Klarbuch den Euro-Betrag selbst ein. Du kannst ihn auch gleich eintragen.` : `Der Beleg ist in ${extraction!.currency}. Bitte trag den Euro-Betrag vom Kontoauszug ein.`}</p></Callout>;
  if (item.duplicates.length) return <Callout tone="warn">{item.duplicates.map(text => <p key={text}>{text.replace(/^Ähnliche Buchung vorhanden: /, 'Vielleicht schon gebucht: ')}</p>)}</Callout>;
  if (item.waiting) return <Callout><p>Wartet auf die Abbuchung. Sobald sie auf dem Konto ist, bucht Klarbuch und hängt den Beleg an. Du musst nichts tun.</p></Callout>;
  return null;
}

const shares = [['100', '100 %'], ['50', '50 %'], ['20', '20 %'], ['0', 'Privat'], ['x', 'Andere']] as const;
function Share({ value, onValue }: { value: number; onValue: (share: number, now: boolean) => void }) {
  const preset = shares.some(([key]) => key === String(value)), [open, setOpen] = useState(!preset), [text, setText] = useState(String(value));
  return (
    <div className="ko-field full">
      <span className="ko-field__label">Geschäftlicher Anteil</span>
      <Segment label="Geschäftlicher Anteil" value={open ? 'x' : String(value)} onValue={key => { setOpen(key === 'x'); if (key === 'x') setText(String(value)); else onValue(Number(key), true); }} options={shares} />
      {open && <TextField label="Anteil in Prozent" inputMode="numeric" value={text} error={/^\d{1,3}$/.test(text) && Number(text) <= 100 ? null : 'Bitte eine Zahl von 0 bis 100 eingeben.'} onValue={next => { setText(next); if (/^\d{1,3}$/.test(next) && Number(next) <= 100) onValue(Number(next), false); }} />}
    </div>
  );
}

function Editor({ item, twin, categories, onNext }: { item: Draft; twin: Draft | undefined; categories: string[]; onNext: () => void }) {
  const { fields, change, flush, saving, error } = useDraftForm(item), { extraction, origin } = item;
  const book = useBook(booked => { if (booked) onNext(); }), remove = useRemove(item, onNext, flush), [working, setWorking] = useState(false);
  const file = useAction(() => api(base + item.id + '/private', { body: {} }), { success: 'Privat abgelegt, nicht gebucht', onDone: onNext });
  const isPrivate = fields.share === 0, incomplete = !(fields.gross > 0) || !fields.date || !fields.description.trim() || !fields.category, part = Math.round(fields.gross * fields.share / 100);
  // Erst speichern, was noch im Feld steht, dann buchen.
  const finish = async () => { setWorking(true); if (await flush()) await (isPrivate ? file.run() : book.run([item.id])); setWorking(false); };
  const names = [...new Set([...categories, fields.category])].filter(Boolean).map(name => [name, name] as const);
  const missing = [!(fields.gross > 0) && 'Betrag', !fields.date && 'Datum', !fields.description.trim() && 'Beschreibung', !fields.category && 'Kategorie'].filter(Boolean).join(', ');
  return (
    <Card className="review-form">
      <div className="stack">
        <Hint item={item} twin={twin} busy={remove.busy} discard={() => void remove.run()} apply={(gross, day) => change({ gross, note: ('Euro-Betrag vom Kontoumsatz am ' + date(day) + (fields.note ? ' · ' + fields.note : '')).slice(0, 300) }, true)} />
        <form id="review" className="form-grid" onSubmit={event => { event.preventDefault(); if (!incomplete || isPrivate) void finish(); }}>
          <MoneyField label="Betrag (brutto)" value={fields.gross || null} onValue={cent => change({ gross: Math.max(0, cent ?? 0) })} hint={isForeign(item) && extraction?.gross ? 'Auf dem Beleg: ' + money(extraction.gross, extraction.currency) : undefined} />
          <DateField label="Datum" value={fields.date} max={today()} onValue={day => { if (!day || day <= today()) change({ date: day }); }} />
          <TextField label="Beschreibung" fieldClass="full" maxLength={150} value={fields.description} onValue={description => change({ description })} />
          <Select label="Kategorie" fieldClass="full" value={fields.category} onValue={category => change({ category }, true)} options={fields.category ? names : [['', 'Bitte wählen'], ...names]} />
          <Share value={fields.share} onValue={(share, now) => change({ share }, now)} />
          {(fields.type === 'income' || item.draft?.type === 'income') && <div className="ko-field full"><span className="ko-field__label">Art</span><Segment label="Art" value={fields.type} onValue={type => change({ type }, true)} options={[['income', 'Einnahme'], ['expense', 'Ausgabe']]} /></div>}
        </form>
        {fields.share > 0 && fields.share < 100 && fields.gross > 0 && <p className="ko-muted">Gebucht werden {euro(part)}, das sind {fields.share} % von {euro(fields.gross)}.</p>}
        <dl className="facts">
          {fields.vendor && <><dt>Anbieter</dt><dd>{fields.vendor}</dd></>}
          <dt>Beleg</dt><dd>{[extraction?.documentType || 'Beleg', fields.invoiceNumber && 'Nr. ' + fields.invoiceNumber].filter(Boolean).join(' ')}{origin?.kind === 'mail' ? ', aus einer E-Mail' : origin?.kind === 'scan' ? ', gescannt' : ''}</dd>
          {origin?.subject && <><dt>E-Mail</dt><dd>{origin.subject}</dd></>}
          {origin?.comment && <><dt>Dein Kommentar</dt><dd>{origin.comment}</dd></>}
          {extraction?.hints && <><dt>Notiz der KI</dt><dd>{extraction.hints}</dd></>}
        </dl>
      </div>
      <div className="review-actions">
        <p className={'ko-muted save-note' + (error || (missing && !isPrivate) ? '' : ' quiet')} aria-live="polite">{error ? 'Nicht gespeichert' : saving ? 'Speichert …' : missing && !isPrivate ? 'Fehlt noch: ' + missing : 'Änderungen werden gespeichert'}</p>
        <Button kind="ghost" busy={remove.busy} onClick={() => void remove.ask()}>Verwerfen</Button>
        <Button type="submit" form="review" kind={item.waiting && !isPrivate ? 'secondary' : 'primary'} busy={working} disabled={incomplete && !isPrivate}>{isPrivate ? 'Privat ablegen' : item.waiting ? 'Schon jetzt buchen' : part ? 'Buchen · ' + euro(part) : 'Buchen'}</Button>
      </div>
    </Card>
  );
}

function Failed({ item, onNext }: { item: Draft; onNext: () => void }) {
  const retry = useAction(() => api(base + item.id + '/retry', { body: {} })), remove = useRemove(item, onNext);
  return <Card title="Konnte nicht gelesen werden"><div className="stack"><p>{item.error}</p><div className="actions"><Button kind="primary" busy={retry.busy} onClick={() => void retry.run()}>Nochmal versuchen</Button><Button kind="ghost" busy={remove.busy} onClick={() => void remove.ask()}>Verwerfen</Button></div></div></Card>;
}

function Filed({ item }: { item: PrivateReceipt }) {
  const restore = useAction(() => api(base + item.id + '/restore', { body: {} }), { success: 'Zurückgeholt' }), remove = useRemove(item, () => void navigate(back));
  return <Card title="Privat abgelegt"><div className="stack"><p>{item.reason || 'Dieser Beleg ist nicht gebucht.'}</p><div className="actions"><Button kind="primary" busy={restore.busy} onClick={() => void restore.run()}>Zurückholen</Button><Button kind="ghost" busy={remove.busy} onClick={() => void remove.ask()}>Verwerfen</Button></div></div></Card>;
}

function Page({ id, state }: { id: string; state: ReceiptState }) {
  const groups = groupDrafts(state.drafts), item = state.drafts.find(draft => draft.id === id), filed = state.private.find(entry => entry.id === id);
  const open = [...groups.look, ...groups.ready].filter(draft => draft.status !== 'pending'), at = open.findIndex(draft => draft.id === id), next = open[at + 1] ?? (at > 0 ? open[0] : at < 0 ? open[0] : undefined);
  const go = () => void navigate(next ? 'receipts/' + next.id : back, { replace: true, force: true });
  const shown = item ?? filed;
  if (!shown) return <Card><Empty title="Diesen Beleg gibt es hier nicht mehr"><p>Er wurde gebucht, angehängt oder verworfen.</p><Link to={back} kind="secondary">Zu den Belegen</Link></Empty></Card>;
  const twin = item && groups.twins.get(id), status = item && statusOf(item, twin);
  return (
    <>
      <header className="review-head">
        <Link to={back} kind="ghost" small aria-label="Zurück zu den Belegen">Zurück</Link>
        <div><h1>{vendorOf(shown)}</h1>{status && <Status tone={status.tone}>{status.text}</Status>}</div>
        {at >= 0 && open.length > 1 && next && <div className="review-next"><span className="ko-muted">{at + 1} von {open.length}</span><Button small kind="secondary" onClick={go}>Nächster</Button></div>}
      </header>
      {item?.status === 'accepted'
        ? <Card><Empty title="Schon gebucht"><p>Der Beleg hängt jetzt an der Buchung.</p><div className="actions">{item.entryId && <Link to={'entries?id=' + encodeURIComponent(item.entryId)} kind="primary">Buchung ansehen</Link>}<Link to={back} kind="secondary">Zu den Belegen</Link></div></Empty></Card>
        : <div className="review">
          <FilePreview url={fileOf(id)} name={shown.fileName} />
          {!item ? <Filed item={filed!} /> : item.status === 'pending' ? <Card title="Wird gerade gelesen"><p className="ko-muted">Das dauert meist nur ein paar Sekunden. Die Felder erscheinen von selbst.</p></Card> : item.status === 'error' || !item.draft ? <Failed item={item} onNext={go} /> : <Editor item={item} twin={twin} categories={state.categories} onNext={go} />}
        </div>}
    </>
  );
}

export default function Review({ id }: { id: string }) {
  return <Loaded query={useDrafts()} lines={8}>{state => <Page id={id} state={state} />}</Loaded>;
}
