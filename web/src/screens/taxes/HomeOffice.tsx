// Homeoffice-Tage als Kalender: Antippen trägt einen Tag ein oder nimmt ihn wieder heraus.
import { useState } from 'react';
import { date, monthNames, today } from '../../lib/format';
import { Callout } from '../../ui';
import { HOME_OFFICE_MAX_DAYS, monthDays, toggleHomeDay } from './input';
import { Count, type Change } from './Inputs';
import type { TaxInput } from './types';

export function HomeOffice({ input, change }: { input: TaxInput; change: Change }) {
  const now = today(), [month, setMonth] = useState(() => input.year === Number(now.slice(0, 4)) ? Number(now.slice(5, 7)) - 1 : 0);
  const { offset, days } = monthDays(input.year, month), dates = new Set(input.homeOfficeDates), total = input.homeOfficeDays, open = total - dates.size, here = days.filter(day => dates.has(day)).length;
  const name = monthNames[month] + ' ' + input.year;
  return (
    <>
      <p className="ko-muted">Tippe die Tage an, an denen du überwiegend zu Hause am Geschäft gearbeitet hast. Hast du fürs Geschäft keinen anderen Arbeitsplatz, zählt auch ein Tag, an dem du beim Hauptjob oder beim Kunden warst. Es zählen 6 € pro Tag, höchstens 210 Tage. Das Finanzamt kann die Daten verlangen.</p>
      <div className="tax-home">
        <div className="tax-home-head">
          <button type="button" className="ko-btn ko-btn--secondary ko-btn--icon" aria-label="Vorheriger Monat" disabled={month === 0} onClick={() => setMonth(month - 1)}>‹</button>
          <strong aria-live="polite">{name}</strong>
          <button type="button" className="ko-btn ko-btn--secondary ko-btn--icon" aria-label="Nächster Monat" disabled={month === 11} onClick={() => setMonth(month + 1)}>›</button>
        </div>
        <div className="tax-home-grid" role="group" aria-label={'Homeoffice-Tage im ' + name}>
          {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(day => <span key={day} className="ko-subtle" aria-hidden="true">{day}</span>)}
          {days.map((day, index) => <button key={day} type="button" style={index === 0 ? { gridColumnStart: offset + 1 } : undefined} className={day === now ? 'tax-today' : undefined} aria-pressed={dates.has(day)} aria-label={index + 1 + '. ' + monthNames[month]} disabled={day > now && !dates.has(day)} onClick={() => change(value => toggleHomeDay(value, day))}>{index + 1}</button>)}
        </div>
      </div>
      {open > 0 ? <Callout tone="warn">{dates.size} von {total} Tagen haben ein Datum. {open === 1 ? 'Einer fehlt' : open + ' fehlen'} noch als Nachweis.{here > 0 && ` Im ${monthNames[month]}: ${here}.`}</Callout>
        : <p>{dates.size ? `Alle ${dates.size} Tage sind mit Datum eingetragen.` : 'Noch kein Tag eingetragen.'}{here > 0 && ` Im ${monthNames[month]}: ${here}.`}</p>}
      <Count label="Homeoffice-Tage im Jahr" max={HOME_OFFICE_MAX_DAYS} value={total} onValue={homeOfficeDays => change(value => ({ ...value, homeOfficeDays }))} hint={total < Math.min(HOME_OFFICE_MAX_DAYS, dates.size) ? 'Im Kalender stehen ' + dates.size + ' Tage. Gerechnet wird mindestens mit diesen.' : 'Zählt beim Antippen im Kalender von selbst mit. Du kannst auch zuerst nur die Anzahl eintragen.'} />
      {dates.size > 0 && <details className="tax-details"><summary>Alle eingetragenen Tage</summary><p>{input.homeOfficeDates.map(date).join(', ')}</p></details>}
    </>
  );
}
