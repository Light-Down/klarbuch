import { setThemeMode, useThemeMode, type ThemeMode } from '../lib/theme';

const modes: [ThemeMode, string][] = [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'System']];

export function ThemeSwitch() {
  const mode = useThemeMode();
  return (
    <div className="segment" role="group" aria-label="Darstellung">
      {modes.map(([value, name]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setThemeMode(value)}>{name}</button>)}
    </div>
  );
}
