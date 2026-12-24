import { useEffect, useRef, useState } from 'react';
import { api } from '../../../api/client';
import { Status } from '../../../ui';
import { Icon } from '../parts';
import type { InvoiceKind } from './brands';
import type { StoredData } from './draft';
import { PaperFrame } from './PaperFrame';

/** Fertiges Blatt vom Server, kurz nach der letzten Eingabe. Speichert nichts und vergibt keine Nummer. ready: genug Angaben für ein Blatt. */
export function Preview({ data, kind, ready, hint }: { data: StoredData; kind: InvoiceKind; ready: boolean; /** Was noch fehlt, wenn es kein Blatt gibt. */ hint?: string | undefined }) {
  const [html, setHtml] = useState(''), [problem, setProblem] = useState<string | null>(null), [loading, setLoading] = useState(false);
  const body = JSON.stringify({ data, kind }), first = useRef(true);
  useEffect(() => {
    if (!ready) { setLoading(false); setProblem(null); return; }
    const stop = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const answer = await api<{ html: string }>('local/invoice-preview', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, signal: stop.signal });
        setHtml(answer.html); setProblem(null); setLoading(false);
      } catch (error) {
        if (stop.signal.aborted) return;
        setProblem(error instanceof Error ? error.message : 'Vorschau gerade nicht möglich.'); setLoading(false);
      }
    }, first.current ? 0 : 600);
    first.current = false;
    return () => { clearTimeout(timer); stop.abort(); };
  }, [body, ready]);
  const status = !ready ? null : problem ? <Status tone="warn">{problem}</Status> : loading ? <Status>Wird aktualisiert …</Status> : <Status tone="ok">Aktuell, ohne Rechnungsnummer</Status>;
  return (
    <section className="invoice-preview" aria-label="Rechnungsvorschau">
      <div className="preview-head"><h2>Vorschau</h2><span aria-live="polite">{status}</span></div>
      {ready && html
        ? <div className={loading || problem ? 'preview-paper preview-old' : 'preview-paper'}><PaperFrame html={html} title="Vorschau der Rechnung" width={820} /></div>
        : <div className="preview-empty">
          <Icon name="doc" />
          <p>{ready ? 'Die Vorschau wird erstellt …' : hint ?? 'Die Vorschau erscheint, sobald Kunde und eine Leistung eingetragen sind.'}</p>
        </div>}
    </section>
  );
}
