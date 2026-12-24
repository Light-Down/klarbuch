// Felder eines Entwurfs: jede Änderung speichert sich nach kurzer Pause selbst. Speichern läuft nacheinander, damit die
// Versionen stimmen; hat der Server den Entwurf inzwischen selbst geändert, werden nur die eigenen Felder darübergelegt.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client.ts';
import { toast } from '../../ui';
import type { Draft, DraftFields, ReceiptState } from '../../../../server/receipts/types.ts';

const listPath = 'local/receipt-ai', pause = 600;

export function useDraftForm(item: Draft) {
  const client = useQueryClient(), [fields, setFields] = useState(item.draft!), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const known = useRef({ version: item.version, draft: item.draft! }), changes = useRef<Partial<DraftFields>>({}), timer = useRef(0), queue = useRef<Promise<boolean>>(Promise.resolve(true));

  // Neuer Stand vom Server (z. B. Euro-Betrag aus der Abbuchung): übernehmen, eigene ungespeicherte Felder behalten.
  useEffect(() => {
    if (item.version <= known.current.version || !item.draft) return;
    known.current = { version: item.version, draft: item.draft };
    setFields({ ...item.draft, ...changes.current });
  }, [item]);

  const send = useCallback(async (): Promise<boolean> => {
    const mine = changes.current;
    if (!Object.keys(mine).length) return true;
    changes.current = {}; setSaving(true);
    const save = () => api<Draft>(listPath + '/' + item.id + '/update', { body: { version: known.current.version, draft: { ...known.current.draft, ...mine } } });
    try {
      // Läuft gerade ein Neuladen, brächte es den alten Stand zurück.
      await client.cancelQueries({ queryKey: [listPath] });
      const next = await save().catch(async (reason: unknown) => {
        if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
        const fresh = (await api<ReceiptState>(listPath)).drafts.find(entry => entry.id === item.id);
        if (!fresh?.draft) throw reason;
        known.current = { version: fresh.version, draft: fresh.draft };
        return save();
      });
      known.current = { version: next.version, draft: next.draft! };
      client.setQueryData<ReceiptState>([listPath], state => state && { ...state, drafts: state.drafts.map(entry => entry.id === next.id ? next : entry) });
      setError('');
      return true;
    } catch (reason) {
      changes.current = { ...mine, ...changes.current };
      const text = reason instanceof Error ? reason.message : String(reason);
      setError(text); toast(text, 'error');
      return false;
    } finally { setSaving(false); }
  }, [client, item.id]);

  /** Speichert Offenes sofort. false, wenn das nicht ging. */
  const flush = useCallback(() => { clearTimeout(timer.current); return queue.current = queue.current.then(send); }, [send]);
  const change = useCallback((patch: Partial<DraftFields>, now = false) => {
    changes.current = { ...changes.current, ...patch };
    setFields(shown => ({ ...shown, ...patch }));
    clearTimeout(timer.current);
    if (now) void flush(); else timer.current = window.setTimeout(() => void flush(), pause);
  }, [flush]);

  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') void flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); void flush(); };
  }, [flush]);

  return { fields, change, flush, saving, error };
}
