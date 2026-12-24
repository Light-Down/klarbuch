// Was aus einem Scan geworden ist, in einem Satz.
import type { ScanAnswer } from '../../../../../server/receipts/types.ts';
import { date, euro } from '../../../lib/format.ts';
import { money } from '../logic.ts';

export interface Outcome { title: string; line: string; more: string; /** Muss sich jemand ansehen. */ look: boolean }

export function describe(answer: ScanAnswer | null): Outcome {
  if (!answer || answer.state === 'working')
    return { look: true, title: 'Dauert noch', line: '', more: 'Der Beleg ist gespeichert und wird weiter gelesen. Du findest ihn unter Belege.' };
  const { state, draft, entry, text } = answer, amount = draft?.gross ? euro(draft.gross) : answer.original ? money(answer.original, answer.currency) : '';
  const share = draft && draft.share > 0 && draft.share < 100 ? ` Geschäftlich sind ${draft.share} %, also ${euro(answer.amount)}.` : '';
  const outcomes: Record<typeof state, [title: string, more: string | null | undefined]> = {
    booked: ['Gebucht', `${draft?.description ?? ''}.${share}`],
    attached: ['An die Buchung gehängt', entry && `War schon gebucht als „${entry.description}“ am ${date(entry.date)}. Jetzt ist der Beleg dabei.`],
    waiting: ['Vorgemerkt', `${draft?.description ?? 'Beleg'}. Sobald die Abbuchung auf dem Konto ist, bucht Klarbuch und hängt den Beleg an.${share}`],
    private: ['Privat abgelegt', 'Nicht gebucht. Du findest ihn unter Belege bei „Privat abgelegt“.'],
    duplicate: ['Schon vorhanden', 'Dieser Kauf ist schon mit Beleg gebucht. Es wurde nichts doppelt eingetragen.'],
    check: ['Bitte kurz ansehen', text],
    error: ['Nicht gelesen', text],
  };
  const [title, more] = outcomes[state];
  return { title, line: draft ? [draft.vendor, amount, date(draft.date)].filter(Boolean).join(' · ') : '', more: more ?? '', look: state === 'check' || state === 'error' };
}
