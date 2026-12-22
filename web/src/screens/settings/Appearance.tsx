import { setThemeMode, useThemeMode, type ThemeMode } from '../../lib/theme';
import { Card, Segment } from '../../ui';

const modes: [ThemeMode, string][] = [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']];
export default function Appearance() {
  const mode = useThemeMode();
  return <Card><div className="stack"><Segment label="Darstellung" value={mode} onValue={setThemeMode} options={modes} /><p className="ko-muted">„Wie System“ folgt der Einstellung deines Handys oder Rechners.</p></div></Card>;
}
