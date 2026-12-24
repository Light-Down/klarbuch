// Überblick: das Ergebnis, die Rücklage, der Rechenweg und die Grenzen, auf die es ankommt.
import { useApi, useRead } from '../../api/client';
import { date, euro, euroWhole, month as monthName, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Card, Kpi, KpiRow, Link, Meter, Money, Row, Segment, Status } from '../../ui';
import { Limits } from './Limits';
import { headline } from './Result';
import type { View } from './screen';
import { ledger, pickScenario, summarize } from './summary';
import type { ForeignService, Reserve, TaxInput, TaxResult } from '../../../../server/tax/model.ts';

const scenarioName = { flat: 'Minijob pauschal', individual: 'Minijob über Steuerklasse' };

export function Overview({ view, input, foreignServices }: { view: View; input: TaxInput; foreignServices: ForeignService[] }) {
  const { result } = view, open = result.warnings.slice(result.provisional ? 1 : 0);
  return (
    <>
      <Hero view={view} />
      <div className="two-columns">
        <div className="stack">
          <Ledger view={view} />
          {open.length > 0 && <Card title="Was die Schätzung noch ungenau macht"><ul className="tax-list">{open.map(text => <li key={text}>{text}</li>)}</ul></Card>}
        </div>
        <div className="stack">
          {String(result.year) === today().slice(0, 4) && <MonthReserve />}
          <Recorded result={result} input={input} />
          <Limits result={result} />
          <ForeignProviders services={foreignServices} />
        </div>
      </div>
    </>
  );
}

function Hero({ view: { result, scenarioId, onScenario, marginal } }: { view: View }) {
  const scenario = pickScenario(result, scenarioId), { tax, paid, cover, missing, low, high } = summarize(result, scenario);
  const cause = scenario.withoutBusiness.total === 0 && tax > 0 ? 'Dein Gehalt allein bleibt steuerfrei. Die Steuer entsteht durch den Gewinn aus deinem Geschäft.'
    : tax === 0 ? 'Dein Einkommen liegt insgesamt unter dem Grundfreibetrag.' : `Davon gehen ${euroWhole(scenario.additionalBusinessTax)} auf dein Geschäft zurück.`;
  return (
    <Card className="tax-hero">
      <div className="tax-hero-head">
        <div><span className="ko-label">Voraussichtliches Ergebnis {result.year}</span><h2 className={high <= 0 && low < 0 ? 'tax-amount tax-refund' : 'tax-amount'}>{headline(result)}</h2><p className="ko-muted">{cause}</p></div>
        {scenario.reserve > 0 ? <Status tone="warn">Rücklage reicht noch nicht</Status> : <Status tone="ok">Rücklage reicht</Status>}
      </div>
      <KpiRow>
        <Kpi label="Noch zurücklegen" value={euroWhole(scenario.reserve)} foot={scenario.reserve > 0 ? euroWhole(scenario.monthlyReserve) + ' pro Monat bis Dezember' : 'nichts offen'} />
        <Kpi label="Steuer im Jahr" value={euroWhole(tax)} foot={'Einkommen- und Kirchensteuer' + (scenario.withBusiness.soli ? ', Soli' : '')} />
        <Kpi label="Geschäftsgewinn" value={euroWhole(result.profit)} foot={result.business.operatingExpense ? 'nach Ausgaben' : 'noch ohne Ausgaben'} />
        <Kpi label="Je 100 € mehr Gewinn" value={marginal === null ? '…' : euroWhole(marginal)} foot="Steuer obendrauf" />
      </KpiRow>
      {tax > 0 && <div className="ko-meter">
        <div className="tax-meter-head"><span>Steuer gedeckt</span><span className="num">{euroWhole(paid)} von {euroWhole(tax)}</span></div>
        <Meter value={cover} max={100} label="Anteil der Jahressteuer, der schon gezahlt ist, in Prozent" />
        <div className="ko-meter__legend"><span>{cover >= 100 ? 'Durch Lohnsteuer und Vorauszahlungen gedeckt' : 'Der Rest kommt aus der Rücklage'}</span>{cover < 100 && <span>es fehlen {euroWhole(missing)}</span>}</div>
      </div>}
      {result.scenarios.length > 1 && <Segment label="Minijob-Variante" value={scenarioId} onValue={onScenario} options={result.scenarios.map(item => [item.id as string, scenarioName[item.id] + ': ' + (item.owed < 0 ? '− ' : '') + euroWhole(Math.abs(item.owed))] as const)} />}
    </Card>
  );
}

function Ledger({ view: { result, scenarioId } }: { view: View }) {
  return (
    <Card title="So kommt die Zahl zustande">
      <ul className="tax-ledger">{ledger(result, pickScenario(result, scenarioId)).map(line => <li key={line.label} className={line.kind && 'tax-' + line.kind}><span>{line.label}</span><span className="num">{amountText(line.amount)}</span></li>)}</ul>
      <p className="ko-subtle tax-note">Grundfreibetrag {result.tariffYear}: {euro(result.basicAllowance)}. Arbeitslohn {euro(result.gross)} brutto{result.minijob > 0 && ', Minijob ' + euro(result.minijob)}{result.actualGross > 0 && ', davon ' + euro(result.actualGross) + ' abgerechnet'}.</p>
    </Card>
  );
}
const amountText = (cent: number) => cent < 0 ? '− ' + euro(-cent) : euro(cent || 0);

/** Was diesen Monat eingegangen ist und wie viel davon zur Seite gehört. Nebenquelle: Fehlt sie, fehlt nur diese Karte. */
function MonthReserve() {
  const { data } = useApi<Reserve>('local/income-tax/reserve');
  if (!data) return null;
  const percent = Math.round(data.rate * 100) + ' %';
  return (
    <Card title={'Rücklage im ' + monthName(data.month)} flush>
      <Row title="Davon zurücklegen" meta={percent + ' von ' + euro(data.monthIncome) + ', die eingegangen sind'} right={<strong className="num">{euro(data.monthReserve)}</strong>} />
      {data.payments.slice(0, 6).map(item => <Row key={item.id} title={item.description} meta={date(item.date) + ' · ' + euro(item.amount)} right={<Money cent={item.reserve} />} />)}
      <p className="ko-subtle tax-foot">Lege von jeder neuen Einnahme {percent} zurück{data.uncertain && ', vorsichtig gerechnet, solange die Minijob-Versteuerung offen ist'}. Gerechnet mit deinen gespeicherten Angaben.</p>
    </Card>
  );
}

/** Was in Klarbuch hinterlegt ist: Buchungen, Pauschalen, Planwerte, Lohn. */
function Recorded({ result, input }: { result: TaxResult; input: TaxInput }) {
  const { data: entries } = useRead('entries'), year = String(result.year), rows = entries?.filter(item => item.date.startsWith(year) && !item.archived && (item.classification || 'operating') === 'operating');
  const income = rows?.filter(item => item.type === 'income'), expenses = rows?.filter(item => item.type === 'expense'), categories = new Map<string, number>();
  for (const item of expenses ?? []) { const name = item.category || 'Sonstiges'; categories.set(name, (categories.get(name) ?? 0) + item.amount); }
  const top = [...categories].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, sum]) => name + ' ' + euro(sum)).join(', ');
  const months = (state: string) => input.months.filter(item => item.state === state).length, planned = months('planned');
  const line = (title: string, meta: string | undefined, cent: number) => <Row title={title} meta={meta} right={<span className="num">{amountText(cent)}</span>} />;
  return (
    <Card title="Was schon eingetragen ist" action={<Button small onClick={() => setQuery({ tab: 'angaben' })}>Angaben ändern</Button>} flush>
      <Link to={'entries?jahr=' + year} className="tax-link">{line('Einnahmen gebucht', income && plural(income.length, 'Buchung', 'Buchungen') + ' in ' + year, result.business.income)}</Link>
      <Link to={'entries?jahr=' + year} className="tax-link">{line('Ausgaben gebucht', expenses && (expenses.length ? plural(expenses.length, 'Buchung', 'Buchungen') + ': ' + top : 'Noch keine Ausgabe gebucht'), -result.business.operatingExpense)}</Link>
      {result.business.depreciation > 0 && line('Abschreibungen', undefined, -result.business.depreciation)}
      {input.plannedIncome > 0 && line('Erwartete Einnahmen', 'noch nicht gebucht', input.plannedIncome)}
      {input.plannedExpense > 0 && line('Noch fehlende Ausgaben', 'geschätzt, noch nicht gebucht', -input.plannedExpense)}
      {input.plannedDepreciation > 0 && line('Weitere Abschreibungen', 'geplant', -input.plannedDepreciation)}
      {result.allowances.homeOffice > 0 && line('Homeoffice-Pauschale', plural(input.homeOfficeDays, 'Tag', 'Tage') + ' × 6 €', -result.allowances.homeOffice)}
      {result.allowances.shared > 0 && line('Handy und Internet anteilig', `${euro(input.sharedMonthly)} × ${input.sharedPercent} % × ${plural(input.sharedMonths, 'Monat', 'Monate')}`, -result.allowances.shared)}
      <Row title={<strong>Gewinn, mit dem gerechnet wird</strong>} right={<strong className="num">{amountText(result.profit)}</strong>} />
      {line('Lohn Hauptjob', plural(months('actual'), 'Monat', 'Monate') + ' abgerechnet' + (planned ? ', ' + planned + ' geplant' : ''), result.gross)}
      {result.minijob > 0 && line('Minijob', 'brutto', result.minijob)}
    </Card>
  );
}

/** § 13b UStG: Bei ausländischen Anbietern ohne Umsatzsteuer kann die Steuer beim Kunden liegen. Klarbuch entscheidet nichts. */
function ForeignProviders({ services }: { services: ForeignService[] }) {
  if (!services.length) return null;
  const by = (status: ForeignService['status']) => services.filter(item => item.status === status), none = by('none'), gross = none.reduce((sum, item) => sum + item.gross, 0);
  const tag = { none: <Status tone="warn">ohne Umsatzsteuer</Status>, unknown: <Status>Beleg prüfen</Status>, shown: <Status tone="ok">Steuer steht drauf</Status> };
  return (
    <Card title="Ausländische Anbieter (§ 13b)" flush>
      <div className="tax-pad"><p className="ko-muted">Als Kleinunternehmer gibst du normalerweise keine Umsatzsteuererklärung ab. Berechnet ein ausländischer Anbieter keine Umsatzsteuer, kann sie aber bei dir liegen. Dann musst du sie melden.</p>
        {none.length > 0 && <Callout tone="warn">Auf {euro(gross)} könnten 19 % anfallen, das wären etwa {euro(Math.round(gross * .19))}. Kläre mit dem Finanzamt oder einer Steuerberatung, ob du sie melden musst.</Callout>}</div>
      {[...none, ...by('unknown'), ...by('shown')].map(item => <Row key={item.vendor + item.status} title={item.vendor} meta={plural(item.count, 'Buchung', 'Buchungen') + ' · ' + euro(item.gross)} right={tag[item.status]} />)}
      {by('unknown').length > 0 && <p className="ko-subtle tax-foot">„Beleg prüfen“: Schau auf der Rechnung nach, ob Umsatzsteuer ausgewiesen ist.</p>}
    </Card>
  );
}
