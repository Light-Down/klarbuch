import { followLink, pathOf } from '../lib/router';
import { loadScreen, screens } from '../screens';
import { Icon, oldView, type NavItem } from './areas';
import type { Badge } from './badges';

/** Führt zum neuen Bildschirm, wenn es ihn schon gibt, sonst zum selben Bildschirm in der alten Ansicht. */
export function NavLink({ item, current, badge, onFollow }: { item: NavItem; current: boolean; badge: Badge | undefined; onFollow?: () => void }) {
  const isNew = Boolean(screens[item.id]);
  return (
    <a className="nav-link" href={isNew ? pathOf(item.id) : oldView(item.id)} aria-current={current ? 'page' : undefined} title={isNew ? undefined : item.name + ' in der alten Ansicht öffnen'}
      onPointerDown={() => { if (isNew) loadScreen(item.id).catch(() => {}); }}
      onClick={event => { followLink(event); onFollow?.(); }}>
      <Icon>{item.icon}</Icon>
      <span className="nav-name">{item.name}</span>
      {badge && badge.count > 0 && <span className={badge.warn ? 'badge badge-warn' : 'badge'} aria-label={badge.label}>{badge.count}</span>}
    </a>
  );
}
