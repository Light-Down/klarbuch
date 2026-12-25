// Zugriff auf die vorhandenen /api-Wege: Lesen (useApi), Ändern (api + useAction). Pfade immer ohne führendes „/api/“.
import { QueryClient, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { connectionLost, connectionWorks } from '../lib/connection.ts';
import { toast } from '../ui/toast';
import type { Invoice, InvoiceData, Reads } from './types.ts';

export class ApiError extends Error {
  /** body: vollständige Antwort des Servers, z. B. { error, duplicate: true } bei 409. */
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown> = {}) { super(message); this.name = 'ApiError'; }
}

/** Antworten, die src/start/start.js schon beim Laden der Seite angefordert hat. Jede gilt einmal und nur kurz. */
const early = (window as { klarbuchVorab?: { at: number; answers: Record<string, Promise<Response>> } }).klarbuchVorab;
async function takeEarly(path: string) {
  const answer = early?.answers[path]; if (!answer) return null;
  delete early.answers[path];
  try { return Date.now() - early.at < 15_000 ? (await answer).ok ? await answer : null : null; } catch { return null; }
}

/** Womit gerade gearbeitet wird. Der Server merkt sich daraus Arbeitstage am Rechner. Ein iPad gibt sich als Mac aus. */
const device = /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'phone' : 'pc';
const unreachable = 'Klarbuch ist gerade nicht erreichbar.';
interface Options { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }

/** Fragt den Server. Objekte gehen als JSON, FormData als Formular. Fehlertexte des Servers sind schon für Menschen geschrieben. */
export async function request(path: string, { method, body, headers = {}, signal }: Options = {}): Promise<Response> {
  const raw = body === undefined || body instanceof FormData || body instanceof Blob || typeof body === 'string';
  const reading = body === undefined && (method ?? 'GET') === 'GET';
  let response: Response;
  try {
    response = (reading && await takeEarly(path)) || await fetch('/api/' + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'), signal: signal ?? null,
      // Die Kennung erlaubt dem Server, Daten zu packen und reines Lesen an der Warteschlange vorbeizulassen.
      headers: { Accept: 'application/json', ...(reading ? {} : { 'X-Klarbuch-Geraet': device }), ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: raw ? body as BodyInit : JSON.stringify(body) })
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    connectionLost();
    // Beim Ändern ist offen, ob der Server es noch bekommen hat. Deshalb nie von selbst wiederholen und es sagen.
    throw new ApiError(reading ? unreachable : unreachable + ' Prüfe nachher kurz, ob es noch angekommen ist, bevor du es wiederholst.', 0);
  }
  connectionWorks();
  if (response.ok) return response;
  const answer: unknown = await response.json().catch(() => null), fields = answer && typeof answer === 'object' ? answer as Record<string, unknown> : {};
  throw new ApiError(typeof fields.error === 'string' ? fields.error : 'Das hat nicht geklappt. Bitte erneut versuchen.', response.status, fields);
}

export async function api<T = unknown>(path: string, options?: Options): Promise<T> {
  const response = await request(path, options);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

type ReadOptions<T> = Omit<UseQueryOptions<T, Error>, 'queryKey' | 'queryFn'>;
/** Liest einen beliebigen Weg: useApi<Lead[]>('local/crm/leads'). Gleicher Pfad heißt gleicher Zwischenspeicher. */
export const useApi = <T>(path: string, options?: ReadOptions<T>) => useQuery<T, Error>({ queryKey: [path], queryFn: ({ signal }) => api<T>(path, { signal }), ...options });
/** Wie useApi, für die Wege, die mehrere Bildschirme brauchen und in types.ts beschrieben sind. */
export const useRead = <P extends keyof Reads>(path: P, options?: ReadOptions<Reads[P]>) => useApi<Reads[P]>(path, options);

interface ActionOptions<R> {
  /** Meldung nach Erfolg. */
  success?: string | ((result: R) => string);
  onDone?: (result: R) => void;
  /** Eigene Fehlerbehandlung. Gibt sie true zurück, erscheint keine Fehlermeldung. */
  onError?: (error: Error) => boolean | void;
}
/**
 * Eine Änderung: const save = useAction((x: Entry) => api('entries', { body: x }), { success: 'Gespeichert' }).
 * Ein zweiter Klick während des Laufs wird ignoriert. Danach laden alle sichtbaren Daten neu.
 * run() liefert das Ergebnis oder undefined bei einem Fehler; der Fehlertext steht auch in `error`.
 */
export function useAction<A extends unknown[], R>(work: (...args: A) => Promise<R>, options: ActionOptions<R> = {}) {
  const client = useQueryClient(), running = useRef(false), latest = useRef({ work, options });
  const [busy, setBusy] = useState(false), [error, setError] = useState<Error | null>(null);
  latest.current = { work, options };
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    if (running.current) return undefined;
    running.current = true; setBusy(true); setError(null);
    try {
      const result = await latest.current.work(...args), { success, onDone } = latest.current.options;
      void client.invalidateQueries();
      if (success) toast(typeof success === 'function' ? success(result) : success);
      onDone?.(result);
      return result;
    } catch (reason) {
      const problem = reason instanceof Error ? reason : new Error(String(reason));
      setError(problem);
      // Auch nach einem Fehler neu laden: Der Server kann die Änderung schon angenommen haben.
      void client.invalidateQueries();
      if (!latest.current.options.onError?.(problem)) toast(problem.message, 'error');
      return undefined;
    } finally { running.current = false; setBusy(false); }
  }, [client]);
  return { run, busy, error, reset: () => setError(null) };
}

export const createQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Bekanntes eine Stunde behalten: Beim Zurückkehren steht es sofort da und wird im Hintergrund aufgefrischt.
      gcTime: 60 * 60_000,
      // Klarbuch läuft am Rechner auch ohne Internet. Ob es erreichbar ist, zeigt die Anfrage selbst (lib/connection.ts).
      networkMode: 'always',
      // Ein zweiter Versuch hilft nur, wenn der Server nicht antwortet oder selbst einen Fehler meldet.
      retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500)
    }
  }
});

export const invoiceData = (invoice: Pick<Invoice, 'data'>) => JSON.parse(invoice.data) as InvoiceData;
