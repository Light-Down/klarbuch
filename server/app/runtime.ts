// Laufzeit-Zustand (letzter Abruf, letzter Termin, Zähler): liegt als Datei neben der Datenbank,
// nicht in ihr. So ändert ein Abruf ohne neue Daten den Datenstand nicht und löst keine Sicherung aus.
import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, readJson } from '../store/storage.ts';
import type { Settings } from '../store/secrets.ts';
import { errorInfo } from './common.ts';

type Values = Record<string, any>;
export type RuntimeState = ReturnType<typeof runtimeState>;
export function runtimeState(dataRoot: string, name: string) {
  const dir = path.join(dataRoot, 'laufzeit'), file = path.join(dir, name + '.json');
  let cache: Values | null = null;
  const read = (): Values => { if (!cache) { try { cache = readJson(file); } catch { cache = {}; } } return cache!; };
  return {
    get: (): Values => ({ ...read() }),
    set(patch: Values) { cache = { ...read(), ...patch }; try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); atomicJson(file, cache); } catch (e) { console.error('Laufzeit-Zustand ' + name + ':', errorInfo(e).message); } }
  };
}
// Teilt einen Patch in Laufzeit-Felder (Datei) und echte Einstellungen (Datenbank). Die Datenbank wird nur
// geschrieben, wenn sich dort wirklich etwas ändert; alte Laufzeit-Felder verschwinden dabei aus ihr.
export function splitSettings({ settings, key, runtime, volatile }: { settings: Pick<Settings, 'get' | 'set'>; key: string; runtime: RuntimeState; volatile: string[] }) {
  const stored = (): Values => settings.get(key) || {};
  return {
    read: (): Values => ({ ...stored(), ...runtime.get() }),
    save(patch: Values) {
      const rt: Values = {}, db: Values = {};
      for (const [k, v] of Object.entries(patch)) (volatile.includes(k) ? rt : db)[k] = v;
      if (Object.keys(rt).length) runtime.set(rt);
      if (!Object.keys(db).length) return;
      const old = stored(), next: Values = { ...old, ...db };
      for (const k of volatile) { if (k in next && !(k in runtime.get())) runtime.set({ [k]: next[k] }); delete next[k]; }
      if (JSON.stringify(next) !== JSON.stringify(old)) settings.set(key, next);
    }
  };
}
