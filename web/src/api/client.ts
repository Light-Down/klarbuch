import { QueryClient, useQuery } from '@tanstack/react-query';
import type { Invoice, InvoiceData, Reads } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'ApiError'; }
}

/** Liest einen bekannten Weg. Fehlertexte des Servers sind schon für Menschen geschrieben und werden übernommen. */
export async function read<P extends keyof Reads>(path: P, signal?: AbortSignal): Promise<Reads[P]> {
  let response: Response;
  try { response = await fetch('/api/' + path, { signal: signal ?? null, headers: { Accept: 'application/json' } }); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('Klarbuch ist gerade nicht erreichbar.', 0);
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const text = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : 'Die Daten konnten nicht geladen werden.';
    throw new ApiError(text, response.status);
  }
  return await response.json() as Reads[P];
}

export const useRead = <P extends keyof Reads>(path: P) => useQuery({ queryKey: [path], queryFn: ({ signal }) => read(path, signal) });

export const createQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Ein zweiter Versuch hilft nur, wenn der Server nicht antwortet oder selbst einen Fehler meldet.
      retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500)
    }
  }
});

export const invoiceData = (invoice: Invoice) => JSON.parse(invoice.data) as InvoiceData;
