// Zeigt am Handy Belege, Rechnungen und Verträge über der Seite, mit „Zurück“. Welche Links hierher führen: lib/files.ts.
import { useEffect, useState } from 'react';
import { catchFileLinks, setFileViewer, type OpenFile } from '../lib/files';
import { Button, Dialog, Skeleton } from '../ui';

type Loaded = { kind: 'image' | 'pdf' | 'other'; url: string; file: File } | { kind: 'page'; html: string } | { kind: 'error'; text: string } | null;

function nameOf(answer: Response, type: string) {
  const named = /filename\*=UTF-8''([^;]+)/i.exec(answer.headers.get('content-disposition') ?? '');
  try { if (named) return decodeURIComponent(named[1]!); } catch { /* Name unlesbar: Ersatzname */ }
  return 'Datei' + (type.includes('pdf') ? '.pdf' : type.includes('png') ? '.png' : type.startsWith('image/') ? '.jpg' : '');
}

function useLoaded(address: string): Loaded {
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    const stop = new AbortController(); let url = '';
    setLoaded(null);
    void (async () => {
      try {
        const answer = await fetch(address, { signal: stop.signal }), type = answer.headers.get('content-type') ?? '';
        if (!answer.ok) throw new Error(((await answer.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Die Datei konnte nicht geladen werden.');
        if (type.startsWith('text/html')) { const html = await answer.text(); if (!stop.signal.aborted) setLoaded({ kind: 'page', html }); return; }
        const blob = await answer.blob(); if (stop.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setLoaded({ kind: type.startsWith('image/') ? 'image' : type.startsWith('application/pdf') ? 'pdf' : 'other', url, file: new File([blob], nameOf(answer, type), { type: blob.type }) });
      } catch (error) {
        if (!stop.signal.aborted) setLoaded({ kind: 'error', text: error instanceof TypeError ? 'Klarbuch ist gerade nicht erreichbar.' : (error as Error).message });
      }
    })();
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url); };
  }, [address]);
  return loaded;
}

function FileViewer({ url, title, onClose }: OpenFile & { onClose: () => void }) {
  const loaded = useLoaded(url), [large, setLarge] = useState(false), [broken, setBroken] = useState(false);
  const file = loaded && 'file' in loaded ? loaded.file : null;
  return (
    <Dialog title={title} wide onClose={onClose} footer={<>
      <Button onClick={onClose}>Zurück</Button>
      {file && navigator.canShare?.({ files: [file] }) && <Button onClick={() => { navigator.share({ files: [file] }).catch(() => {}); }}>Teilen oder sichern</Button>}
    </>}>
      <div className="viewer">
        {!loaded ? <Skeleton lines={5} />
          : loaded.kind === 'error' ? <p role="alert">{loaded.text}</p>
          : loaded.kind === 'page' ? <iframe title={title} sandbox="" srcDoc={loaded.html} />
          : loaded.kind === 'pdf' ? <iframe title={title} src={loaded.url + '#view=FitH'} />
          : loaded.kind === 'image' && !broken ? <button type="button" className={large ? 'viewer-image viewer-large' : 'viewer-image'} aria-label={large ? 'Verkleinern' : 'Vergrößern'} onClick={() => setLarge(!large)}><img src={loaded.url} alt={title} onError={() => setBroken(true)} /></button>
          : <p>Für diese Datei gibt es keine Vorschau.</p>}
      </div>
    </Dialog>
  );
}

/** Liegt einmal im Rahmen. */
export function FileHost() {
  const [open, setOpen] = useState<OpenFile | null>(null);
  useEffect(() => {
    setFileViewer(setOpen); document.addEventListener('click', catchFileLinks);
    return () => { setFileViewer(null); document.removeEventListener('click', catchFileLinks); };
  }, []);
  return open && <FileViewer {...open} onClose={() => setOpen(null)} />;
}
