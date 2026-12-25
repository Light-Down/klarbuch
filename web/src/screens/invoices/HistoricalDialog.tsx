// „Alte Rechnung nachtragen“: bezahlte Rechnung ohne Originaldatei als gekennzeichnete Rekonstruktion erfassen.
import { useMemo, useRef, useState } from 'react';
import { api, useAction, useApi, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { navigate } from '../../lib/router';
import { Button, Checkbox, DateField, Dialog, Loaded, MoneyField, Segment, Select, TextArea, TextField } from '../../ui';
import { Problem } from './dialogs';
import type { Row } from './logic';

const senderStart = { sender: '', address: '', taxId: '', iban: '', email: '' };
interface Profiles { profiles: { id: string; name: string }[]; sender: Partial<typeof senderStart> }
const start = {
  ...senderStart, profileId: '', number: '', date: '', serviceDate: '', customer: '', customerAddress: '', description: '', paymentDate: '', reference: '', evidence: '', entryId: '',
  kind: 'standard' as 'standard' | 'advance', order: null as number | null, amount: null as number | null, notBooked: false, exempt: false
};
type Values = typeof start;
type TextName = { [K in keyof Values]: Values[K] extends string ? K : never }[keyof Values];

/** Einnahmen, die zu keiner Rechnung gehören und zugeordnet werden dürfen. */
export const freeIncome = (entries: Entry[], rows: Row[]) => {
  const used = new Set(rows.flatMap(row => row.payments.map(payment => payment.entry_id)));
  return entries.filter(entry => entry.type === 'income' && !entry.archived && entry.classification === 'operating' && entry.turnover === 1 && !used.has(entry.id) && !entry.file_key?.startsWith('invoice:'));
};

export default function HistoricalDialog(props: { rows: Row[]; onClose: () => void }) {
  const profiles = useApi<Profiles>('local/invoice-profiles');
  return profiles.data ? <Form {...props} profiles={profiles.data} /> : <Dialog title="Bezahlte Rechnung nachtragen" onClose={props.onClose}><Loaded query={profiles}>{() => null}</Loaded></Dialog>;
}

function Form({ rows, onClose, profiles }: { rows: Row[]; onClose: () => void; profiles: Profiles }) {
  const entries = useRead('entries'), [key] = useState(() => crypto.randomUUID()), [first] = useState(() => ({ ...start, ...Object.fromEntries(Object.entries(profiles.sender).filter(([name, value]) => name in senderStart && value)) }));
  const [values, setValues] = useState<Values>(first), [html, setHtml] = useState<string | null>(null), [hint, setHint] = useState('');
  const free = useMemo(() => freeIncome(entries.data ?? [], rows), [entries.data, rows]), preview = useRef<HTMLIFrameElement>(null);
  // Jede Änderung macht die geprüfte Vorschau ungültig.
  const set = (part: Partial<Values>) => { setHtml(null); setHint(''); setValues(old => ({ ...old, ...part })); };
  const text = (name: TextName) => ({ value: values[name], onValue: (value: string) => set({ [name]: value }), maxLength: 500 });
  const choose = (id: string) => { const entry = free.find(row => row.id === id); set({ entryId: id, ...(entry && { paymentDate: entry.date, amount: entry.amount }) }); };

  const body = (step: { preview: boolean; confirmed: boolean }) => {
    const trimmed = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? value.trim() : value])) as Values;
    const { number, paymentDate, reference, evidence, entryId, description, amount, kind, order, notBooked, exempt, ...rest } = trimmed;
    const item = (description: string, price: number | null) => ({ description, quantity: 1, unit: 'Pauschale', price });
    // Mit dem ganzen Auftrag füllt Klarbuch später die Schlussrechnung und zieht die Anzahlung ab.
    const content = kind === 'advance' ? { items: [item(('Anzahlung: ' + description).slice(0, 300), amount)], advanceBasis: { items: [item(description, order)], mode: 'euro', value: amount } } : { items: [item(description, amount)] };
    return { kind, data: { ...rest, dueDate: rest.date, note: '', intro: '', ...content }, number, paymentDate, reference, evidence, entryId, newIncomeConfirmed: notBooked, kleinunternehmer: exempt, idempotencyKey: key, ...step };
  };
  const check = useAction(() => api<{ html: string }>('local/historical-invoices', { body: body({ preview: true, confirmed: false }) }), { onDone: result => { setHtml(result.html); setTimeout(() => preview.current?.scrollIntoView({ block: 'nearest' }), 50); }, onError: () => true });
  const save = useAction(() => api<Row>('local/historical-invoices', { body: body({ preview: false, confirmed: true }) }), { success: 'Rekonstruktion archiviert und erhaltene Zahlung zugeordnet.', onDone: row => { onClose(); void navigate('invoices/' + encodeURIComponent(row.id)); }, onError: () => true });
  const advance = values.kind === 'advance', busy = check.busy || save.busy, submit = () => {
    if (html) { void save.run(); return; }
    const missing = !values.sender.trim() || !values.address.trim() || !values.taxId.trim() ? 'Bitte Name, Anschrift und Steuernummer unter „Damals verwendete Unternehmensdaten“ ausfüllen.'
      : !values.amount || values.amount < 0 ? 'Bitte den bezahlten Betrag eintragen.'
        : values.kind === 'advance' && (!values.order || values.order < values.amount) ? 'Bitte den Preis des ganzen Auftrags eintragen, mindestens so hoch wie die Anzahlung.'
        : !values.exempt ? 'Bitte bestätigen, dass die Leistung nach § 19 UStG umsatzsteuerfrei war.'
          : !values.entryId && !values.notBooked ? 'Bitte bestätigen, dass diese Zahlung noch nicht als Einnahme erfasst ist, oder die vorhandene Einnahme wählen.' : '';
    setHint(missing); if (missing) return;
    save.reset(); void check.run();
  };
  return (
    <Dialog title="Bezahlte Rechnung nachtragen" wide onClose={onClose} busy={busy} dirty={JSON.stringify(values) !== JSON.stringify(first)} onSubmit={submit}
      footer={<>{html ? <Button onClick={() => setHtml(null)} disabled={busy}>Angaben ändern</Button> : <Button onClick={onClose} disabled={busy}>Abbrechen</Button>}<Button kind="primary" type="submit" busy={busy}>{save.busy ? 'Wird archiviert …' : html ? 'Nachtragung speichern' : 'PDF-Vorschau prüfen'}</Button></>}>
      {html ? <>
        <p>Bitte prüfe die Rekonstruktion. Erst danach wird sie gespeichert.</p>
        <iframe ref={preview} className="inv-preview" title="Rekonstruktions-PDF Vorschau" sandbox="" srcDoc={html} />
      </> : <>
        <Segment label="Art der Rechnung" value={values.kind} onValue={kind => set({ kind })} options={[['standard', 'Rechnung'], ['advance', 'Anzahlung']]} />
        <p>Die Rechnung kam nicht aus Klarbuch oder die Datei fehlt? Erfasse die ursprünglichen Angaben. Die PDF wird als Rekonstruktion gekennzeichnet und nicht versendet.</p>
        <div className="form-grid">
          <TextField label="Ursprüngliche Rechnungsnummer" required {...text('number')} maxLength={100} />
          <Select label="Marke" {...text('profileId')} options={[['', 'Ohne Markenprofil'], ...profiles.profiles.map(profile => [profile.id, profile.name] as const)]} />
          <DateField label="Ursprüngliches Rechnungsdatum" required max={today()} {...text('date')} />
          <DateField label={advance ? 'Termin des Auftrags' : 'Tatsächliches Leistungsdatum'} hint={advance ? 'Zum Beispiel die Hochzeit. An diesem Tag schlägt Klarbuch die Schlussrechnung vor.' : undefined} required max={advance ? undefined : today()} {...text('serviceDate')} />
          <TextField label="Kunde / Unternehmen" required {...text('customer')} />
          <TextArea label="Empfängeranschrift" required rows={2} {...text('customerAddress')} />
          <TextArea label={advance ? 'Leistung des ganzen Auftrags' : 'Ursprüngliche Leistung'} required rows={2} fieldClass="full" {...text('description')} maxLength={300} />
          <Select label="Zahlung in Klarbuch" fieldClass="full" value={values.entryId} onValue={choose} hint={entries.error ? 'Buchungen konnten nicht geladen werden: ' + entries.error.message : 'Ist die Einnahme schon gebucht, wähle sie hier. Datum und Betrag werden übernommen.'} options={[['', 'Noch nicht gebucht, Einnahme erfassen'], ...free.map(entry => [entry.id, date(entry.date) + ' · ' + euro(entry.amount) + ' · ' + entry.description] as const)]} />
          {advance && <MoneyField label="Preis des ganzen Auftrags" value={values.order} onValue={order => set({ order })} />}
          <MoneyField label={advance ? 'Bezahlte Anzahlung' : 'Vollständig bezahlter Rechnungsbetrag'} value={values.amount} onValue={amount => set({ amount })} />
          <DateField label="Tatsächliches Zahlungsdatum" required max={today()} {...text('paymentDate')} />
          <TextArea label="Verwendungszweck der Überweisung" required rows={2} fieldClass="full" {...text('reference')} />
          <TextArea label="Grundlage / Zahlungsnachweis" required rows={3} fieldClass="full" placeholder="Zum Beispiel: Kontoauszug Mai 2026, Zahlung vom …; Originaldatei verloren. Angaben aus Auftrag und Bankübersicht übernommen." hint="Bankbeleg aufbewahren und unter „Belege“ als Kontoauszug hinterlegen. Die Rekonstruktion ersetzt das verlorene Original nicht." {...text('evidence')} maxLength={1500} />
        </div>
        {!values.entryId && <Checkbox checked={values.notBooked} onValue={notBooked => set({ notBooked })}>Diese Zahlung ist noch nicht als Einnahme in Klarbuch erfasst.</Checkbox>}
        <Checkbox checked={values.exempt} onValue={exempt => set({ exempt })}>Die ursprüngliche Leistung war gemäß § 19 UStG umsatzsteuerfrei.</Checkbox>
        <details className="inv-details" open={!values.sender || !values.address || !values.taxId || undefined}><summary>Damals verwendete Unternehmensdaten prüfen</summary>
          <p className="ko-muted">Die aktuellen Absenderdaten dienen als Vorschlag. Trage die Angaben der damaligen Rechnung ein.</p>
          <div className="form-grid">
            <TextField label="Unternehmensname" {...text('sender')} /><TextField label="Steuernummer / USt-IdNr." {...text('taxId')} />
            <TextArea label="Unternehmensanschrift" rows={2} fieldClass="full" {...text('address')} />
            <TextField label="Damals verwendete IBAN" {...text('iban')} /><TextField label="E-Mail" type="email" {...text('email')} />
          </div>
        </details>
        <p className="ko-subtle">Es entsteht keine neue Rechnungsnummer. Eine bereits gebuchte Einnahme wird zugeordnet. Fehlende Originale werden ausdrücklich dokumentiert.</p>
      </>}
      {hint && <p className="inv-bad" role="alert">{hint}</p>}
      <Problem error={check.error ?? save.error} />
    </Dialog>
  );
}
