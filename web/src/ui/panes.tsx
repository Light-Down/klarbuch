// Liste und Einzelansicht: am Rechner nebeneinander, am Handy je eine eigene Ansicht mit Rückweg.
import { useSyncExternalStore, type ReactNode } from 'react';
import { Link } from './controls';
import './panes.css';

const wide = matchMedia('(min-width: 1100px)');
const subscribe = (listener: () => void) => { wide.addEventListener('change', listener); return () => wide.removeEventListener('change', listener); };
/** true, wenn Liste und Einzelansicht nebeneinander passen. */
export const useWide = () => useSyncExternalStore(subscribe, () => wide.matches);

/** list wird nur gezeichnet, wenn sie zu sehen ist. So lädt das Handy in der Einzelansicht nichts Unnötiges. */
export function Panes({ list, label, children }: { list: ReactNode; label: string; children: ReactNode }) {
  const both = useWide();
  return <div className="panes">{both && <nav className="panes-list" aria-label={label}>{list}</nav>}<div className="panes-detail">{children}</div></div>;
}

export function PaneHead({ title, lead, back, backName, children }: { title: ReactNode; lead?: ReactNode; back: string; backName: string; children?: ReactNode }) {
  return (
    <header className="pane-head">
      <Link to={back} className="pane-back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>{backName}</Link>
      <div className="page-head"><div><h1>{title}</h1>{lead && <p className="ko-muted">{lead}</p>}</div>{children && <div className="page-actions">{children}</div>}</div>
    </header>
  );
}
