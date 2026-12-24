// Bausteine, die Buchungen, Anlagen, Berichte, Übersicht und Finanzen gemeinsam nutzen.
import type { Entry } from '../../api/types';
import { monthNames } from '../../lib/format';
import { Money } from '../../ui';

export const EntryMoney = ({ entry }: { entry: Pick<Entry, 'type' | 'amount'> }) => (
  <Money cent={entry.type === 'income' ? entry.amount : -entry.amount} signed />
);

const two = (index: number) => String(index + 1).padStart(2, '0');
/** Monat 'JJJJ-MM' aus Jahr und Nummer (0 bis 11). */
export const monthKey = (year: number | string, index: number) => year + '-' + two(index);
/** Alle Monate als Auswahl, Werte '01' bis '12'. */
export const monthOptions = monthNames.map((name, index) => [two(index), name] as const);
/** Weg zu einer Buchung. */
export const entryPath = (id: string) => 'entries?id=' + encodeURIComponent(id);
