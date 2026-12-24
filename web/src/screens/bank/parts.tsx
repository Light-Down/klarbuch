// Kleine Teile, die Karte, Blatt und Listen gemeinsam haben.
import { Money, SearchField, Segment } from '../../ui';
import { addDays, date, dateShort, euro, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { isChanged, sentence, type Decision } from './decision';
import type { BankState, Tx } from './types';

export const nameOf = (tx: Tx) => tx.title || tx.party || tx.text || 'Ohne Namen';
const isTransfer = (tx: Tx) => tx.title === 'Umbuchung';
export const dayName = (day: string) => day === today() ? 'heute' : day === addDays(today(), -1) ? 'gestern' : dateShort(day);
export const initial = (tx: Tx) => nameOf(tx).replace(/[^\p{L}\d]/gu, '').charAt(0).toUpperCase() || '?';

/** Umbuchungen zwischen eigenen Konten sind weder Einnahme noch Ausgabe. */
export const Amount = ({ tx }: { tx: Tx }) => isTransfer(tx) ? <span className="num">± {euro(Math.abs(tx.amount))}</span> : <Money cent={tx.amount} signed />;

/** Wofür, über welchen Dienst und wann, in einer Zeile. */
export const about = (tx: Tx, day: string) => [tx.what, tx.via && 'über ' + tx.via, day].filter(Boolean).join(' · ');
/** Kopf im Blatt: der Betrag groß, darunter die Kurzfassung. */
export const Sum = ({ tx }: { tx: Tx }) => <div className="bank-sum"><strong><Amount tx={tx} /></strong><span className="ko-muted">{about(tx, date(tx.date))}</span></div>;

/** Umschalter und Suche über einer Liste. Beides steht in der Adresse, 'alle' heißt ohne Filter. */
export function Filter<K extends string>({ label, kinds, kind, searchLabel, search }: { label: string; kinds: readonly (readonly [K, string])[]; kind: K; searchLabel: string; search: string }) {
  return (
    <div className="bank-filter">
      <Segment label={label} value={kind} options={kinds} onValue={art => setQuery({ art: art === 'alle' ? null : art })} />
      <SearchField label={searchLabel} placeholder="Name, Zweck oder Betrag" value={search} onValue={q => setQuery({ q })} />
    </div>
  );
}

export const doneText = (tx: Tx) => tx.status === 'booked' ? (tx.result?.number ? 'Zahlung zu ' + tx.result.number : 'gebucht') : tx.decision?.kind === 'skip' ? 'schon erfasst' : 'privat';

/** Kurzfassung für die Liste der eindeutigen Vorschläge. */
export function shortPlan(d: Decision, tx: Tx) {
  if (d.kind === 'invoice') return 'Zahlung zu ' + (tx.suggestion?.number ?? 'Rechnung');
  if (d.kind === 'income') return 'Einnahme, ' + d.category;
  if (d.kind === 'expense' && d.share > 0) return d.category + ', ' + d.share + ' % geschäftlich';
  return d.kind === 'skip' ? 'Schon erfasst' : 'Privat';
}

function Sentence({ tx, d, state }: { tx: Tx; d: Decision; state: BankState }) {
  const invoice = d.kind === 'invoice' ? state.invoices.find(item => item.id === d.invoiceId) : undefined;
  if (d.kind === 'invoice') {
    if (!invoice) return <>Zahlungseingang zu einer Rechnung. <b className="bank-ask">Welche?</b></>;
    const rest = invoice.remaining - tx.amount;
    return <>Passt zu <b>{invoice.number}</b> ({invoice.customer}, offen {euro(invoice.remaining)}). {rest > 0 ? <>Danach sind noch {euro(rest)} offen.</> : 'Die Rechnung wird als bezahlt markiert.'}</>;
  }
  if (d.kind === 'income') return <>Als <b>Einnahme, {d.category}</b> buchen.</>;
  if (d.kind === 'expense' && d.share > 0) return <>Als <b>{d.category}, {d.share} % geschäftlich</b> buchen.</>;
  if (d.kind === 'skip') return <><b>Schon erfasst</b>. Wird nicht doppelt gebucht.</>;
  return <><b>Privat</b>. Kommt nicht in die Buchhaltung.</>;
}

/** Der Vorschlag als ganzer Satz: was passiert, wenn man auf die Hauptaktion tippt, und warum. */
export function Plan({ tx, d, state }: { tx: Tx; d: Decision; state: BankState }) {
  const s = tx.suggestion, changed = isChanged(tx, d), quiet = d.kind === 'private' || d.kind === 'skip';
  return (
    <p className={'ko-suggest bank-plan' + (quiet ? ' bank-plan-quiet' : '')}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>
      <span><Sentence tx={tx} d={d} state={state} />{changed ? <span className="ko-muted"> Von dir geändert.</span> : <>
        {s?.reason && (s.ask || !quiet) && <> {sentence(s.reason)}</>}
        {s?.note && <span className="bank-note"> {sentence(s.note)}</span>}
      </>}</span>
    </p>
  );
}
