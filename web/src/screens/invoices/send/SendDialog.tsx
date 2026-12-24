import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, useAction, useApi, useRead } from '../../../api/client';
import type { Invoice, LocalStatus } from '../../../api/types';
import { environment } from '../../../lib/environment';
import { dateTime, euro } from '../../../lib/format';
import { Button, Callout, Dialog, Link, Select, Skeleton, TextArea, TextField, toast, Toggle } from '../../../ui';
import { useBrands } from '../editor/brands';
import { PaperFrame } from '../editor/PaperFrame';
import { invoicePath, isEmail } from '../logic';
import { History } from './History';
import { canConfirmPayment, documentChoices, downloads, mailData, suggestion, type Delivery, type DocumentKind, type Duplicate, type MailPreview } from './mail';
import './send.css';

const address = { type: 'email', inputMode: 'email', autoCapitalize: 'off', autoComplete: 'off', maxLength: 250 } as const;
const testing = environment.testing, mailName = testing ? 'Test-E-Mail' : 'E-Mail';

/**
 * Was nach „Senden“ passiert ist. „checking“: Der Server hat nicht geantwortet, der Versandverlauf wird abgefragt.
 * Einen zweiten Versand gibt es nur über „duplicate“ und den Knopf „Trotzdem erneut senden“.
 */
type Outcome = { step: 'done'; delivery: Delivery } | { step: 'duplicate'; duplicate: Duplicate } | { step: 'checking' } | { step: 'unclear'; found: boolean } | { step: 'refused'; text: string };

const warningOf = (item: Duplicate) => item.state === 'sent'
  ? 'Diese Rechnung ging am ' + dateTime(item.at) + ' schon an ' + item.to + ' raus.'
  : 'Für diese Rechnung läuft schon ein Versand oder sein Ergebnis ist unklar (seit ' + dateTime(item.at) + '). Bitte erst den Versandverlauf prüfen.';

/** Versand einer ausgestellten Rechnung per E-Mail, mit Vorschau und Schutz vor doppeltem Senden. Entwürfe stellen Liste und Einzelansicht vorher aus. */
export function SendDialog({ invoice, onClose, document = 'invoice' }: { invoice: Invoice; onClose: () => void; /** Vorausgewähltes Dokument, z. B. 'receipt' für die Zahlungsbestätigung. Gibt es das nicht, gilt die Rechnung. */ document?: DocumentKind }) {
  const list = useRead('invoices'), listed = list.data?.find(row => row.id === invoice.id);
  // Direkt nach dem Ausstellen kennt die Liste die Nummer vielleicht noch nicht.
  const row = listed?.number ? listed : invoice, data = mailData(row), path = 'local/' + invoicePath(row.id);
  const brandList = useBrands(), history = useApi<{ history: Delivery[] }>(path + '/delivery/history'), status = useApi<LocalStatus & { driveArchive?: { label?: string } }>('local/status');
  const pdf = useApi<{ repairAvailable: boolean; corrected: boolean }>(path + '/pdf-display');

  const brands = brandList.data?.profiles ?? [], choices = documentChoices(row);
  const [wantedKind, setKind] = useState(document), [wantStripe, setStripe] = useState(false);
  const kind = choices.some(([key]) => key === wantedKind) ? wantedKind : choices[0]?.[0] ?? 'invoice', receipt = kind === 'receipt' || kind === 'invoice-receipt';
  const canStripe = row.remaining > 0 && !receipt, stripe = wantStripe && canStripe;
  const links = useApi<{ configured: boolean }>('local/stripe/links/status', { enabled: canStripe });
  const [pickedBrand, setBrand] = useState<string | null>(null), brandId = pickedBrand ?? (data.profileId || brands[0]?.id || ''), brand = brands.find(item => item.id === brandId);
  const [to, setTo] = useState(data.customerEmail ?? ''), [ownTo2, setTo2] = useState<string | null>(null);
  // Zweite Adresse vom letzten Versand an denselben Empfänger, bis das Feld selbst geändert wird.
  const earlier = history.data?.history.find(item => item.mode !== 'payment-confirmation' && item.to?.toLowerCase() === to.trim().toLowerCase()), to2 = ownTo2 ?? earlier?.to2 ?? '';
  // null: Vorschlag von Klarbuch, der mit Dokument, Marke und Zahlungsweg mitzieht. Eigener Text bleibt immer stehen.
  const [ownSubject, setSubject] = useState<string | null>(null), [ownText, setText] = useState<string | null>(null), proposal = suggestion(row, kind, brand, stripe);
  const subject = ownSubject ?? proposal.subject, text = ownText ?? proposal.text;

  const [checked, setChecked] = useState(false), [preview, setPreview] = useState<MailPreview | null>(null), [outcome, setOutcome] = useState<Outcome | null>(null), [problem, setProblem] = useState<string | null>(null);
  const problems = {
    brand: !brand ? 'Bitte eine Marke mit Postfach wählen.' : !brand.passwordConfigured ? 'Dieses Postfach ist noch nicht verbunden.' : null,
    to: isEmail(to.trim()) ? null : 'Bitte eine gültige Empfängeradresse angeben.',
    to2: !to2.trim() || isEmail(to2.trim()) ? null : 'Bitte die zweite Adresse prüfen.',
    subject: subject.trim() ? null : 'Bitte einen Betreff angeben.',
    text: text.trim() ? null : 'Bitte einen Nachrichtentext ergänzen.'
  };
  const shown = checked ? problems : null, body = useRef<HTMLDivElement>(null);
  const top = () => requestAnimationFrame(() => body.current?.closest('.dialog-body')?.scrollTo(0, 0));

  const fail = (error: Error) => { setProblem(error.message); return true; };
  const prepare = useAction(async () => {
    // Holt eine noch fehlende PDF-Kopie nach. Klappt das nicht, zeigt es der Ablagestand unten.
    await api('local/retry-archive', { body: {} }).catch(() => undefined);
    return api<MailPreview>(path + '/delivery/preview', { body: { profileId: brandId, to: to.trim(), to2: to2.trim(), subject, text, mode: stripe ? 'stripe-email' : 'pdf-email', documentKind: kind } });
  }, { onDone: result => { setPreview(result); setOutcome(null); top(); }, onError: fail });

  const openPreview = () => {
    setProblem(null);
    if (!Object.values(problems).some(Boolean)) { void prepare.run(); return; }
    setChecked(true);
    requestAnimationFrame(() => { const field = body.current?.querySelector<HTMLElement>('[aria-invalid=true]'); field?.focus({ preventScroll: true }); field?.scrollIntoView({ block: 'center' }); });
  };

  /** Steht dieser Versand schon im Verlauf? Der Verlauf ist die Wahrheit, wenn die Antwort fehlt. */
  const lookUp = async (token: string) => (await api<{ history: Delivery[] }>(path + '/delivery/history')).history.find(item => item.id === token) ?? null;
  const running = (item: Delivery) => item.state === 'queued' || item.state === 'sending';

  const send = useAction(async (token: string, resend: boolean): Promise<Outcome> => {
    try { return { step: 'done', delivery: await api<Delivery>(path + '/delivery/send', { body: { token, confirm: true, resend } }) }; }
    catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 409 && error.body.duplicate) return { step: 'duplicate', duplicate: error.body.duplicate as Duplicate };
      if (error.status === 0 || error.status >= 500) return { step: 'checking' };
      // Abgelehnt: Läuft oder lief genau dieser Versand schon, zählt sein Ergebnis und nicht die Ablehnung.
      const known = await lookUp(token).catch(() => undefined);
      if (known === undefined) return { step: 'checking' };
      return known ? running(known) ? { step: 'checking' } : { step: 'done', delivery: known } : { step: 'refused', text: error.message };
    }
  }, { onDone: result => { setOutcome(result); top(); } });

  const token = preview?.token, checking = outcome?.step === 'checking';
  useEffect(() => {
    if (!checking || !token) return;
    let stopped = false, tries = 0, timer = 0;
    const ask = async () => {
      const found = await lookUp(token).catch(() => undefined);
      if (stopped) return;
      const done = found && !running(found);
      if (!done && ++tries < 12) { timer = window.setTimeout(() => void ask(), tries < 4 ? 2500 : 6000); return; }
      setOutcome(done ? { step: 'done', delivery: found } : { step: 'unclear', found: !!found }); void history.refetch();
    };
    timer = window.setTimeout(() => void ask(), 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [checking, token]);

  const back = () => { setPreview(null); setOutcome(null); setProblem(null); top(); };
  const busy = prepare.busy || send.busy, sent = outcome?.step === 'done' && outcome.delivery.state === 'sent';
  const title = preview ? outcome ? 'Versand' : mailName + ' prüfen' : 'Rechnung senden';

  // Nach dem Senden steht an der Stelle des Senden-Knopfs immer „Schließen“: Ein hastiger zweiter Druck kann nichts auslösen.
  const footer = outcome ? <>
    {!sent && !checking && <Button disabled={busy} onClick={back}>Angaben ändern</Button>}
    <Button kind="primary" disabled={busy} onClick={onClose}>Schließen</Button>
  </> : preview ? <>
    <Button disabled={busy} onClick={back}>Zurück</Button>
    <Button kind="primary" busy={send.busy} onClick={() => void send.run(preview.token, false)}>{send.busy ? 'Wird gesendet …' : mailName + ' jetzt senden'}</Button>
  </> : <>
    <Button onClick={onClose} disabled={busy}>Abbrechen</Button>
    <Button kind="primary" busy={prepare.busy} disabled={busy || (stripe && links.data?.configured === false)} onClick={openPreview}>{prepare.busy ? 'Wird vorbereitet …' : 'Vorschau öffnen'}</Button>
  </>;

  return (
    <Dialog title={title} onClose={onClose} busy={busy} dirty={!sent && !outcome && (ownSubject !== null || ownText !== null)} wide={!!preview && !outcome} footer={footer}>
      <div className="send-dialog" ref={body}>
        <div className="send-info"><strong>{row.number} · {data.customer}</strong><span className="ko-muted"><span className="num">{euro(row.total)}</span>, {row.remaining > 0 ? <>offen <span className="num">{euro(row.remaining)}</span></> : 'vollständig bezahlt'}</span></div>
        {problem && <div role="alert"><Callout tone="bad"><p>{problem}</p></Callout></div>}

        {!preview && <>
          {pdf.data?.repairAvailable && <RepairPdf path={path} />}
          {pdf.data?.corrected && <p className="ko-muted">Korrigierte PDF-Darstellung. Das ursprüngliche PDF bleibt im Archiv.</p>}
          {choices.length > 1 && <Select label="Dokument" value={kind} onValue={value => setKind(value as DocumentKind)} options={choices} hint={kind === 'balance' ? 'Zeigt Rechnung, erhaltene Zahlungen und den offenen Restbetrag. Es entsteht keine neue Rechnungsnummer.' : undefined} />}
          <div className="actions">{downloads(row, kind).map(item => <a key={item.href} className="ko-btn ko-btn--secondary ko-btn--sm" href={item.href} download={item.file}>{item.name}</a>)}</div>

          {brandList.data === undefined && !brandList.error ? <Skeleton lines={4} /> : <>
            {brandList.error && !brandList.data && <Callout tone="bad"><p>Die Postfächer laden gerade nicht.</p><Button small busy={brandList.isFetching} onClick={() => void brandList.refetch()}>Erneut versuchen</Button></Callout>}
            {brandList.data && !brands.length && <Missing to="marken" action="Marke einrichten">Zum Versenden brauchst du eine Marke mit verbundenem Postfach.</Missing>}
            {!!brands.length && <Select label="Absender" value={brandId} onValue={setBrand} options={[...(brand ? [] : [['', 'Bitte wählen'] as const]), ...brands.map(item => [item.id, item.name] as const)]} hint={brand && 'Von ' + brand.from} error={shown?.brand} />}
            {brand && !brand.passwordConfigured && <Missing to="marken" action="Postfach verbinden">Das Postfach {brand.from} ist noch nicht verbunden. Bis dahin kannst du das PDF herunterladen.</Missing>}
          </>}
          <TextField label="Empfänger" {...address} value={to} onValue={setTo} error={shown?.to} />
          <TextField label="Zweiter Empfänger (optional)" {...address} value={to2} onValue={setTo2} error={shown?.to2} />
          <TextField label="Betreff" maxLength={240} value={subject} onValue={setSubject} error={shown?.subject} />
          <TextArea label="Nachricht" rows={7} maxLength={5000} value={text} onValue={setText} error={shown?.text} hint={ownText !== null ? <button type="button" className="text-button" onClick={() => setText(null)}>Vorschlag wiederherstellen</button> : 'Das Dokument hängt als PDF an.'} />
          {canStripe && <div className="send-stripe">
            <Toggle checked={stripe} onValue={setStripe}>{testing ? 'Stripe-Testzahlungslink mitschicken' : 'Zahlungslink von Stripe mitschicken'}</Toggle>
            {stripe && (links.data?.configured === false
              ? <Missing to="stripe" action="Stripe verbinden">Für Zahlungslinks fehlt noch der {testing ? 'Sandbox-Link-Schlüssel' : 'Live-Link-Schlüssel'} von Stripe.</Missing>
              : <p className="ko-muted">Der Kunde kann {euro(row.remaining)} direkt aus der E-Mail bezahlen.{row.kind !== 'final' && ' Nach der geprüften Zahlung schickt Klarbuch automatisch eine Bestätigung mit der Rechnung an dieselben Adressen.'}</p>)}
          </div>}
          {row.kind === 'final' && !canConfirmPayment(row) && <p className="ko-muted">Eine Zahlungsbestätigung kannst du verschicken, sobald die Schlussrechnung vollständig bezahlt ist.</p>}
          <details className="send-more"><summary>Versandverlauf{history.data?.history.length ? ' (' + history.data.history.length + ')' : ''}</summary>
            <History query={history} />
            {status.data && <p className="ko-muted">{status.data.archiveError ? 'PDF-Archiv: ' + status.data.archiveError : 'PDF lokal archiviert. ' + (status.data.driveArchive?.label ?? '')}</p>}
          </details>
        </>}

        {preview && !outcome && <>
          {send.busy && <SendingNote />}
          {preview.recentDelivery && !send.busy && <Callout tone="warn"><strong>Achtung, schon einmal verschickt</strong><p>{warningOf(preview.recentDelivery)}</p></Callout>}
          <dl className="mail-facts">
            <dt>An</dt><dd>{[preview.to, preview.to2].filter(Boolean).join(', ')}</dd>
            <dt>Von</dt><dd>{preview.from}</dd>
            {preview.bcc && <><dt>Kopie</dt><dd>{preview.bcc}</dd></>}
            <dt>Betreff</dt><dd>{preview.subject}</dd>
            <dt>Anhang</dt><dd>{preview.attachment}</dd>
            <dt>Offen</dt><dd className="num">{euro(preview.remaining)}</dd>
          </dl>
          {preview.automaticConfirmation && <p className="ko-muted">Nach der geprüften {testing ? 'Stripe-Testzahlung' : 'Stripe-Zahlung'} geht automatisch eine Bestätigung mit der Rechnung an diese Adressen. Klarbuch muss dafür laufen.</p>}
          {preview.linkUrl && <PayLink url={preview.linkUrl} />}
          <div className="mail-paper"><PaperFrame html={preview.html} title={'Vorschau der ' + mailName} /></div>
        </>}

        {outcome && <Result outcome={outcome} busy={send.busy} onResend={() => { if (preview) void send.run(preview.token, true); }} onAgain={() => setOutcome({ step: 'checking' })} />}
        {outcome && <details className="send-more" open={!sent}><summary>Versandverlauf</summary><History query={history} /></details>}
      </div>
    </Dialog>
  );
}

const Missing = ({ to, action, children }: { to: string; action: string; children: ReactNode }) => (
  <Callout tone="warn"><p>{children}</p><Link to={'settings?bereich=' + to} kind="secondary" small>{action}</Link></Callout>
);

/** Meldung zum Versand. quiet: Zwischenstand oder Erfolg, sonst liest ein Bildschirmleser sie sofort vor. */
const Note = ({ tone, title, quiet, more, children }: { tone: 'info' | 'warn' | 'bad' | 'ok'; title: ReactNode; quiet?: boolean; more?: ReactNode; children: ReactNode }) => (
  <div role={quiet ? 'status' : 'alert'}><Callout tone={tone}><strong>{title}</strong>{children}</Callout>{more}</div>
);

/** Sofort sichtbar nach dem Druck auf „Senden“. Dauert es länger, sagt sie das. */
function SendingNote() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 12000); return () => clearTimeout(timer); }, []);
  return <Note quiet tone="info" title={'Die ' + mailName + ' wird gerade verschickt.'}><p>{slow ? 'Der Mailserver braucht länger als sonst. Bitte noch kurz warten, es wird nichts doppelt verschickt.' : 'Das dauert meist nur ein paar Sekunden.'}</p></Note>;
}

const Unclear = ({ text, children }: { text: string; children?: ReactNode }) => (
  <Note tone="warn" title="Es ist unklar, ob die E-Mail raus ist"><p>{text} Sieh bitte im Postfach unter „Gesendet“ nach, bevor du noch einmal sendest.</p>{children}</Note>
);

function Result({ outcome, busy, onResend, onAgain }: { outcome: Outcome; busy: boolean; onResend: () => void; onAgain: () => void }) {
  if (busy) return <SendingNote />;
  if (outcome.step === 'checking') return <Note quiet tone="warn" title={<><span className="ko-spinner" aria-hidden="true" /> Klarbuch hat nicht geantwortet</>}><p>Die E-Mail ist vielleicht trotzdem unterwegs. Klarbuch sieht gerade im Versandverlauf nach. Bitte nicht noch einmal senden.</p></Note>;
  if (outcome.step === 'unclear') return <Unclear text={outcome.found ? 'Der Versand ist verzeichnet, aber noch ohne Ergebnis.' : 'Im Versandverlauf steht dazu bisher nichts.'}><Button onClick={onAgain}>Noch einmal nachsehen</Button></Unclear>;
  if (outcome.step === 'refused') return <Note tone="bad" title="Es wurde nichts verschickt"><p>{outcome.text}</p></Note>;
  if (outcome.step === 'duplicate') return <Note tone="warn" title={outcome.duplicate.state === 'sent' ? 'Schon verschickt' : 'Ein Versand läuft schon oder ist unklar'}>
    <p>{warningOf(outcome.duplicate)}</p><p>Es wurde nichts erneut verschickt. Der Kunde bekommt sonst eine zweite E-Mail.</p><Button kind="danger" onClick={onResend}>Trotzdem erneut senden</Button>
  </Note>;
  const { state, to, to2, error, recipientWarning, archiveWarning, backupWarning } = outcome.delivery;
  if (state === 'failed') return <Note tone="bad" title="Die E-Mail wurde nicht verschickt"><p>{error ?? 'Der Mailserver hat sie nicht angenommen.'}</p></Note>;
  if (state !== 'sent') return <Unclear text={error ?? 'Der Mailserver hat kein Ergebnis gemeldet.'} />;
  const warnings = [recipientWarning, archiveWarning, backupWarning].filter(Boolean).map(note => <Callout key={note} tone="warn"><p>{note}</p></Callout>);
  return <Note quiet tone="ok" title={mailName + ' verschickt'} more={warnings}><p>Der Mailserver hat die Nachricht an {[to, to2].filter(Boolean).join(' und ')} angenommen.</p></Note>;
}

function PayLink({ url }: { url: string }) {
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Zahlungslink kopiert.'); }
    catch { field.current?.select(); toast('Der Link ist markiert. Bitte von Hand kopieren.', 'error'); }
  };
  return (
    <div className="pay-link"><input ref={field} className="ko-input" readOnly aria-label={testing ? 'Stripe-Testzahlungslink' : 'Zahlungslink'} value={url} />
      <Button small onClick={() => void copy()}>Link kopieren</Button><a className="ko-btn ko-btn--secondary ko-btn--sm" href={url} target="_blank" rel="noopener noreferrer">{testing ? 'Testzahlung öffnen' : 'Zahlungsseite öffnen'}</a></div>
  );
}

function RepairPdf({ path }: { path: string }) {
  const repair = useAction(() => api(path + '/pdf-display', { body: {} }), { success: 'Logo korrigiert. Das PDF-Original bleibt erhalten.' });
  return <Callout tone="info"><p>Eine korrigierte Darstellung nutzt die gespeicherten Rechnungsdaten. Das Original bleibt erhalten.</p><Button small busy={repair.busy} onClick={() => void repair.run()}>PDF-Darstellung mit Logo korrigieren</Button></Callout>;
}
