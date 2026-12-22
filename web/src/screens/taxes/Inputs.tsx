// Angaben in fünf Schritten. Es ist immer nur einer offen, die Zeile darüber fasst die übrigen zusammen.
import { useEffect, useRef, type ReactNode } from 'react';
import { euro, plural } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Card, MoneyField, Select, TextField, Toggle } from '../../ui';
import { HomeOffice } from './HomeOffice';
import type { View } from './screen';
import type { AnnualField, Suggestions, TaxData, TaxInput } from './types';
import { Wages } from './Wages';

export type Change = (update: (input: TaxInput) => TaxInput) => void;
interface Props { view: View; input: TaxInput; data: TaxData; change: Change; open: string | null }

const extraFields: [AnnualField, string][] = [
  ['otherSpecial', 'Weitere Sonderausgaben, z. B. Spenden'], ['otherDeductions', 'Weitere bestätigte Abzüge'], ['otherInsurance', 'Weitere Versicherungsbeiträge'],
  ['extraChurchPaid', 'Zusätzlich gezahlte Kirchensteuer'], ['churchRefunds', 'Erstattete Kirchensteuer'],
  ['advanceIncomeTax', 'Einkommensteuer-Vorauszahlungen'], ['advanceChurchTax', 'Kirchensteuer-Vorauszahlungen'], ['advanceSoli', 'Soli-Vorauszahlungen']
];

export function Inputs({ view: { result }, input, data, change, open }: Props) {
  const set = (values: Partial<TaxInput>) => change(now => ({ ...now, ...values }));
  const money = (field: AnnualField, label: string, hint?: string) => <Amount key={field} label={label} hint={hint} value={input[field]} onValue={cent => set({ [field]: cent })} />;
  const months = (state: string) => input.months.filter(month => month.state === state).length, missing = months('missing');
  const extras = extraFields.filter(([field]) => input[field] > 0).length + (input.employmentExpenses > 0 ? 1 : 0) + (input.unionDues ? 1 : 0);

  const steps: { id: string; title: string; state: string; content: ReactNode }[] = [
    {
      id: 'jahresende', title: 'Bis Jahresende', state: `Einnahmen ${euro(input.plannedIncome)}, Ausgaben ${euro(input.plannedExpense)}`, content: <>
        <Suggestion suggestions={data.suggestions} input={input} onTake={() => set({ plannedIncome: data.suggestions.income, plannedExpense: data.suggestions.expense })} />
        <div className="form-grid">
          {money('plannedIncome', 'Erwartete Einnahmen bis Jahresende', 'Noch nicht gebuchte Aufträge')}
          {money('plannedExpense', 'Noch fehlende Ausgaben', 'Kamera, Software, Fahrten, Telefon …')}
          {money('plannedDepreciation', 'Abschreibungen', 'Teure Geräte, verteilt auf mehrere Jahre')}
          {money('savedReserve', 'Schon zurückgelegt', 'Geld, das du für die Steuer beiseitegelegt hast')}
        </div>
        <Toggle checked={input.businessComplete} onValue={businessComplete => set({ businessComplete })}>Alle Geschäftsausgaben sind gebucht</Toggle>
      </>
    },
    { id: 'homeoffice', title: 'Homeoffice', state: `${plural(input.homeOfficeDays, 'Tag', 'Tage')}, ${euro(result.allowances.homeOffice)}`, content: <HomeOffice input={input} change={change} /> },
    {
      id: 'handy', title: 'Handy und Internet', state: result.allowances.shared ? euro(result.allowances.shared) + ' geschäftlich' : 'Keine Pauschale eingetragen', content: <>
        <p className="ko-muted">Nur ausfüllen, wenn du Handy und Internet nicht schon als Buchungen erfasst hast. Sonst zählen die Kosten doppelt.</p>
        <div className="form-grid">
          <Amount label="Handy und Internet im Monat" hint="Zusammen, z. B. Handyvertrag plus Internet" value={input.sharedMonthly} onValue={sharedMonthly => set({ sharedMonthly })} />
          <Count label="Davon geschäftlich in %" hint="Ehrlich schätzen und kurz notieren, warum" max={100} value={input.sharedPercent} onValue={sharedPercent => set({ sharedPercent })} />
          <Count label="Für wie viele Monate" hint="Seit du das Geschäft betreibst" max={12} value={input.sharedMonths} onValue={sharedMonths => set({ sharedMonths })} />
        </div>
      </>
    },
    { id: 'lohn', title: 'Lohn und Minijob', state: `${plural(months('actual'), 'Monat', 'Monate')} abgerechnet, ${months('planned')} geplant${missing ? ', ' + missing + ' offen' : ''}`, content: <Wages input={input} evidence={data.payrollEvidence} change={change} /> },
    {
      id: 'abzuege', title: 'Weitere Abzüge und Profil', state: (extras ? plural(extras, 'Angabe', 'Angaben') : 'Keine weiteren Abzüge') + (input.church ? ', mit Kirchensteuer' : ', ohne Kirchensteuer'), content: <>
        <Toggle checked={input.church} onValue={church => set({ church })}>Kirchensteuer (Hessen, 9 %)</Toggle>
        <div className="form-grid">
          <Select label="Krankenversicherung" value={input.insurance} onValue={insurance => set({ insurance: insurance as TaxInput['insurance'] })} options={[['statutorySickpay', 'Gesetzlich versichert mit Krankengeld'], ['statutoryNoSickpay', 'Gesetzlich ohne Krankengeld'], ['privateBasic', 'Privat, nur Basisanteil']]} />
          {money('employmentExpenses', 'Werbungskosten Hauptjob', 'Unter 1.230 € zählt die Pauschale')}
          {input.unionDues !== undefined && <Amount label="Gewerkschaftsbeitrag im Jahr" value={input.unionDues} onValue={unionDues => set({ unionDues })} />}
          {extraFields.map(([field, label]) => money(field, label))}
          <MoneyField label="Arbeitgeberanteil Rente (optional)" placeholder="wie dein Anteil" value={input.employerPension} onValue={employerPension => set({ employerPension })} />
        </div>
      </>
    }
  ];
  return (
    <Card title="Deine Angaben" flush className="tax-steps">
      <p className="ko-muted tax-pad">Klarbuch rechnet sofort mit. Gespeichert wird erst mit dem Knopf unten.</p>
      {steps.map((step, index) => <Step key={step.id} number={index + 1} title={step.title} state={step.state} open={open === step.id} onToggle={() => setQuery({ schritt: open === step.id ? null : step.id })}>{step.content}</Step>)}
    </Card>
  );
}

function Step({ number, title, state, open, onToggle, children }: { number: number; title: string; state: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null), before = useRef(open);
  // Der vorige Schritt klappt gleichzeitig zu. Ohne Nachführen läge der geöffnete am Handy außerhalb des Bildes.
  useEffect(() => { if (open && !before.current) box.current?.scrollIntoView({ block: 'start' }); before.current = open; }, [open]);
  return (
    <section className="tax-step" ref={box}>
      <h3><button type="button" className="row" aria-expanded={open} onClick={onToggle}>
        <span className="row-icon" aria-hidden="true">{number}</span><span className="row-main"><span className="row-title">{title}</span><span className="row-meta">{state}</span></span>
        <svg className="tax-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button></h3>
      {open && <div className="tax-step-body">{children}</div>}
    </section>
  );
}

/** Jahresbetrag: Leer bedeutet 0 €. So muss am Handy niemand erst „0,00“ löschen. */
function Amount({ label, hint, value, onValue }: { label: string; hint?: string | undefined; value: number; onValue: (cent: number) => void }) {
  return <MoneyField label={label} hint={hint} value={value || null} onValue={cent => onValue(cent ?? 0)} />;
}

export function Count({ label, hint, max, value, onValue }: { label: string; hint?: string; max: number; value: number; onValue: (value: number) => void }) {
  return <TextField label={label} hint={hint} inputMode="numeric" placeholder="0" autoComplete="off" value={value ? String(value) : ''} onValue={text => onValue(Number(text.replace(/\D/g, '').slice(0, 4)))} error={value > max ? 'Höchstens ' + max + '.' : null} />;
}

/** Vorschlag aus offenen Rechnungen und laufenden Abos. */
function Suggestion({ suggestions: { income, expense, openInvoices, recurring }, input, onTake }: { suggestions: Suggestions; input: TaxInput; onTake: () => void }) {
  if (!income && !expense) return null;
  const taken = input.plannedIncome === income && input.plannedExpense === expense;
  return (
    <div className="tax-suggest">
      <strong>Vorschlag aus deinen Daten</strong>
      <ul className="tax-list">
        {income > 0 && <li>Noch offen bezahlt werden {euro(income)}<small>{openInvoices.map(item => (item.customer ? item.customer + ' · ' : '') + item.number + ' ' + euro(item.open)).join(', ')}</small></li>}
        {expense > 0 && <li>Abos, die bis Dezember noch abbuchen, {euro(expense)}<small>{recurring.map(item => item.description.split(' · ')[0] + ' ' + euro(item.perMonth) + ' × ' + item.months.length).join(', ')}</small></li>}
      </ul>
      <Button small disabled={taken} onClick={onTake}>{taken ? 'Übernommen' : 'Vorschlag übernehmen'}</Button>
      <small className="ko-subtle">Zählt nur, was bis 31.12. wirklich auf dem Konto eingeht oder abgeht.</small>
    </div>
  );
}
