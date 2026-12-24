// Kleinunternehmer-Grenzen: Anzeige und Angaben dazu, gleich für Übersicht, Steuern, Jahresübersicht und Einstellungen.
import { useState, type ReactNode } from 'react';
import { api, useAction } from '../../api/client';
import { euro, euroWhole } from '../../lib/format';
import { Button, Callout, Dialog, Meter, MoneyField, TextField } from '../../ui';
import type { TurnoverLimit } from '../../../../server/tax/model.ts';
import { limits, limitStates, turnoverText } from './rules';
import './limits.css';

export { limitStates, turnoverText, type TurnoverLimit };

/** Balken mit Betrag und Grenze darüber. */
export const LimitBar = ({ name, value, limit, warn, label = name, children }: { name: string; value: number; limit: number; warn: boolean; label?: string; children: ReactNode }) => (
  <div className="ko-meter">
    <div className="limit-head"><span>{name}</span><span className="num"><b>{euroWhole(value)}</b> <span className="ko-muted">von {euroWhole(limit)}</span></span></div>
    <Meter label={label} value={Math.max(0, value)} max={limit} warn={warn} />
    {children}
  </div>
);

/** Balken je Grenze. facts zeigt zusätzlich Vorjahr und eigene Steuerplanung. */
export function LimitMeters({ tax, facts }: { tax: TurnoverLimit; facts?: boolean }) {
  const state = limitStates[tax.status], ready = tax.status !== 'unconfigured';
  return (
    <div className="limits">
      {!ready ? <p className="ko-muted">Umsatz {tax.year} bisher: <span className="num">{euroWhole(tax.current)}</span>. {state.text}</p> : <>
        {tax.status !== 'ok' && <Callout tone={state.tone}><p>{state.text}</p></Callout>}
        {limits(tax).map(item => (
          <LimitBar key={item.name} {...item}>
            <div className="ko-meter__legend"><span>{item.meaning}</span><span>{item.value > item.limit ? <b className="num--neg">{euroWhole(item.value - item.limit)} drüber</b> : 'Noch ' + euroWhole(item.limit - item.value) + ' Luft'}</span></div>
            {item.notes.map(note => <p key={note.text} className={note.bad ? 'limit-note num--neg' : 'limit-note ko-muted'}>{note.text}</p>)}
          </LimitBar>
        ))}
      </>}
      {facts && <dl className="limit-facts"><div><dt>Umsatz im Vorjahr</dt><dd className="num">{euro(tax.prior)}</dd></div><div><dt>Steuern noch zurücklegen (deine eigene Schätzung)</dt><dd className="num">{euro(tax.reserve)}</dd></div></dl>}
      <p className="limit-note ko-subtle">{tax.status === 'ok' && state.text + ' '}Zählt nur Zahlungen, die in Klarbuch zugeordnet sind. Das ersetzt keine steuerliche Prüfung.</p>
    </div>
  );
}

type Fields = { startYear: string; priorTurnover: number | null; estimatedTax: number | null; paidAdvances: number | null };
/** Die vier Angaben eines Jahres. Sie gehen immer zusammen an den Server, sonst löscht er die fehlenden. */
export function useLimitForm(tax: TurnoverLimit, onDone?: () => void) {
  const [base, setBase] = useState<Fields>({ startYear: String(tax.config.startYear ?? ''), priorTurnover: tax.config.priorTurnover ?? tax.previousRecorded, estimatedTax: tax.config.estimatedTax ?? 0, paidAdvances: tax.config.paidAdvances ?? 0 });
  const [value, setValue] = useState(base), [checked, setChecked] = useState(false), startYear = Number(value.startYear);
  const badYear = !/^\d{4}$/.test(value.startYear) || startYear < 1900 || startYear > tax.year, bad = (cent: number | null) => cent === null || cent < 0;
  const save = useAction(() => api('tax?year=' + tax.year, { body: { ...value, startYear } }), { success: 'Kleinunternehmer-Grenzen gespeichert.', onDone: () => { setBase(value); onDone?.(); } });
  const money = (key: 'priorTurnover' | 'estimatedTax' | 'paidAdvances') => ({ value: value[key], onValue: (cent: number | null) => setValue(now => ({ ...now, [key]: cent })), error: checked && bad(value[key]) ? 'Bitte einen Betrag ab 0 € eingeben.' : null });
  return {
    save, dirty: JSON.stringify(value) !== JSON.stringify(base),
    submit: () => { setChecked(true); if (!badYear && ![value.priorTurnover, value.estimatedTax, value.paidAdvances].some(bad)) void save.run(); },
    fields: <>
      <TextField label="Gründungsjahr" hint="Das Jahr, in dem du dein Gewerbe angemeldet hast." inputMode="numeric" maxLength={4} value={value.startYear} onValue={next => setValue(now => ({ ...now, startYear: next }))} error={checked && badYear ? 'Bitte ein Jahr bis ' + tax.year + ' eingeben.' : null} />
      <MoneyField label={'Umsatz im Vorjahr ' + (tax.year - 1)} hint={'Vollständig, auch was nicht in Klarbuch steht. Gebucht sind ' + euro(tax.previousRecorded) + '.'} {...money('priorTurnover')} />
      <MoneyField label="Geschätzte Steuern im Jahr" {...money('estimatedTax')} />
      <MoneyField label="Gezahlte Vorauszahlungen" {...money('paidAdvances')} />
      <p className="ko-muted full">Im Gründungsjahr liegt die Grenze bei 25.000 €. Danach gelten höchstens 25.000 € im Vorjahr und 100.000 € im laufenden Jahr. Die Steuerplanung ist deine eigene Schätzung.</p>
    </>
  };
}

/** Knopf für den Kartenkopf samt Dialog. */
export function LimitButton({ tax }: { tax: TurnoverLimit }) {
  const [open, setOpen] = useState(false);
  return <><Button small onClick={() => setOpen(true)}>{tax.status === 'unconfigured' ? 'Einrichten' : 'Ändern'}</Button>{open && <LimitDialog tax={tax} onClose={() => setOpen(false)} />}</>;
}

function LimitDialog({ tax, onClose }: { tax: TurnoverLimit; onClose: () => void }) {
  const { save, dirty, submit, fields } = useLimitForm(tax, onClose);
  return (
    <Dialog title={'Kleinunternehmer-Grenzen ' + tax.year} onClose={onClose} onSubmit={submit} busy={save.busy} dirty={dirty} footer={<><Button onClick={onClose} disabled={save.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={save.busy}>Speichern</Button></>}>
      <div className="form-grid">{fields}</div>
    </Dialog>
  );
}
