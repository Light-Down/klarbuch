import { followLink, pathOf } from '../lib/router';
import { loadScreen } from '../screens';
import { Icon, type NavItem } from './areas';
import type { Badge } from './badges';

export function NavLink({ item, current, badge, onFollow }: { item: NavItem; current: boolean; badge: Badge | undefined; onFollow?: () => void }) {
  return (
    <a className="nav-link" href={pathOf(item.id)} aria-current={current ? 'page' : undefined}
      onPointerDown={() => { loadScreen(item.id).catch(() => {}); }}
      onClick={event => { followLink(event); onFollow?.(); }}>
      <Icon>{item.icon}</Icon>
      <span className="nav-name">{item.name}</span>
      {badge && badge.count > 0 && <span className={badge.warn ? 'badge badge-warn' : 'badge'} aria-label={badge.label}>{badge.count}</span>}
    </a>
  );
}
