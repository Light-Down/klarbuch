// Änderungen auf den Finanzseiten. Gebucht wird hier nichts, alle Wege liegen unter /api/local/finance.
import { api } from '../../api/client.ts';

const post = (path: string, body: object = {}) => api<{ ok: true }>('local/finance/' + path, { body });
export const act = (item: string, body: { action: string } & Record<string, unknown>) => post('items/' + item, body);
export const answer = (question: string, action: string) => post('questions/' + question, { action });
export const addItem = (body: object) => post('items', body);
export const addPlan = (body: object) => post('plans', body);
export const changePlan = (plan: string, body: { action: string } & Record<string, unknown>) => post('plans/' + plan, body);
export const setCategory = (key: string, category: string) => post('merchant', { key, category });
export async function sortWithAi() {
  const result = await api<{ sorted: number; unavailable?: boolean }>('local/finance/ai-sort', { body: {} });
  if (result.unavailable) throw Error('Haiku ist gerade nicht erreichbar (kein Schlüssel oder Tageslimit erreicht).');
  return result.sorted;
}
