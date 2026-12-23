// „Alte Rechnung nachtragen“: bezahlte Rechnung ohne Originaldatei als gekennzeichnete Rekonstruktion erfassen.
import { useMemo, useRef, useState } from 'react';
import { api, useAction, useApi, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { navigate } from '../../lib/router';
import { Button, Checkbox, DateField, Dialog, Loaded, MoneyField, Select, TextArea, TextField } from '../../ui';
import { Problem } from './dialogs';
import type { Row } from './logic';

const senderFields = ['sender', 'address', 'taxId', 'iban', 'email'] as const;
interface Profiles { profiles: { id: string; name: string }[]; sender: Partial<Record<typeof senderFields[number], string>> }
const start = { profileId: '', number: '', date: '', serviceDate: '', customer: '', customerAddress: '', description: '', paymentDate: '', reference: '', evidence: '', entryId: '' };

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
  const entries = useRead('entries'), [key] = useState(() => crypto.randomUUID()), [values, setValues] = useState(start), [amount, setAmount] = useState<number | null>(null);
  const [sender, setSender] = useState(() => Object.fromEntries(senderFields.map(name => [name, profiles.sender[name] ?? ''])) as Record<typeof senderFields[number], string>);
  const [notBooked, setNotBooked] = useState(false), [exempt, setExempt] = useState(false), [html, setHtml] = useState<string | null>(null), [hint, setHint] = useState('');
  const free = useMemo(() => freeIncome(entries.data ?? [], rows), [entries.data, rows]), preview = useRef<HTMLIFrameElement>(null);
  // Jede Änderung macht die geprüfte Vorschau ungültig.
  const stale = () => { setHtml(null); setHint(''); };
  const text = (name: keyof typeof start) => ({ value: values[name], onValue: (value: string) => { stale(); setValues(old => ({ ...old, [name]: value })); }, maxLength: 500 });
  const own = (name: typeof senderFields[number]) => ({ value: sender[name], onValue: (value: string) => { stale(); setSender(old => ({ ...old, [name]: value })); }, maxLength: 500 });
  const choose = (id: string) => { stale(); const entry = free.find(row => row.id === id); setValues(old => ({ ...old, entryId: id, ...(entry && { paymentDate: entry.date }) })); if (entry) setAmount(entry.amount); };

  const body = (step: { preview: boolean; confirmed: boolean }) => {
    const { number, paymentDate, reference, evidence, entryId, description, ...rest } = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.trim()])) as typeof start;
    const own = Object.fromEntries(Object.entries(sender).map(([name, value]) => [name, value.trim()]));
    return { data: { ...own, ...rest, dueDate: rest.date, note: '', intro: '', items: [{ description, quantity: 1, unit: 'Pauschale', price: amount }] }, number, paymentDate, reference, evidence, entryId, newIncomeConfirmed: notBooked, kleinunternehmer: exempt, idempotencyKey: key, ...step };
  };
  const check = useAction(() => api<{ html: string }>('local/historical-invoices', { body: body({ preview: true, confirmed: false }) }), { onDone: result => { setHtml(result.html); setTimeout(() => preview.current?.scrollIntoView({ block: 'nearest' }), 50); }, onError: () => true });
  const save = useAction(() => api<Row>('local/historical-invoices', { body: body({ preview: false, confirmed: true }) }), { success: 'Rekonstruktion archiviert und erhaltene Zahlung zugeordnet.', onDone: row => { onClose(); void navigate('invoices/' + encodeURIComponent(row.id)); }, onError: () => true });
  const busy = check.busy || save.busy, submit = () => {
    if (html) { void save.run(); return; }
    if (!sender.sender.trim() || !sender.address.trim() || !sender.taxId.trim()) { setHint('Bitte Name, Anschrift und Steuernummer unter „Damals verwendete Unternehmensdaten“ ausfüllen.'); return; }
    if (!amount || amount < 0) { setHint('Bitte den bezahlten Betrag eintragen.'); return; }
    if (!exempt) { setHint('Bitte bestätigen, dass die Leistung nach § 19 UStG umsatzsteuerfrei war.'); return; }
    if (!values.entryId && !notBooked) { setHint('Bitte bestätigen, dass diese Zahlung noch nicht als Einnahme erfasst ist, oder die vorhandene Einnahme wählen.'); return; }
    setHint(''); save.reset(); void check.run();
  };
  return (
    <Dialog title="Bezahlte Rechnung nachtragen" wide onClose={onClose} busy={busy} dirty={Object.values(values).some(Boolean) || amount !== null} onSubmit={submit}
      footer={<>{html ? <Button onClick={() => setHtml(null)} disabled={busy}>Angaben ändern</Button> : <Button onClick={onClose} disabled={busy}>Abbrechen</Button>}<Button kind="primary" type="submit" busy={busy}>{save.busy ? 'Wird archiviert …' : html ? 'Nachtragung speichern' : 'PDF-Vorschau prüfen'}</Button></>}>
      {html ? <>
        <p>Bitte prüfe die Rekonstruktion. Erst danach wird sie gespeichert.</p>
        <iframe ref={preview} className="inv-preview" title="Rekonstruktions-PDF Vorschau" sandbox="" srcDoc={html} />
      </> : <>
        <p>Die Originaldatei fehlt? Erfasse die bekannten ursprünglichen Angaben. Die PDF wird als Rekonstruktion gekennzeichnet und nicht versendet.</p>
        <div className="form-grid">
          <TextField label="Ursprüngliche Rechnungsnummer" required {...text('number')} maxLength={100} />
          <Select label="Marke" {...text('profileId')} options={[['', 'Ohne Markenprofil'], ...profiles.profiles.map(profile => [profile.id, profile.name] as const)]} />
          <DateField label="Ursprüngliches Rechnungsdatum" required max={today()} {...text('date')} />
          <DateField label="Tatsächliches Leistungsdatum" required max={today()} {...text('serviceDate')} />
          <TextField label="Kunde / Unternehmen" required {...text('customer')} />
          <TextArea label="Empfängeranschrift" required rows={2} {...text('customerAddress')} />
          <TextArea label="Ursprüngliche Leistung" required rows={2} fieldClass="full" {...text('description')} maxLength={300} />
          <Select label="Zahlung in Klarbuch" fieldClass="full" value={values.entryId} onValue={choose} hint={entries.error ? 'Buchungen konnten nicht geladen werden: ' + entries.error.message : 'Ist die Einnahme schon gebucht, wähle sie hier. Datum und Betrag werden übernommen.'} options={[['', 'Noch nicht gebucht, Einnahme erfassen'], ...free.map(entry => [entry.id, date(entry.date) + ' · ' + euro(entry.amount) + ' · ' + entry.description] as const)]} />
          <MoneyField label="Vollständig bezahlter Rechnungsbetrag" value={amount} onValue={value => { stale(); setAmount(value); }} />
          <DateField label="Tatsächliches Zahlungsdatum" required max={today()} {...text('paymentDate')} />
          <TextArea label="Verwendungszweck der Überweisung" required rows={2} fieldClass="full" {...text('reference')} />
          <TextArea label="Grundlage / Zahlungsnachweis" required rows={3} fieldClass="full" placeholder="Zum Beispiel: Kontoauszug Mai 2026, Zahlung vom …; Originaldatei verloren. Angaben aus Auftrag und Bankübersicht übernommen." hint="Bankbeleg aufbewahren und unter „Belege“ als Kontoauszug hinterlegen. Die Rekonstruktion ersetzt das verlorene Original nicht." {...text('evidence')} maxLength={1500} />
        </div>
        {!values.entryId && <Checkbox checked={notBooked} onValue={value => { stale(); setNotBooked(value); }}>Diese Zahlung ist noch nicht als Einnahme in Klarbuch erfasst.</Checkbox>}
        <Checkbox checked={exempt} onValue={value => { stale(); setExempt(value); }}>Die ursprüngliche Leistung war gemäß § 19 UStG umsatzsteuerfrei.</Checkbox>
        <details className="inv-details" open={!sender.sender || !sender.address || !sender.taxId || undefined}><summary>Damals verwendete Unternehmensdaten prüfen</summary>
          <p className="ko-muted">Die aktuellen Absenderdaten dienen als Vorschlag. Trage die Angaben der damaligen Rechnung ein.</p>
          <div className="form-grid">
            <TextField label="Unternehmensname" {...own('sender')} /><TextField label="Steuernummer / USt-IdNr." {...own('taxId')} />
            <TextArea label="Unternehmensanschrift" rows={2} fieldClass="full" {...own('address')} />
            <TextField label="Damals verwendete IBAN" {...own('iban')} /><TextField label="E-Mail" type="email" {...own('email')} />
          </div>
        </details>
        <p className="ko-subtle">Es entsteht keine neue Rechnungsnummer. Eine bereits gebuchte Einnahme wird zugeordnet. Fehlende Originale werden ausdrücklich dokumentiert.</p>
      </>}
      {hint && <p className="inv-bad" role="alert">{hint}</p>}
      <Problem error={check.error ?? save.error} />
    </Dialog>
  );
}
