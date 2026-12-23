// Blatt „Mehr“ am Handy: oben das Häufigste zum Anlegen, darunter alle Bildschirme, die unten keinen festen Platz haben.
import { useRef, type ReactNode } from 'react';
import { followLink, pathOf } from '../lib/router';
import { Spark } from '../screens/ki/ask/AskButton';
import { openAsk } from '../screens/ki/ask/store';
import { useModal } from '../ui/modal';
import { areas, Icon, mobileItems, moreItems, settingsItem, type NavItem } from './areas';
import { openScan } from './Scan';
import { ThemeSwitch } from './ThemeSwitch';

export const scanIcon = <Icon><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" /></Icon>;

export function MoreSheet({ onClose, link, old }: { onClose: () => void; link: (item: NavItem, onFollow: () => void) => ReactNode; old: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), fixed: NavItem[] = mobileItems;
  useModal(box, onClose);
  const create = (to: string, name: string, icon: ReactNode) => <a className="quick" href={pathOf(to)} onClick={event => { followLink(event); onClose(); }}>{icon}<span>{name}</span></a>;
  const act = (run: () => void, name: string, icon: ReactNode) => <button type="button" className="quick" onClick={() => { onClose(); run(); }}>{icon}<span>{name}</span></button>;
  // Das Bankkonto steht vorn: Dort gibt es am häufigsten etwas zu prüfen.
  const groups = [...areas.map(area => ({ name: area.name, items: area.groups.flat().filter(item => !fixed.includes(item)).sort((a, b) => Number(b.id === 'bank') - Number(a.id === 'bank')) })), { name: 'Klarbuch', items: [settingsItem, ...moreItems] }];
  return (
    <dialog className="sheet" ref={box} aria-label="Mehr" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === box.current) onClose(); }}>
      <div className="sheet-head"><h2>Mehr</h2><button type="button" className="dialog-close" aria-label="Schließen" onClick={onClose}>×</button></div>
      <div className="sheet-body">
        <div className="quick-row" role="group" aria-label="Schnell anlegen und fragen">
          {create('invoices/new', 'Neue Rechnung', <Icon><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9M12 11v6m-3-3h6M17 2v6m-3-3h6" /></Icon>)}
          {create('entries?neu=expense', 'Neue Buchung', <Icon><path d="M12 5v14M5 12h14" /></Icon>)}
          {act(openScan, 'Beleg scannen', scanIcon)}
          {act(openAsk, 'Frag Klarbuch', <Spark />)}
        </div>
        {groups.map(group => <section key={group.name} aria-label={group.name}><h3>{group.name}</h3><div className="sheet-links">{group.items.map(item => link(item, onClose))}</div></section>)}
        <ThemeSwitch />
        {old}
      </div>
    </dialog>
  );
}
