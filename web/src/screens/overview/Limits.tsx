// Kleinunternehmer-Grenzen nach § 19 UStG samt Einstellungen dazu.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { euroWhole } from '../../lib/format';
import { Button, Callout, Card, Dialog, Loaded, Meter, MoneyField, TextField } from '../../ui';
import { limits, type TaxSummary } from './figures';

export function Limits({ year }: { year: number }) {
  const tax = useApi<TaxSummary>('tax?year=' + year), [open, setOpen] = useState(false), ready = tax.data?.status !== 'unconfigured';
  return (
    <Card className="ov-limits" title="Kleinunternehmer-Grenzen" action={tax.data && <Button kind={ready ? 'ghost' : 'secondary'} small onClick={() => setOpen(true)}>{ready ? 'Einstellungen' : 'Einrichten'}</Button>}>
      <Loaded query={tax}>{data => ready
        ? <div className="ov-meters">{limits(data).map(item => (
          <div key={item.name} className="ko-meter">
            <div className="ov-meter-head"><span>{item.name}</span><span className="num"><b>{euroWhole(item.value)}</b> <span className="ko-muted">von {euroWhole(item.limit)}</span></span></div>
            <Meter label={item.name} value={item.value} max={item.limit} warn={item.warn} />
            <div className="ko-meter__legend"><span>{item.meaning}</span><span>{item.value > item.limit ? <b className="num--neg">{euroWhole(item.value - item.limit)} drüber</b> : 'Noch ' + euroWhole(item.limit - item.value) + ' Luft'}</span></div>
            {item.notes.map(note => <p key={note.text} className={note.bad ? 'ov-small num--neg' : 'ov-small ko-muted'}>{note.text}</p>)}
          </div>
        ))}<p className="ov-small ko-subtle">Zählt nur zugeordnete Zahlungen und ersetzt keine steuerliche Prüfung.</p></div>
        : <p className="ko-muted">Noch nicht eingerichtet. Mit Gründungsjahr und Vorjahresumsatz siehst du hier, wie viel Luft bis zu den Grenzen bleibt.</p>}</Loaded>
      {open && tax.data && <Settings tax={tax.data} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function Settings({ tax, onClose }: { tax: TaxSummary; onClose: () => void }) {
  const [start] = useState({ startYear: String(tax.config.startYear ?? ''), priorTurnover: tax.config.priorTurnover ?? tax.previousRecorded, estimatedTax: tax.config.estimatedTax ?? 0, paidAdvances: tax.config.paidAdvances ?? 0 } as { startYear: string; priorTurnover: number | null; estimatedTax: number | null; paidAdvances: number | null });
  const [fields, setFields] = useState(start), [checked, setChecked] = useState(false), change = (next: Partial<typeof fields>) => setFields({ ...fields, ...next });
  const founded = Number(fields.startYear), badYear = !/^\d{4}$/.test(fields.startYear) || founded < 1900 || founded > tax.year;
  const amountProblem = (value: number | null) => checked && (value === null || value < 0) ? { error: 'Bitte einen Betrag ab 0 € eingeben.' } : {};
  const save = useAction(() => api('tax?year=' + tax.year, { body: { ...fields, startYear: founded } }), { success: 'Einstellungen gespeichert.', onDone: onClose });
  const submit = () => { setChecked(true); if (!badYear && [fields.priorTurnover, fields.estimatedTax, fields.paidAdvances].every(value => value !== null && value >= 0)) void save.run(); };
  return (
    <Dialog title={'Grenzen und Steuerplanung ' + tax.year} onClose={onClose} onSubmit={submit} busy={save.busy} dirty={JSON.stringify(fields) !== JSON.stringify(start)} footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={save.busy}>Speichern</Button></>}>
      {save.error && <Callout tone="bad"><p role="alert">{save.error.message}</p></Callout>}
      <div className="form-grid">
        <TextField label="Gründungsjahr" inputMode="numeric" maxLength={4} value={fields.startYear} onValue={startYear => change({ startYear })} error={checked && badYear ? 'Bitte ein Jahr bis ' + tax.year + ' eingeben.' : null} />
        <MoneyField label={'Umsatz im Vorjahr ' + (tax.year - 1)} hint="Vollständig, auch was nicht in Klarbuch steht" value={fields.priorTurnover} onValue={priorTurnover => change({ priorTurnover })} {...amountProblem(fields.priorTurnover)} />
        <MoneyField label="Geschätzte Steuern im Jahr" value={fields.estimatedTax} onValue={estimatedTax => change({ estimatedTax })} {...amountProblem(fields.estimatedTax)} />
        <MoneyField label="Gezahlte Vorauszahlungen" value={fields.paidAdvances} onValue={paidAdvances => change({ paidAdvances })} {...amountProblem(fields.paidAdvances)} />
      </div>
      <Callout><p>Im Gründungsjahr gilt die Grenze von 25.000 €. Danach darf das Vorjahr höchstens 25.000 € und das laufende Jahr höchstens 100.000 € haben. Die Steuerplanung ist deine eigene Schätzung.</p></Callout>
    </Dialog>
  );
}
