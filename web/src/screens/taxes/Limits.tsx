// Grenzen, ab denen sich steuerlich etwas ändert: Kleinunternehmer (§ 19 UStG) und Gewerbesteuer.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { euro, euroWhole } from '../../lib/format';
import { Button, Callout, Card, Dialog, Loaded, Meter, MoneyField, TextField } from '../../ui';
import { TRADE_TAX_ALLOWANCE } from './summary';
import type { TaxResult, TurnoverLimit } from './types';

/** Grenze im Gründungsjahr. Damit rechnet die Anzeige vorsichtig, solange das Gründungsjahr nicht eingetragen ist. */
const FOUNDING_LIMIT = 2500000;

export function Limits({ result }: { result: TaxResult }) {
  const query = useApi<TurnoverLimit>('tax?year=' + result.year), [editing, setEditing] = useState(false), { profit } = result;
  return (
    <Card title="Grenzen im Blick" action={query.data && <Button small onClick={() => setEditing(true)}>{query.data.status === 'unconfigured' ? 'Einrichten' : 'Ändern'}</Button>}>
      <div className="stack">
        <Loaded query={query} lines={2}>{tax => <SmallBusiness tax={tax} year={result.year} />}</Loaded>
        <div className="ko-meter">
          <div className="tax-meter-head"><span>Gewerbesteuer (Gewinn)</span><span className="num">{euroWhole(profit)} von {euroWhole(TRADE_TAX_ALLOWANCE)}</span></div>
          <Meter value={Math.max(0, profit)} max={TRADE_TAX_ALLOWANCE} warn={profit >= TRADE_TAX_ALLOWANCE} label="Gewinn im Verhältnis zum Gewerbesteuer-Freibetrag" />
          <p className="ko-subtle tax-note">{profit >= TRADE_TAX_ALLOWANCE ? 'Dein Gewinn liegt über dem Freibetrag. Auf den Teil darüber fällt Gewerbesteuer an; sie wird größtenteils auf die Einkommensteuer angerechnet.' : 'Gewerbesteuer fällt erst über dem Freibetrag an. Noch ' + euroWhole(TRADE_TAX_ALLOWANCE - profit) + ' Luft.'}</p>
        </div>
      </div>
      {editing && query.data && <LimitDialog tax={query.data} year={result.year} onClose={() => setEditing(false)} />}
    </Card>
  );
}

const messages: Record<TurnoverLimit['status'], string> = {
  unconfigured: 'Trage Gründungsjahr und Vorjahresumsatz ein, damit die richtige Grenze gilt. Bis dahin zeigt Klarbuch vorsichtig die Grenze des Gründungsjahrs.',
  ineligible: 'Vorjahresgrenze überschritten: Die Kleinunternehmerregelung kann für dieses Jahr nicht allein auf dieser Basis weiter genutzt werden. Bitte steuerlich klären.',
  exceeded: 'Laufende Umsatzgrenze überschritten. Bitte sofort steuerlich prüfen; der Kleinunternehmer-Hinweis darf nicht einfach weiterverwendet werden.',
  near: 'Du näherst dich der laufenden Umsatzgrenze. Weitere Zahlungen aufmerksam prüfen.',
  ok: 'Innerhalb der Kleinunternehmer-Grenzen.'
};

function SmallBusiness({ tax, year }: { tax: TurnoverLimit; year: number }) {
  const limit = tax.status === 'unconfigured' ? FOUNDING_LIMIT : tax.limit, bad = tax.status === 'ineligible' || tax.status === 'exceeded', near = tax.status === 'near' || tax.current > limit * .85;
  return (
    <div className="ko-meter">
      <div className="tax-meter-head"><span>Kleinunternehmer (Umsatz {year})</span><span className="num">{euroWhole(tax.current)} von {euroWhole(limit)}</span></div>
      <Meter value={tax.current} max={limit} warn={near || bad} label="Umsatz im Verhältnis zur Kleinunternehmer-Grenze" />
      <div className="ko-meter__legend"><span>{tax.founding && tax.status !== 'unconfigured' ? 'Grenze im Gründungsjahr' : 'Umsatz aus der Buchhaltung'}</span><span>{tax.current < limit ? 'noch ' + euroWhole(limit - tax.current) : 'Grenze überschritten'}</span></div>
      {bad || tax.status === 'near' ? <Callout tone={bad ? 'bad' : 'warn'}>{messages[tax.status]}</Callout> : <p className="ko-subtle tax-note">{messages[tax.status]}</p>}
    </div>
  );
}

function LimitDialog({ tax, year, onClose }: { tax: TurnoverLimit; year: number; onClose: () => void }) {
  const first = { start: String(tax.config.startYear ?? ''), prior: tax.config.priorTurnover ?? tax.previousRecorded };
  const [start, setStart] = useState(first.start), [prior, setPrior] = useState<number | null>(first.prior), [tried, setTried] = useState(false);
  const startYear = Number(start), startError = /^\d{4}$/.test(start) && startYear >= 1900 && startYear <= year ? null : 'Bitte ein Jahr bis ' + year + ' eingeben.';
  const priorError = prior !== null && prior >= 0 ? null : 'Bitte den Umsatz eingeben, 0 wenn es keinen gab.';
  // Die alten Felder für eine selbst geschätzte Steuer gehen unverändert zurück, sonst löscht der Server sie.
  const save = useAction(() => api('tax?year=' + year, { body: { startYear, priorTurnover: prior, estimatedTax: tax.config.estimatedTax ?? 0, paidAdvances: tax.config.paidAdvances ?? 0 } }), { success: 'Kleinunternehmer-Grenzen gespeichert.', onDone: onClose });
  return (
    <Dialog title={'Kleinunternehmer-Grenzen ' + year} onClose={onClose} busy={save.busy} dirty={start !== first.start || prior !== first.prior}
      onSubmit={() => { setTried(true); if (!startError && !priorError) void save.run(); }}
      footer={<Button type="submit" kind="primary" busy={save.busy}>Speichern</Button>}>
      <TextField label="Gründungsjahr" inputMode="numeric" maxLength={4} value={start} onValue={setStart} error={tried ? startError : null} hint="Das Jahr, in dem du dein Gewerbe angemeldet hast." />
      <MoneyField label={'Umsatz im Vorjahr ' + (year - 1)} value={prior} onValue={setPrior} {...(tried && priorError && { error: priorError })} hint={'Der vollständige Umsatz, auch wenn er nicht in Klarbuch steht. Gebucht sind ' + euro(tax.previousRecorded) + '.'} />
      <Callout>Im Gründungsjahr liegt die Grenze bei 25.000 €. Danach gilt: Vorjahr höchstens 25.000 €, laufendes Jahr höchstens 100.000 €.</Callout>
    </Dialog>
  );
}
