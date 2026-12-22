// Kleinunternehmer-Grenze (§ 19 UStG) des Jahres. Berechnet wird auf dem Server, hier nur Anzeige und Angaben dazu.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { euro } from '../../lib/format';
import { Button, Callout, Card, Dialog, Loaded, Meter, MoneyField, Status, TextField, type Tone } from '../../ui';

interface Tax {
  year: number; current: number; prior: number; previousRecorded: number; limit: number; founding: boolean; reserve: number;
  status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok';
  config: { startYear?: number; priorTurnover?: number; estimatedTax?: number; paidAdvances?: number };
}
const states: Record<Tax['status'], { tone: Tone; name: string; text: string }> = {
  unconfigured: { tone: 'warn', name: 'Nicht eingerichtet', text: 'Bitte Gründungsjahr und Vorjahresumsatz unter „Angaben“ eintragen.' },
  ineligible: { tone: 'bad', name: 'Vorjahr zu hoch', text: 'Vorjahresgrenze überschritten: Die Kleinunternehmerregelung kann für dieses Jahr nicht allein auf dieser Basis weiter genutzt werden. Bitte steuerlich klären.' },
  exceeded: { tone: 'bad', name: 'Überschritten', text: 'Laufende Umsatzgrenze überschritten. Bitte sofort steuerlich prüfen. Der Kleinunternehmer-Hinweis darf nicht einfach weiterverwendet werden.' },
  near: { tone: 'warn', name: 'Fast erreicht', text: 'Du näherst dich der laufenden Umsatzgrenze. Weitere Zahlungen aufmerksam prüfen.' },
  ok: { tone: 'ok', name: 'Im Rahmen', text: 'Innerhalb der Kleinunternehmer-Grenzen.' }
};

export function TaxLimit({ year }: { year: number }) {
  const tax = useApi<Tax>('tax?year=' + year), [editing, setEditing] = useState(false), state = tax.data && states[tax.data.status];
  return (
    <Card title="Kleinunternehmer-Grenze" action={state && <Status tone={state.tone}>{state.name}</Status>}>
      <Loaded query={tax}>{data => <div className="stack">
        <div><p><strong className="num">{euro(data.current)}</strong> von {euro(data.limit)}{data.founding ? ' im Gründungsjahr' : ''}</p>
          <Meter value={data.current} max={data.limit} warn={data.status !== 'ok'} label="Umsatz nach § 19 UStG im Verhältnis zur Grenze" /></div>
        {data.status === 'ok' ? <p>{states.ok.text}</p> : <Callout tone={states[data.status].tone === 'bad' ? 'bad' : 'warn'}><p>{states[data.status].text}</p></Callout>}
        <dl className="sum-lines">
          <div><dt>Umsatz im Vorjahr</dt><dd className="num">{euro(data.prior)}</dd></div>
          <div><dt>Steuerplanung noch offen (eigene Schätzung)</dt><dd className="num">{euro(data.reserve)}</dd></div>
        </dl>
        <p className="small-print">Zählt nur zugeordnete Zahlungen und ersetzt keine steuerliche Prüfung.</p>
        <div className="actions"><Button onClick={() => setEditing(true)}>Angaben ändern</Button></div>
        {editing && <TaxDialog tax={data} onClose={() => setEditing(false)} />}
      </div>}</Loaded>
    </Card>
  );
}

function TaxDialog({ tax, onClose }: { tax: Tax; onClose: () => void }) {
  const start = { startYear: String(tax.config.startYear ?? ''), priorTurnover: (tax.config.priorTurnover ?? tax.previousRecorded ?? 0) as number | null, estimatedTax: (tax.config.estimatedTax ?? 0) as number | null, paidAdvances: (tax.config.paidAdvances ?? 0) as number | null };
  const [first] = useState(start), [form, setForm] = useState(start), set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const startYear = Number(form.startYear), yearOk = Number.isInteger(startYear) && startYear >= 1900 && startYear <= tax.year;
  const valid = yearOk && [form.priorTurnover, form.estimatedTax, form.paidAdvances].every(value => value !== null && value >= 0);
  const save = useAction(() => api('tax?year=' + tax.year, { body: { ...form, startYear } }), { success: 'Kleinunternehmer-Grenzen gespeichert.', onDone: onClose });
  return (
    <Dialog title={'Grenzen und Steuerplanung ' + tax.year} onClose={onClose} busy={save.busy} dirty={JSON.stringify(form) !== JSON.stringify(first)} onSubmit={() => { if (valid) void save.run(); }}
      footer={<Button kind="primary" type="submit" busy={save.busy} disabled={!valid}>Speichern</Button>}>
      <div className="form-grid">
        <TextField label="Gründungsjahr" inputMode="numeric" maxLength={4} value={form.startYear} onValue={value => set({ startYear: value.replace(/\D/g, '') })} error={form.startYear.length === 4 && !yearOk ? 'Bitte ein Jahr bis ' + tax.year + ' eingeben.' : null} />
        <MoneyField label="Vollständiger § 19-Umsatz im Vorjahr" value={form.priorTurnover} onValue={priorTurnover => set({ priorTurnover })} />
        <MoneyField label="Geschätzte Jahressteuern" value={form.estimatedTax} onValue={estimatedTax => set({ estimatedTax })} />
        <MoneyField label="Gezahlte Vorauszahlungen" value={form.paidAdvances} onValue={paidAdvances => set({ paidAdvances })} />
      </div>
      <Callout><p>Trage den Vorjahresumsatz mit allen Umsätzen ein, auch denen außerhalb von Klarbuch.</p><p>Im Gründungsjahr gilt die Grenze von 25.000 €. Bei bestehender Tätigkeit: Vorjahr höchstens 25.000 €, laufendes Jahr höchstens 100.000 €. Die Steuerplanung ist deine eigene Schätzung.</p></Callout>
    </Dialog>
  );
}
