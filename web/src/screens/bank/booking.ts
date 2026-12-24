// Umsätze buchen, aussortieren und zurückholen.
import { api, ApiError, useAction } from '../../api/client.ts';
import { toast } from '../../ui';
import type { Decision } from './decision.ts';
import type { BookResult, Tx } from './types.ts';

export interface Item { tx: Tx; decision: Decision | { kind: 'private'; reason: string } }

// Buchungen laufen nacheinander. So kann man schon die nächste Karte antippen, während die vorige noch gebucht wird.
let last: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => undefined);
  return next;
}

async function send(items: Item[]): Promise<BookResult> {
  const sum: BookResult = { booked: 0, ignored: 0, errors: [] };
  // Der Server nimmt höchstens 200 Umsätze auf einmal.
  for (let at = 0; at < items.length; at += 100) {
    const part = await api<BookResult>('local/bank/book', { body: { items: items.slice(at, at + 100).map(({ tx, decision }) => ({ id: tx.id, decision })) } });
    sum.booked += part.booked; sum.ignored += part.ignored; sum.errors.push(...part.errors);
  }
  if (!sum.booked && !sum.ignored) throw new ApiError([...new Set(sum.errors)].join(' ') || 'Es wurde nichts gebucht.', 409);
  if (sum.errors.length) toast([...new Set(sum.errors)].join(' '), 'error');
  return sum;
}

export const useBook = (onDone: (items: Item[], result: BookResult) => void) => {
  const action = useAction(async (items: Item[]) => ({ items, result: await inOrder(() => send(items)) }), { onDone: ({ items, result }) => onDone(items, result) });
  return { ...action, run: (items: Item[]) => action.run(items) };
};
export const useReopen = (onDone?: () => void) => useAction((id: string) => api('local/bank/' + id + '/reopen', { body: {} }), { success: 'Der Umsatz ist wieder offen.', onDone: () => onDone?.() });
