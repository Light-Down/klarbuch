import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApi, useRead } from '../api/client';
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
import { useRefreshOnOpen } from './refresh';
import { ThemeSwitch } from './ThemeSwitch';

const areaOf = (screen: string) => areas.find(area => area.groups.flat().some(item => item.id === screen)) ?? areas[0]!;

const backupArea = 'settings?bereich=sicherung';
/** Zustand der Sicherung. Fehler sind auch am Handy zu sehen und führen zu „Ablage & Sicherung“. */
function SaveState() {
  const { data, isError } = useRead('local/status');
  if (isError) return <span className="save-state save-state-bad" role="status">Nicht erreichbar</span>;
  if (!data) return null;
  const problem = data.backupError ? 'Sicherung fehlgeschlagen' : data.archiveError ? 'Ablage prüfen' : (data as { driveRoot?: string | null }).driveRoot && data.driveError ? 'Drive-Kopie prüfen' : null;
  if (problem) return <a className="save-state save-state-bad" href={pathOf(backupArea)} onClick={followLink} aria-label={problem}><span className="save-state-long">{problem}</span><span className="save-state-short">Prüfen</span></a>;
  return data.lastBackup && <a className="save-state" href={pathOf(backupArea)} onClick={followLink}>Gesichert {dateTime(data.lastBackup.at)}</a>;
}

/** Schild der Testumgebung. Liegen echte Daten darin, steht das dabei. */
function TestBadge() {
  const { data } = useApi<{ info: { sourceAt: string } | null }>('local/live-copy');
  return <a className="test-badge" href={pathOf('settings?bereich=daten')} onClick={followLink} title={data?.info ? 'Echte Daten vom ' + dateTime(data.info.sourceAt) : 'Echte Daten übernehmen'}>{environment.label}{data?.info && <span className="test-badge-real">mit echten Daten</span>}</a>;
}

export function Shell({ screen, children }: { screen: string; children: ReactNode }) {
  const [areaId, setAreaId] = useState(() => areaOf(screen).id), badges = useBadges(), sheet = useRef<HTMLDialogElement>(null);
  const area = areas.find(item => item.id === areaId)!, name = allItems.find(item => item.id === screen)?.name ?? 'Neue Ansicht';
  const old = <a className="button" href={oldView(isScreen(screen) ? screen : undefined)}>Zurück zur alten Ansicht</a>;
  const closeSheet = () => sheet.current?.close();
  const link = (item: NavItem, onFollow?: () => void) => <NavLink key={item.id} item={item} current={item.id === screen} badge={badges[item.id]} {...(onFollow && { onFollow })} />;

  useRefreshOnOpen();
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
        <div className="only-desktop"><ThemeSwitch /></div>
        {environment.testing && <TestBadge />}
        <EnvironmentPicker />
      </header>

      <main>{children}</main>

      <nav className="bottom-bar" aria-label="Hauptbereiche">
        {mobileItems.map(item => link(item))}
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
      <AskHost area={areaId} />
    </div>
  );
}
