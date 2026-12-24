// Was aus einem Scan geworden ist, in einem Satz. Texte wie bisher in scan2.js.
import { date, euro } from '../../../lib/format.ts';
import { money } from '../logic.ts';
import type { ScanAnswer } from '../types.ts';

export interface Outcome { title: string; line: string; more: string; /** Muss sich jemand ansehen. */ look: boolean }

export function describe(answer: ScanAnswer | null): Outcome {
  const draft = answer?.draft, line = draft ? [draft.vendor, draft.gross ? euro(draft.gross) : answer.original ? money(answer.original, answer.currency) : '', date(draft.date)].filter(Boolean).join(' · ') : '';
  const share = draft && draft.share > 0 && draft.share < 100 ? ` Geschäftlich sind ${draft.share} %, also ${euro(answer.amount)}.` : '';
  switch (answer?.state) {
    case 'booked': return { look: false, title: 'Gebucht', line, more: (draft?.description ?? '') + '.' + share };
    case 'attached': return { look: false, title: 'An die Buchung gehängt', line, more: answer.entry ? `War schon gebucht als „${answer.entry.description}“ am ${date(answer.entry.date)}. Jetzt ist der Beleg dabei.` : '' };
    case 'waiting': return { look: false, title: 'Vorgemerkt', line, more: `${draft?.description ?? 'Beleg'}. Sobald die Abbuchung auf dem Konto ist, bucht Klarbuch und hängt den Beleg an.${share}` };
    case 'private': return { look: false, title: 'Privat abgelegt', line, more: 'Nicht gebucht. Du findest ihn unter Belege bei „Privat abgelegt“.' };
    case 'duplicate': return { look: false, title: 'Schon vorhanden', line, more: 'Dieser Kauf ist schon mit Beleg gebucht. Es wurde nichts doppelt eingetragen.' };
    case 'check': return { look: true, title: 'Bitte kurz ansehen', line, more: answer.text };
    case 'error': return { look: true, title: 'Nicht gelesen', line, more: answer.text };
    default: return { look: true, title: 'Dauert noch', line: '', more: 'Der Beleg ist gespeichert und wird weiter gelesen. Du findest ihn unter Belege.' };
  }
}
