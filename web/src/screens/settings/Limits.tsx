import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { euro, today } from '../../lib/format';
import { navigate } from '../../lib/router';
import { Button, Callout, Card, Loaded, Meter, MoneyField, Segment, TextField, useLeaveGuard } from '../../ui';
import type { AreaProps } from './screen';
import type { TaxLimits } from './types';

const message: Record<TaxLimits['status'], { tone: 'ok' | 'warn' | 'bad'; text: string }> = {
  unconfigured: { tone: 'warn', text: 'Noch nicht eingerichtet. Trag unten dein Gründungsjahr und den Umsatz des Vorjahres ein.' },
  ineligible: { tone: 'bad', text: 'Die Grenze im Vorjahr ist überschritten. Die Kleinunternehmerregelung gilt für dieses Jahr nicht ohne Weiteres. Bitte steuerlich klären.' },
  exceeded: { tone: 'bad', text: 'Die Grenze für dieses Jahr ist überschritten. Bitte sofort steuerlich prüfen. Der Kleinunternehmer-Hinweis darf nicht einfach weiter auf Rechnungen stehen.' },
  near: { tone: 'warn', text: 'Du näherst dich der Grenze für dieses Jahr. Behalte weitere Zahlungen im Blick.' },
  ok: { tone: 'ok', text: 'Innerhalb der Kleinunternehmer-Grenzen.' }
};

export default function Limits({ query }: AreaProps) {
  const now = Number(today().slice(0, 4)), asked = Number(query.get('jahr')), year = Number.isInteger(asked) && asked >= 2020 && asked <= now + 1 ? asked : now, tax = useApi<TaxLimits>('tax?year=' + year);
  const years = [...new Set([now, now - 1, now - 2, year])].filter(item => item >= 2020).sort((a, b) => b - a);
  return (
    <div className="stack">
      <Segment label="Jahr" value={String(year)} onValue={next => void navigate('settings?bereich=grenzen&jahr=' + next, { replace: true })} options={years.map(item => [String(item), String(item)] as const)} />
      <Loaded query={tax} lines={6}>{data => <><Standing tax={data} /><LimitsForm key={data.year} tax={data} /></>}</Loaded>
    </div>
  );
}

const Standing = ({ tax }: { tax: TaxLimits }) => (
  <Card title={'Umsatz ' + tax.year + ' nach § 19'}>
    <div className="stack">
      <div className="stack" style={{ gap: 'var(--space-2)' }}>
        <p><strong>{euro(tax.current)}</strong> von {euro(tax.limit)}{tax.founding && ' (Grenze im Gründungsjahr)'}</p>
        <Meter value={Math.max(0, tax.current)} max={tax.limit} warn={tax.status !== 'ok'} label={'Umsatz ' + tax.year} />
      </div>
      <Callout tone={message[tax.status].tone}><p>{message[tax.status].text}</p></Callout>
      <dl className="facts"><dt>Vorjahr</dt><dd>{euro(tax.prior)}</dd><dt>Steuern noch zurücklegen</dt><dd>{euro(tax.reserve)} (deine eigene Schätzung)</dd></dl>
      <p className="ko-muted">Zählt nur Zahlungen, die in Klarbuch zugeordnet sind. Das ersetzt keine steuerliche Prüfung.</p>
    </div>
  </Card>
);

function LimitsForm({ tax }: { tax: TaxLimits }) {
  const first = { startYear: String(tax.config.startYear ?? ''), priorTurnover: (tax.config.priorTurnover ?? tax.previousRecorded ?? 0) as number | null, estimatedTax: (tax.config.estimatedTax ?? 0) as number | null, paidAdvances: (tax.config.paidAdvances ?? 0) as number | null };
  const [base, setBase] = useState(first), [value, setValue] = useState(first), [checked, setChecked] = useState(false), dirty = JSON.stringify(value) !== JSON.stringify(base);
  const save = useAction(() => api('tax?year=' + tax.year, { body: { ...value, startYear: Number(value.startYear) } }), { success: 'Grenzen gespeichert.', onDone: () => setBase(value) });
  const start = Number(value.startYear), startError = !Number.isInteger(start) || start < 1900 || start > tax.year ? 'Bitte ein Jahr bis ' + tax.year + ' eingeben.' : null;
  const money = (key: 'priorTurnover' | 'estimatedTax' | 'paidAdvances') => ({ value: value[key], onValue: (cent: number | null) => setValue(now => ({ ...now, [key]: cent })), error: checked && (value[key] === null || value[key]! < 0) ? 'Bitte einen Betrag ab 0,00 eingeben.' : null });
  useLeaveGuard(dirty);
  const submit = () => { setChecked(true); if (!startError && [value.priorTurnover, value.estimatedTax, value.paidAdvances].every(cent => cent !== null && cent >= 0)) void save.run(); };
  return (
    <Card title={'Angaben für ' + tax.year}>
      <form className="form-grid" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
        <TextField label="Gründungsjahr" inputMode="numeric" maxLength={4} value={value.startYear} onValue={startYear => setValue(now => ({ ...now, startYear }))} error={checked ? startError : null} />
        <MoneyField label="Umsatz im Vorjahr nach § 19" hint="Vollständig, auch Umsätze außerhalb von Klarbuch." {...money('priorTurnover')} />
        <MoneyField label="Geschätzte Steuern im Jahr" {...money('estimatedTax')} />
        <MoneyField label="Schon gezahlte Vorauszahlungen" {...money('paidAdvances')} />
        <p className="ko-muted full">Im Gründungsjahr liegt die Grenze bei 25.000 €. Danach gelten höchstens 25.000 € im Vorjahr und 100.000 € im laufenden Jahr.</p>
        <div className="actions full"><Button type="submit" kind="primary" busy={save.busy} disabled={!dirty && tax.status !== 'unconfigured'}>Angaben speichern</Button></div>
      </form>
    </Card>
  );
}
