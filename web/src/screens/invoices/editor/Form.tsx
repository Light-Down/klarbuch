import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, invoiceData, useAction, useRead } from '../../../api/client';
import type { Invoice } from '../../../api/types';
import { addDays, date, daysBetween, euro } from '../../../lib/format';
import { navigate, setQuery, usePath } from '../../../lib/router';
import { Button, Callout, Card, Checkbox, confirm, DateField, Link, MoneyField, PageHead, Segment, TextArea, TextField, toast, Toggle, useLeaveGuard, useWide } from '../../../ui';
import { useBrands, type InvoiceKind } from './brands';
import { emailField, focusProblem } from '../parts';
import { invoicePath } from '../logic';
import { planParts } from './calc';
import { CustomerPicker } from './CustomerPicker';
import { advanceChoices, changeDate, changeParts, changeSetup, isBlank, maxLines, newLine, paymentTerms, problemsOf, sumsOf, toData, toDraft, type Draft, type StoredData } from './draft';
import { Lines } from './Lines';
import { PackageDialog } from './PackageDialog';
import { Preview } from './Preview';

/** Vergleichbarer Inhalt: Die Zeilenschlüssel sagen nichts über Änderungen aus. */
const fingerprint = (draft: Draft) => JSON.stringify({ ...draft, lines: draft.lines.map(line => ({ ...line, key: '' })) });

export function Form({ title, invoice, initial, notice }: { title: string; /** Gespeicherter Entwurf, null bei einer neuen Rechnung. */ invoice: Invoice | null; initial: Draft; notice?: string | null }) {
  const [draft, setDraft] = useState(initial), [saved, setSaved] = useState(() => fingerprint(initial));
  // Fassung, auf der diese Eingaben aufbauen. Der Server lehnt das Speichern ab, wenn es inzwischen eine neuere gibt.
  const [version, setVersion] = useState(invoice?.version), [checked, setChecked] = useState(false), [packages, setPackages] = useState(false), [failure, setFailure] = useState<string | null>(null), [planId] = useState(() => crypto.randomUUID());
  const invoices = useRead('invoices'), brandList = useBrands(), brands = brandList.data?.profiles ?? [], brand = brands.find(item => item.id === draft.profileId);
  const { query } = usePath(), wide = useWide(1160), showPreview = !wide && query.get('ansicht') === 'vorschau', form = useRef<HTMLDivElement>(null);
  const dirty = fingerprint(draft) !== saved, rows = invoices.data ?? [];
  const sums = sumsOf(draft, rows), problems = problemsOf(draft, sums), shown = checked ? problems : {}, missing = Object.values(problems);
  const set = useCallback((part: Partial<Draft>) => setDraft(before => ({ ...before, ...part })), []);
  /** Wert, Änderung und Fehler eines Textfelds. */
  const text = (key: 'customer' | 'customerEmail' | 'customerAddress' | 'date' | 'serviceDate' | 'dueDate' | 'intro' | 'note') => ({ value: draft[key], onValue: (value: string) => set({ [key]: value }), error: shown[key] });
  useLeaveGuard(dirty);
  const content = toData(draft), split = draft.parts > 1 && !missing.length ? planParts(content as Required<typeof content>, draft.parts, planId) : null;

  const newer = !!invoice && version !== undefined && invoice.version > version;
  const takeNewer = () => {
    if (!invoice) return;
    const fresh = toDraft(invoiceData(invoice) as StoredData, invoice.kind as InvoiceKind, draft.sender, true);
    setDraft(fresh); setSaved(fingerprint(fresh)); setVersion(invoice.version); setFailure(null); setChecked(false);
  };
  const save = useAction((base: number | undefined) => draft.parts > 1 ? api<Invoice[]>('invoices/plan', { body: { id: planId, data: content, count: draft.parts } }).then(rows => rows[0]!)
    : api<Invoice>('invoices', { body: { ...(invoice && { id: invoice.id, version: base }), data: content, kind: draft.kind } }), {
    success: draft.parts > 1 ? draft.parts + ' Teilrechnungen geplant.' : 'Entwurf gespeichert.',
    onDone: row => { void navigate(invoicePath(row.id), { replace: true, force: true }); scrollTo(0, 0); },
    onError: error => {
      const lost = error instanceof ApiError && error.status === 0;
      setFailure(lost && !invoice ? 'Klarbuch hat nicht geantwortet. Vielleicht ist trotzdem schon gespeichert: Sieh bitte erst in der Rechnungsliste nach, bevor du noch einmal speicherst.'
        : lost ? 'Klarbuch ist gerade nicht erreichbar. Deine Eingaben stehen noch hier, versuche es gleich noch einmal.' : error.message);
      return true;
    }
  });
  // Woanders geändert und hier noch nichts getippt: still den neuen Stand zeigen.
  useEffect(() => { if (newer && !dirty && !save.busy) takeNewer(); });

  const trySave = async (base = version) => {
    setFailure(null);
    if (missing.length) {
      setChecked(true);
      if (showPreview) setQuery({ ansicht: null });
      toast(missing.length === 1 ? missing[0]! : 'Bitte noch ' + missing.length + ' Angaben prüfen.', 'error');
      focusProblem(form.current, '[aria-invalid=true], .form-problem');
      return;
    }
    await save.run(base);
  };
  const overwrite = async () => {
    if (invoice && await confirm({ title: 'Deine Fassung speichern?', text: 'Die Änderungen aus der anderen Sitzung gehen dabei verloren.', action: 'Meine Fassung speichern', danger: true })) { setVersion(invoice.version); await trySave(invoice.version); }
  };
  const latest = useRef(trySave); latest.current = trySave;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !document.querySelector('dialog[open]')) { event.preventDefault(); void latest.current(); } };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const basis = draft.kind === 'advance' && !draft.plainAdvance, conflict = newer && dirty && !save.busy;
  const ready = !!draft.customer.trim() && draft.lines.some(line => line.description.trim());
  const preview = (wide || showPreview) && <Preview data={split?.[0] ?? content} kind={draft.kind} ready={ready && !missing.length} hint={ready ? missing[0] : undefined} />;
  return (
    <div className="invoice-editor">
      <PageHead title={title} lead={invoice ? undefined : 'Der Entwurf bekommt erst beim Ausstellen eine Rechnungsnummer.'} />
      <Steps />
      {!wide && <Segment label="Ansicht" value={showPreview ? 'vorschau' : 'formular'} onValue={view => { setQuery({ ansicht: view === 'vorschau' ? view : null }); scrollTo(0, 0); }} options={[['formular', 'Bearbeiten'], ['vorschau', 'Vorschau']]} />}
      {notice && <Callout tone="warn"><p>{notice}</p></Callout>}
      {conflict && <div role="alert"><Callout tone="warn"><strong>Dieser Entwurf wurde inzwischen an anderer Stelle geändert.</strong><p>Du kannst den neuen Stand laden oder deine Fassung behalten. Es wurde noch nichts überschrieben.</p><div className="actions">
        <Button onClick={async () => { if (await confirm({ title: 'Neuen Stand laden?', text: 'Deine ungespeicherten Eingaben gehen dabei verloren.', action: 'Neuen Stand laden', danger: true })) takeNewer(); }}>Neuen Stand laden</Button>
        <Button onClick={() => void overwrite()}>Meine Fassung speichern</Button>
      </div></Callout></div>}
      {failure && !conflict && <div role="alert"><Callout tone="bad"><p>{failure}</p></Callout></div>}
      <div className="editor-columns">
        <div className="stack" ref={form} hidden={showPreview}>
          <Part title="Kunde">
            <CustomerPicker onPick={customer => set({ customer: customer.name, ...(customer.address && { customerAddress: customer.address }), ...(customer.email && { customerEmail: customer.email }) })} />
            <div className="form-grid">
              <TextField label="Empfänger oder Unternehmen" maxLength={500} autoComplete="off" {...text('customer')} />
              <TextField label="E-Mail (optional)" {...emailField} maxLength={254} placeholder="kunde@beispiel.de" {...text('customerEmail')} />
              <TextArea label="Anschrift" fieldClass="full" rows={2} maxLength={500} placeholder={'Straße, Hausnummer\nPLZ und Ort'} hint={draft.customerAddress.trim() ? undefined : 'Zum Ausstellen brauchst du die Anschrift.'} {...text('customerAddress')} />
            </div>
          </Part>

          <Part title="Was wird abgerechnet?">
            <Segment label="Rechnungsart" value={draft.kind} onValue={kind => { if (kind !== draft.kind) setDraft(changeSetup(draft, { kind }, brands)); }} options={[['standard', 'Rechnung'], ['advance', 'Anzahlung'], ['final', 'Schlussrechnung']]} />
            <BrandChoice draft={draft} query={brandList} onPick={profileId => setDraft(changeSetup(draft, { profileId }, brands))} />
          </Part>

          <Part title={basis ? 'Leistungen des ganzen Auftrags' : 'Leistungen'}>
            <Lines lines={draft.lines} onLines={lines => set({ lines })} problems={shown} brand={brand} onPackages={() => setPackages(true)} />
            {draft.kind === 'advance' && <AdvanceFields draft={draft} order={sums.order} amount={sums.advance} problems={shown} onDraft={set} />}
            {draft.kind === 'final' && <AdvanceList draft={draft} invoices={rows} loading={invoices.isPending} ownId={invoice?.id ?? null} problem={shown.advanceIds} onDraft={set} />}
            <div className="ko-totals" aria-live="polite">
              {basis && <Sum name="Auftragspreis" value={euro(sums.order)} />}
              {sums.credited > 0 && <><Sum name="Gesamtbetrag" value={euro(sums.total)} /><Sum name="Bezahlte Anzahlung" value={euro(-sums.credited)} /></>}
              <Sum grand name={sumName(draft, sums.credited)} value={basis && sums.advance === null ? 'noch offen' : euro(sums.remaining)} />
            </div>
            {shown.total && <p className="ko-field__error form-problem" tabIndex={-1} role="alert">{shown.total}</p>}
            <p className="ko-muted small-print">Keine Umsatzsteuer gemäß § 19 UStG. Preise und Gesamtbetrag in Euro.</p>
          </Part>

          <Part title="Termine">
            {!invoice && draft.kind === 'standard' && <Choices label="Bezahlt wird" value={draft.parts} options={[[1, 'auf einmal'], ...[2, 3, 4, 6, 12].map(count => [count, 'in ' + count + ' Rechnungen'] as const)]} onPick={parts => setDraft(changeParts(draft, parts))} />}
            <div className="form-grid date-grid">
              <DateField label={draft.parts > 1 ? 'Erste Rechnung am' : 'Rechnungsdatum'} {...text('date')} onValue={date => setDraft(changeDate(draft, date))} />
              <DateField label="Leistungsdatum" hint="Zum Beispiel der Shootingtag" {...text('serviceDate')} />
              <DateField label="Fällig am" {...text('dueDate')} />
            </div>
            <Choices label="Zahlbar innerhalb" value={draft.date && draft.dueDate ? daysBetween(draft.date, draft.dueDate) : null} disabled={!draft.date} options={paymentTerms.map(days => [days, days ? days + ' Tage' : 'Sofort'] as const)} onPick={days => set({ dueDate: addDays(draft.date, days) })} />
            {draft.parts > 1 && <div className="advance-box" aria-live="polite">
              <strong>Zahlungsplan: jeden Monat eine Rechnung</strong>
              {split ? <ol className="plan-parts">{split.map(part => <li key={part.date}><span className="num">{date(part.date)}</span><span className="num">{euro(part.items[0]!.price)}</span></li>)}</ol> : <p className="ko-muted">Die Beträge erscheinen, sobald Kunde und Leistung eingetragen sind.</p>}
              <p className="ko-muted">Klarbuch legt alle als Entwurf an und meldet sich am jeweiligen Tag. Ausstellen und senden machst du selbst.</p>
            </div>}
          </Part>

          <details className="ko-card card-box more-card">
            <summary><strong>Texte und Absender</strong><span className="ko-muted">{draft.intro.trim() || draft.note.trim() ? 'Einleitung und Abschlusstext anpassen' : 'Optional'}</span></summary>
            <div className="stack stack-tight">
              <TextArea label="Einleitung auf der Rechnung (optional)" rows={3} maxLength={1500} placeholder="Ein kurzer Dank und der Anlass der Rechnung" {...text('intro')} />
              <TextArea label="Abschlusstext auf der Rechnung (optional)" rows={3} maxLength={1500} placeholder="Bei Fragen zu deiner Rechnung bin ich gern für dich da." {...text('note')} />
              <SenderFields draft={draft} branded={!!draft.profileId} onDraft={set} />
            </div>
          </details>
        </div>
        {preview}
      </div>

      <div className="save-bar">
        <div className="save-sum"><span className="ko-muted">{sumName(draft, sums.credited)}</span><strong className="num">{euro(sums.remaining)}</strong></div>
        <Button className="save-cancel" onClick={() => void navigate(invoice ? invoicePath(invoice.id) : 'invoices')}>Abbrechen</Button>
        <Button kind="primary" busy={save.busy} onClick={() => void trySave()}>{save.busy ? 'Wird gespeichert …' : draft.parts > 1 ? draft.parts + ' Entwürfe speichern' : 'Entwurf speichern'}</Button>
      </div>

      {packages && brand && <PackageDialog brand={brand} onClose={() => setPackages(false)} onPick={product => {
        const line = newLine({ description: product.description, quantity: 1, unit: product.unit, price: product.price }), at = draft.lines.findIndex(isBlank);
        if (at < 0 && draft.lines.length >= maxLines) { toast('Maximal 50 Positionen pro Rechnung.', 'error'); return; }
        set({ lines: at < 0 ? [...draft.lines, line] : draft.lines.map((old, index) => index === at ? line : old) });
        setPackages(false); toast(product.name + ' in den Entwurf übernommen.');
      }} />}
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <Card title={title}><div className="stack stack-tight">{children}</div></Card>;
const Sum = ({ name, value, grand }: { name: string; value: string; grand?: boolean }) => <div className={grand ? 'grand' : undefined}><span>{name}</span><span className="num">{value}</span></div>;
const sumName = (draft: Draft, credited: number) => draft.kind === 'advance' ? 'Anzahlung' : credited > 0 ? 'Restbetrag' : 'Gesamtbetrag';

const Steps = () => (
  <ol className="ko-stepper editor-steps" aria-label="Weg der Rechnung">{['Entwurf', 'Ausgestellt', 'Versendet', 'Bezahlt'].map((name, index) => <li key={name} className={index ? undefined : 'current'} aria-current={index ? undefined : 'step'}><span className="dot" aria-hidden="true">{index + 1}</span><span className="step-name">{name}</span></li>)}</ol>
);

/** Wenige Möglichkeiten zum Antippen, brechen am Handy um. */
function Choices<T extends string | number>({ label, value, options, onPick, disabled }: { label: string; value: T | null; options: readonly (readonly [T, ReactNode])[]; onPick: (value: T) => void; disabled?: boolean }) {
  return <div className="choice-field" role="group" aria-label={label}><span className="ko-field__label">{label}</span><div className="choices">{options.map(([key, name]) => <button key={key} type="button" className="ko-tag choice" aria-pressed={key === value} disabled={disabled} onClick={() => onPick(key)}>{name}</button>)}</div></div>;
}

function BrandChoice({ draft, query, onPick }: { draft: Draft; query: ReturnType<typeof useBrands>; onPick: (id: string) => void }) {
  const brands = query.data?.profiles ?? [], brand = brands.find(item => item.id === draft.profileId);
  if (!query.data) return query.error ? <Callout tone="warn"><p>Deine Marken laden gerade nicht. {draft.profileId && 'Die gewählte Marke bleibt erhalten.'}</p><Button small busy={query.isFetching} onClick={() => void query.refetch()}>Erneut versuchen</Button></Callout> : null;
  if (!brands.length) return <p className="ko-muted">Die Rechnung nutzt deine zentralen Absenderdaten. <Link to="settings?bereich=marken">Marke mit Logo anlegen</Link></p>;
  return (
    <div className="stack stack-tight">
      <Choices label="Marke" value={draft.profileId} options={[...brands.map(item => [item.id, item.name] as const), ['', 'Ohne Marke'] as const]} onPick={onPick} />
      {draft.profileId && !brand && <p className="ko-field__error">Die gewählte Marke gibt es nicht mehr. Bitte eine andere wählen.</p>}
      {brand && <div className="brand-note">
        {brand.logo && <span className="brand-logo"><img src={brand.logo} alt={'Logo ' + brand.name} /></span>}
        <p className="ko-muted">{brand.logo ? 'Logo, Name und Farbe der Marke kommen auf die Rechnung.' : 'Für diese Marke ist noch kein Logo hinterlegt.'} Absender sind deine zentralen Unternehmensdaten.</p>
      </div>}
    </div>
  );
}

function AdvanceFields({ draft, order, amount, problems, onDraft }: { draft: Draft; order: number; amount: number | null; problems: Record<string, string>; onDraft: (part: Partial<Draft>) => void }) {
  const { advance } = draft, set = (part: Partial<Draft['advance']>) => onDraft({ advance: { ...advance, ...part } });
  return (
    <div className="advance-box">
      <strong>Anzahlung aus dem ganzen Auftrag</strong>
      <p className="ko-muted">{draft.plainAdvance ? 'Dieser ältere Entwurf enthält nur den Anzahlungsbetrag. Mit Auftragsgrundlage kann Klarbuch die Schlussrechnung später selbst füllen.' : 'Die Leistungen oben sind der gesamte Auftrag. In Rechnung gestellt wird nur der gewählte Betrag.'}</p>
      {draft.plainAdvance ? <Toggle checked={false} onValue={() => onDraft({ plainAdvance: false })}>Auftragsgrundlage ergänzen</Toggle> : <>
        <Segment label="Berechnung" value={advance.mode} onValue={mode => set({ mode })} options={[['euro', 'Eurobetrag'], ['percent', 'Prozent']]} />
        {advance.mode === 'euro'
          ? <MoneyField label="Anzahlung in Euro" value={advance.euro} onValue={euro => set({ euro })} error={problems.advance} hint={'Auftragspreis: ' + euro(order)} />
          : <TextField label="Anzahlung in Prozent" inputMode="decimal" autoComplete="off" placeholder="z. B. 30" value={advance.percent} onValue={percent => set({ percent })} error={problems.advance} hint={amount === null ? 'Auftragspreis: ' + euro(order) : 'Das sind ' + euro(amount) + ' von ' + euro(order) + '.'} />}
        <TextArea label="Beschreibung der Anzahlung" rows={2} maxLength={300} value={advance.description} onValue={description => set({ description })} error={problems.advanceDescription} />
      </>}
    </div>
  );
}

function AdvanceList({ draft, invoices, loading, ownId, problem, onDraft }: { draft: Draft; invoices: readonly Invoice[]; loading: boolean; ownId: string | null; problem: string | undefined; onDraft: (part: Partial<Draft>) => void }) {
  const choices = advanceChoices(invoices, ownId, draft.advanceIds, draft.customer);
  const toggle = (invoice: Invoice, on: boolean) => {
    const from = invoiceData(invoice) as StoredData;
    // Leere Empfängerfelder füllt die Anzahlung: Der Server verlangt auf beiden Rechnungen denselben Empfänger.
    onDraft({ advanceIds: on ? [...draft.advanceIds, invoice.id] : draft.advanceIds.filter(id => id !== invoice.id), ...(on && !draft.customer.trim() && !draft.customerAddress.trim() && { customer: from.customer ?? '', customerAddress: from.customerAddress ?? '', customerEmail: draft.customerEmail || (from.customerEmail ?? '') }) });
  };
  return (
    <fieldset className="advance-box">
      <legend className="visually-hidden">Bezahlte Anzahlungen verrechnen</legend>
      <strong>Bezahlte Anzahlungen verrechnen</strong>
      {loading ? <p className="ko-muted">Anzahlungen werden geladen …</p> : !choices.length && <p className="ko-muted">Noch keine vollständig bezahlten, unverrechneten Anzahlungsrechnungen.</p>}
      {choices.map(({ invoice, available }) => {
        const from = invoiceData(invoice) as StoredData, chosen = draft.advanceIds.includes(invoice.id);
        const other = from.customer?.trim() !== draft.customer.trim() || from.customerAddress?.trim() !== draft.customerAddress.trim();
        return <div key={invoice.id} className="advance-row">
          <Checkbox checked={chosen} onValue={on => toggle(invoice, on)}>{invoice.number} · {from.customer} · <span className="num">{euro(invoice.total)}</span></Checkbox>
          {chosen && !available ? <p className="ko-field__error">Diese Anzahlung lässt sich nicht mehr verrechnen. Bitte abwählen.</p>
            : chosen && other && <div className="advance-other"><p className="ko-field__error">Empfänger und Anschrift müssen auf beiden Rechnungen gleich sein.</p><Button small onClick={() => onDraft({ customer: from.customer ?? '', customerAddress: from.customerAddress ?? '' })}>Aus der Anzahlung übernehmen</Button></div>}
        </div>;
      })}
      {problem && <p className="ko-field__error form-problem" tabIndex={-1} role="alert">{problem}</p>}
    </fieldset>
  );
}

function SenderFields({ draft, branded, onDraft }: { draft: Draft; branded: boolean; onDraft: (part: Partial<Draft>) => void }) {
  const { sender } = draft, text = (key: keyof Draft['sender']) => ({ value: sender[key], onValue: (value: string) => onDraft({ sender: { ...sender, [key]: value } }), maxLength: 500 });
  if (branded) return <div className="sender-note"><strong>Absender</strong><p className="ko-muted">{[sender.sender, ...sender.address.split('\n')].filter(Boolean).join(', ') || 'Noch keine Absenderdaten hinterlegt.'}</p><p className="ko-muted">Mit Marke gelten immer deine zentralen Absenderdaten. <Link to="settings?bereich=absender">In den Einstellungen ändern</Link></p></div>;
  return (
    <div className="form-grid">
      <TextField label="Absender" {...text('sender')} />
      <TextField label="Steuernummer oder USt-IdNr." {...text('taxId')} />
      <TextArea label="Anschrift des Absenders" fieldClass="full" rows={2} {...text('address')} />
      <TextField label="IBAN" autoComplete="off" {...text('iban')} />
      <TextField label="E-Mail des Absenders" type="email" autoComplete="off" {...text('email')} />
    </div>
  );
}
