// @ts-nocheck
// Laufzeit-Zustand (letzter Abruf, letzter Termin, Zähler): liegt als Datei neben der Datenbank,
// nicht in ihr. So ändert ein Abruf ohne neue Daten den Datenstand nicht und löst keine Sicherung aus.
import fs from 'node:fs';
import path from 'node:path';
import { atomicJson } from '../store/storage.ts';
export function runtimeState(dataRoot, name) {
  const dir = path.join(dataRoot, 'laufzeit'), file = path.join(dir, name + '.json');
  let cache = null;
  const read = () => { if (!cache) { try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { cache = {}; } } return cache; };
  return {
    get: () => ({ ...read() }),
    set(patch) { cache = { ...read(), ...patch }; try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); atomicJson(file, cache); } catch (e) { console.error('Laufzeit-Zustand ' + name + ':', e.message); } }
  };
}
// Teilt einen Patch in Laufzeit-Felder (Datei) und echte Einstellungen (Datenbank). Die Datenbank wird nur
// geschrieben, wenn sich dort wirklich etwas ändert; alte Laufzeit-Felder verschwinden dabei aus ihr.
export function splitSettings({ settings, key, runtime, volatile }) {
  const stored = () => settings.get(key) || {};
  return {
    read: () => ({ ...stored(), ...runtime.get() }),
    save(patch) {
      const rt = {}, db = {};
      for (const [k, v] of Object.entries(patch)) (volatile.includes(k) ? rt : db)[k] = v;
      if (Object.keys(rt).length) runtime.set(rt);
      if (!Object.keys(db).length) return;
      const old = stored(), next = { ...old, ...db };
      for (const k of volatile) { if (k in next && !(k in runtime.get())) runtime.set({ [k]: next[k] }); delete next[k]; }
      if (JSON.stringify(next) !== JSON.stringify(old)) settings.set(key, next);
    }
  };
}
