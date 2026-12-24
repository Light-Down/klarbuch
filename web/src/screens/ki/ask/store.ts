// Gespräch mit „Frag Klarbuch“. Liegt außerhalb von React, damit es beim Schließen des Fensters und beim Wechsel des
// Bildschirms erhalten bleibt. Ein Neuladen der Seite beginnt ein neues Gespräch.
import { useSyncExternalStore } from 'react';
import { api, ApiError } from '../../../api/client.ts';
import { toast } from '../../../ui/toast';
import { withoutHints } from './parse.ts';

export interface Turn { id: number; question: string; answer?: string; error?: string; needsKey?: boolean }
interface Ask { open: boolean; busy: boolean; draft: string; turns: Turn[] }

let state: Ask = { open: false, busy: false, draft: '', turns: [] }, next = 1, running: AbortController | null = null;
const listeners = new Set<() => void>();
const set = (changes: Partial<Ask>) => { state = { ...state, ...changes }; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useAsk = () => useSyncExternalStore(subscribe, () => state);
export const openAsk = () => set({ open: true });
export const closeAsk = () => set({ open: false });
export const setDraft = (draft: string) => set({ draft });

export async function ask(text: string) {
  const question = text.trim(); if (!question || state.busy) return;
  const id = next++, control = running = new AbortController();
  const history = state.turns.flatMap(turn => turn.answer ? [{ q: turn.question, a: withoutHints(turn.answer) }] : []).slice(-6);
  set({ busy: true, draft: '', turns: [...state.turns, { id, question }] });
  let result: Partial<Turn>;
  try {
    const { answer } = await api<{ answer: string }>('local/ask', { body: { question, history }, signal: control.signal });
    result = answer ? { answer } : { error: 'Klarbuch hat keine Antwort bekommen. Bitte noch einmal fragen.' };
  } catch (error) {
    if (control.signal.aborted) return;
    const message = error instanceof Error ? error.message : 'Klarbuch konnte gerade nicht antworten.';
    result = { error: message, needsKey: error instanceof ApiError && error.status < 500 && message.includes('Claude-Schlüssel') };
  }
  // „Neues Gespräch“ während der Antwort: Sie gehört nicht mehr hierher.
  if (control.signal.aborted) return;
  running = null;
  set({ busy: false, turns: state.turns.map(turn => turn.id === id ? { ...turn, ...result } : turn) });
  if (!state.open) toast(result.answer ? 'Frag Klarbuch hat geantwortet.' : 'Frag Klarbuch konnte nicht antworten.', result.answer ? 'ok' : 'error');
}

/** Stellt eine gescheiterte Frage noch einmal. */
export function askAgain(turn: Turn) {
  if (state.busy) return;
  set({ turns: state.turns.filter(item => item.id !== turn.id) });
  void ask(turn.question);
}

export function newConversation() {
  running?.abort(); running = null;
  set({ busy: false, turns: [], draft: '' });
}
