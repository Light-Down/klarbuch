// Dateien (Belege, Rechnungen, Verträge) am Handy in der App zeigen statt in einem neuen Tab: Als App vom Startbildschirm
// öffnet das iPhone sie sonst an Stelle der Seite, und von dort führt kein Weg zurück. Anzeige: shell/FileViewer.tsx.
export interface OpenFile { url: string; title: string }

const touch = () => (navigator as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(pointer: coarse)').matches;
const filePaths = [/^\/invoice\/./, /^\/api\/(file|documents|audit-file)\/./, /^\/api\/local\/.+\/(file|pdf|e-invoice|payment-statement|payment-confirmation)$/];
const titleOf = (path: string) => path.startsWith('/invoice/') || path.includes('/invoices/') ? 'Rechnung' : path.includes('/contracts/') ? 'Vertrag' : path.includes('/documents/') ? 'Dokument' : 'Beleg';

let show: ((file: OpenFile) => void) | null = null;
/** Nur für shell/FileViewer.tsx. */
export const setFileViewer = (next: typeof show) => { show = next; };

/** true: Die App zeigt die Datei selbst. */
function showInside(address: string) {
  const url = new URL(address, location.origin);
  if (!show || !touch() || url.origin !== location.origin || !filePaths.some(pattern => pattern.test(url.pathname))) return false;
  show({ url: url.pathname + url.search, title: titleOf(url.pathname) });
  return true;
}

/** Aus einem Menü heraus, wo es keinen Link gibt. */
export function openFile(url: string) { if (!showInside(url)) window.open(url, '_blank', 'noopener'); }

/** Fängt Links mit target="_blank" auf eigene Dateien ab. Andere Adressen öffnet weiter der Browser. */
export function catchFileLinks(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[target="_blank"]') : null;
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (showInside(link.href)) event.preventDefault();
}
