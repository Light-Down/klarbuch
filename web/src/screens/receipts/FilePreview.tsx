// Zeigt einen Beleg groß an: Bild oder PDF direkt auf der Seite, alles andere als Link. Die Datei kommt per fetch und
// wird als blob:-Adresse eingebettet, weil der Server das Einbetten seiner eigenen Adressen verbietet (frame-ancestors).
import { useEffect, useState } from 'react';
import { request } from '../../api/client';
import { Button, Dialog, Skeleton } from '../../ui';

type Shown = { kind: 'image' | 'pdf' | 'other'; url: string } | { kind: 'error'; text: string } | null;

function useFile(address: string, attempt: number): Shown {
  const [shown, setShown] = useState<Shown>(null);
  useEffect(() => {
    const stop = new AbortController(); let url = '';
    setShown(null);
    request(address.replace(/^\/api\//, ''), { signal: stop.signal, headers: { Accept: '*/*' } }).then(answer => answer.blob()).then(blob => {
      if (stop.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setShown({ kind: blob.type.startsWith('image/') ? 'image' : blob.type.startsWith('application/pdf') ? 'pdf' : 'other', url });
    }).catch((error: unknown) => { if (!stop.signal.aborted) setShown({ kind: 'error', text: error instanceof Error ? error.message : 'Die Datei konnte nicht geladen werden.' }); });
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url); };
  }, [address, attempt]);
  return shown;
}

/** url: Adresse der Datei, z. B. /api/file/<id>. name: Dateiname für Vorlesehilfen. */
export function FilePreview({ url, name }: { url: string; name: string }) {
  const [attempt, setAttempt] = useState(0), [large, setLarge] = useState(false), [broken, setBroken] = useState(false), file = useFile(url, attempt);
  useEffect(() => setBroken(false), [file]);
  const embed = file?.kind === 'pdf' && navigator.pdfViewerEnabled !== false;
  return (
    <figure className="file-preview">
      <div className="file-stage">
        {!file ? <Skeleton lines={5} />
          : file.kind === 'error' ? <div className="ko-empty"><strong>Beleg nicht geladen</strong><p>{file.text}</p><Button small onClick={() => setAttempt(attempt + 1)}>Erneut versuchen</Button></div>
          : file.kind === 'image' && !broken ? <button type="button" className="file-image" aria-label="Beleg vergrößern" onClick={() => setLarge(true)}><img src={file.url} alt={'Beleg ' + name} onError={() => setBroken(true)} /></button>
          : embed ? <iframe className="file-pdf" title={'Beleg ' + name} src={file.url + '#view=FitH&toolbar=0&navpanes=0'} />
          : <div className="ko-empty"><strong>{name}</strong><p>{file.kind === 'pdf' ? 'Dieser Browser zeigt PDFs nur in einem eigenen Tab.' : 'Für diese Datei gibt es keine Vorschau.'}</p></div>}
      </div>
      <figcaption>
        <a className="ko-btn ko-btn--secondary ko-btn--sm" href={url} target="_blank" rel="noopener">Original öffnen</a>
        {file?.kind === 'image' && !broken && <Button small kind="ghost" onClick={() => setLarge(true)}>Vergrößern</Button>}
      </figcaption>
      {large && file?.kind === 'image' && <Dialog title="Beleg" wide onClose={() => setLarge(false)}><div className="file-large"><img src={file.url} alt={'Beleg ' + name} /></div></Dialog>}
    </figure>
  );
}
