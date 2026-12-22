import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRead } from '../api/client';
import { environment } from '../lib/environment';
import { dateTime } from '../lib/format';
import { followLink, pathOf } from '../lib/router';
import { AskButton, AskHost, Spark } from '../screens/ki/ask/AskButton';
import { openAsk } from '../screens/ki/ask/store';
import { allItems, areas, Icon, isScreen, mobileItems, oldView, settingsItem, type NavItem } from './areas';
import { useBadges } from './badges';
import { EnvironmentPicker } from './EnvironmentPicker';
import { Logo } from './Logo';
import { NavLink } from './NavLink';
import { openScan, ScanHost } from './Scan';
import { ThemeSwitch } from './ThemeSwitch';

const areaOf = (screen: string) => areas.find(area => area.groups.flat().some(item => item.id === screen)) ?? areas[0]!;

function SaveState() {
  const { data, isError } = useRead('local/status');
  if (isError) return <span className="save-state save-state-bad">Nicht erreichbar</span>;
  if (!data) return null;
  if (data.backupError) return <span className="save-state save-state-bad">Sicherung fehlgeschlagen</span>;
  return data.lastBackup && <span className="save-state">Gesichert {dateTime(data.lastBackup.at)}</span>;
}

const scanIcon = <Icon><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" /></Icon>;

export function Shell({ screen, children }: { screen: string; children: ReactNode }) {
  const [areaId, setAreaId] = useState(() => areaOf(screen).id), badges = useBadges(), sheet = useRef<HTMLDialogElement>(null);
  const area = areas.find(item => item.id === areaId)!, name = allItems.find(item => item.id === screen)?.name ?? 'Neue Ansicht';
  const old = <a className="button" href={oldView(isScreen(screen) ? screen : undefined)}>Zurück zur alten Ansicht</a>;
  const closeSheet = () => sheet.current?.close();
  const link = (item: NavItem, onFollow?: () => void) => <NavLink key={item.id} item={item} current={item.id === screen} badge={badges[item.id]} {...(onFollow && { onFollow })} />;

  useEffect(() => { document.title = [name, 'Klarbuch', ...(environment.testing ? [environment.label] : [])].join(' · '); }, [name]);
  useEffect(() => {
    // Das Blatt „Mehr“ gibt es nur am Handy (shell.css). Unsichtbar geöffnet würde es die Seite sperren.
    const mobile = matchMedia('(max-width: 900px)'), close = () => { if (!mobile.matches) sheet.current?.close(); };
    mobile.addEventListener('change', close); return () => mobile.removeEventListener('change', close);
  }, []);
  useEffect(() => { setAreaId(areaOf(screen).id); }, [screen]);

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="home" href={pathOf('')} onClick={followLink}><Logo /></a>
        <div className="segment segment-wide" role="group" aria-label="Arbeitsbereich">
          {areas.map(item => <button key={item.id} type="button" aria-pressed={item.id === areaId} onClick={() => setAreaId(item.id)}>{item.name}</button>)}
        </div>
        <nav className="nav" aria-label={area.name}>
          {area.groups.map((group, index) => <div className="nav-group" key={index}>{group.map(item => link(item))}</div>)}
        </nav>
        <div className="sidebar-bottom">{old}{link(settingsItem)}</div>
      </aside>

      <header className="topbar">
        <a className="home only-mobile" href={pathOf('')} onClick={followLink}><Logo /></a>
        <span className="topbar-name">{name}</span>
        <AskButton />
        <SaveState />
        <button type="button" className="topbar-scan only-desktop" aria-label="Beleg scannen" title="Beleg scannen" onClick={openScan}>{scanIcon}<span>Scannen</span></button>
        <div className="only-desktop"><ThemeSwitch /></div>
        {environment.testing && <span className="test-badge">{environment.label}</span>}
        <EnvironmentPicker />
      </header>

      <main>{children}</main>

      <nav className="bottom-bar" aria-label="Hauptbereiche">
        {mobileItems.slice(0, 2).map(item => link(item))}
        <button type="button" className="scan-button" aria-label="Beleg scannen" onClick={openScan}>{scanIcon}</button>
        {mobileItems.slice(2).map(item => link(item))}
        <button type="button" className="nav-link" aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
          <Icon><path d="M4 7h16M4 12h16M4 17h16" /></Icon><span className="nav-name">Mehr</span>
        </button>
      </nav>
      <dialog className="sheet" ref={sheet} aria-label="Weitere Bereiche" onClick={event => { if (event.target === sheet.current) closeSheet(); }}>
        <div className="sheet-body">
          <button type="button" className="nav-link ask-entry" onClick={() => { closeSheet(); openAsk(); }}><Spark /><span className="nav-name">Frag Klarbuch</span></button>
          {areas.map(item => <section key={item.id}><h2>{item.name}</h2>{item.groups.flat().filter(entry => !(mobileItems as NavItem[]).includes(entry)).map(entry => link(entry, closeSheet))}</section>)}
          <section>{link(settingsItem, closeSheet)}</section>
          <ThemeSwitch />
          {old}
          <button type="button" className="button button-quiet" onClick={closeSheet}>Schließen</button>
        </div>
      </dialog>
      <ScanHost />
      <AskHost area={areaId} />
    </div>
  );
}
