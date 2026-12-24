// Lohn und Minijob: ein Monat je Zeile, bearbeitet wird im Dialog.
import { useState } from 'react';
import { date, euro, month as monthTitle, monthNames, plural } from '../../lib/format';
import { Button, Card, Dialog, MoneyField, Row, Select, Status, toast, type Tone } from '../../ui';
import { fillZeros, withState } from './input';
import type { Change } from './Inputs';
import type { MonthField, MonthState, PayrollEvidence, TaxInput, TaxMonth } from '../../../../server/tax/model.ts';

const states: [MonthState, string, Tone][] = [['actual', 'Abgerechnet', 'ok'], ['planned', 'Geplant', 'info'], ['missing', 'Noch offen', 'warn'], ['none', 'Kein Einkommen', 'neutral']];
const wageFields: [MonthField, string][] = [['gross', 'Gesamtbrutto'], ['taxableGross', 'Steuer-Brutto'], ['wageTax', 'Lohnsteuer'], ['churchTax', 'Kirchensteuer'], ['soli', 'Soli'], ['miniGross', 'Minijob brutto']];
const socialFields: [MonthField, string][] = [['pension', 'Rente'], ['health', 'Kranken'], ['care', 'Pflege'], ['unemployment', 'Arbeitslosen']];
const miniFields: [MonthField, string][] = [['miniWageTax', 'Minijob Lohnsteuer'], ['miniChurchTax', 'Minijob Kirchensteuer'], ['miniSoli', 'Minijob Soli'], ['miniPension', 'Minijob eigene Rente']];

export function Wages({ input, evidence, change }: { input: TaxInput; evidence: PayrollEvidence | null; change: Change }) {
  const [editing, setEditing] = useState<number | null>(null);
  const zeros = () => {
    const next = fillZeros(input.months), changed = next.filter((month, index) => JSON.stringify(month) !== JSON.stringify(input.months[index])).length;
    if (changed) change(now => ({ ...now, months: fillZeros(now.months) }));
    toast(changed ? 'Leere Abzüge in ' + plural(changed, 'Monat', 'Monaten') + ' auf 0 gesetzt.' : 'Es gibt keine leeren Abzüge in erfassten Monaten.');
  };
  return (
    <>
      <p className="ko-muted">Werte aus deinen Gehaltsabrechnungen. Tippe einen Monat an, um ihn zu ändern.</p>
      <div className="tax-months">{input.months.map((month, index) => {
        const [, name, tone] = states.find(([state]) => state === month.state)!, parts = [month.gross !== null && 'brutto ' + euro(month.gross), month.wageTax !== null && 'Lohnsteuer ' + euro(month.wageTax), !!month.miniGross && 'Minijob ' + euro(month.miniGross)].filter(Boolean);
        return <Row key={month.month} title={monthNames[index]} meta={month.state !== 'none' && parts.join(' · ')} right={<Status tone={tone}>{name}</Status>} onClick={() => setEditing(index)} />;
      })}</div>
      <div className="actions"><Button onClick={zeros}>Leere Abzüge als 0 übernehmen</Button></div>
      <Evidence evidence={evidence} year={input.year} />
      {editing !== null && <MonthDialog key={editing} month={input.months[editing]!} previous={input.months[editing - 1]} year={input.year} individual={input.minijobTaxation === 'individual'} onClose={() => setEditing(null)}
        onSave={(next, more) => { change(now => ({ ...now, months: now.months.map((month, index) => index === editing ? next : month) })); setEditing(more ? editing + 1 : null); }} />}
    </>
  );
}

function MonthDialog({ month, previous, year, individual, onSave, onClose }: { month: TaxMonth; previous: TaxMonth | undefined; year: number; individual: boolean; onSave: (month: TaxMonth, more: boolean) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(month), [tried, setTried] = useState(false), none = draft.state === 'none';
  const tooHigh = draft.taxableGross !== null && (draft.gross === null || draft.taxableGross > draft.gross) ? 'Darf nicht höher sein als das Gesamtbrutto.' : null;
  const finish = (more: boolean) => { setTried(true); if (!tooHigh) onSave(draft, more); };
  const field = ([key, label]: [MonthField, string]) => <MoneyField key={key} label={label} value={draft[key]} onValue={cent => setDraft(now => ({ ...now, [key]: cent }))} {...(key === 'taxableGross' && { placeholder: 'wie Gesamtbrutto', ...(tried && tooHigh && { error: tooHigh }) })} />;
  const usable = previous && (previous.state === 'actual' || previous.state === 'planned') && previous.gross !== null;
  return (
    <Dialog title={monthNames[month.month - 1] + ' ' + year} onClose={onClose} dirty={JSON.stringify(draft) !== JSON.stringify(month)} onSubmit={() => finish(false)}
      footer={<>{month.month < 12 && <Button onClick={() => finish(true)}>Übernehmen und weiter</Button>}<Button type="submit" kind="primary">Übernehmen</Button></>}>
      <Select label="Stand" value={draft.state} onValue={state => setDraft(now => withState(now, state as MonthState))} options={states.map(([state, name]) => [state, name])} />
      {usable && !none && <Button onClick={() => setDraft({ ...previous, month: month.month, state: draft.state === 'missing' ? 'planned' : draft.state })}>Werte vom Vormonat einsetzen</Button>}
      {!none && <>
        <p className="ko-muted">Gesamtbrutto enthält auch steuerfreie Bezüge. Ein leeres Steuer-Brutto übernimmt das Gesamtbrutto. Trage 0 ein, wenn es keinen Abzug gab.</p>
        <div className="tax-month-grid">{wageFields.map(field)}</div>
        <h3>Eigene Sozialbeiträge</h3>
        <div className="tax-month-grid">{socialFields.map(field)}</div>
        {individual && <><h3>Abzüge im Minijob</h3><div className="tax-month-grid">{miniFields.map(field)}</div></>}
      </>}
    </Dialog>
  );
}

/** Eingelesene Abrechnungen, nur zur Ansicht. */
export function Evidence({ evidence, year }: { evidence: PayrollEvidence | null; year: number }) {
  const main = evidence?.main.filter(item => item.period.startsWith(String(year))) ?? [], mini = evidence?.minijob.filter(item => item.period.startsWith(String(year))) ?? [];
  if (!main.length && !mini.length) return null;
  return (
    <Card title={'Eingelesene Abrechnungen (' + (main.length + mini.length) + ')'} flush>
      <p className="ko-muted tax-pad">Nachberechnungen sind abgeglichen und nicht doppelt gezählt. Die Originale bleiben im Quellordner.</p>
      {main.map(item => <Row key={item.period} title={monthTitle(item.period)} meta={'Steuer-Brutto ' + euro(item.taxableGross) + ' · netto ' + euro(item.net) + ' · ausgezahlt ' + euro(item.payout)} right={<span className="num">{euro(item.gross)}</span>} />)}
      {mini.length > 0 && <h3 className="tax-pad">Minijob laut Kontoauszug</h3>}
      {mini.map((item, index) => <Row key={index} title={monthTitle(item.period)} meta={'Eingang am ' + date(item.date)} right={<span className="num">{euro(item.amount)}</span>} />)}
    </Card>
  );
}
