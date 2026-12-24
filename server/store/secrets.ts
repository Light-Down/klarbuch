import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, readJson, sha, type Store } from './storage.ts';
import { errorInfo, fail, now, uuid } from '../app/common.ts';

const exec = promisify(execFile);
export interface Vault {
  get(id: string): Promise<string | null>;
  set(id: string, value: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Zugänge: über die Schnittstelle nur beschreibbar. Weder Protokoll noch übertragbare Einstellungen enthalten sie. */
export function secretVault(dataRoot: string, scope: string): Vault {
  const checked = (value: unknown) => {
    if (typeof value !== 'string' || !value || value.length > 8192 || value.includes('\0')) fail('Ungültiger Zugang.');
    return value;
  };
  if (process.platform === 'linux') {
    const dir = path.join(dataRoot, 'private-credentials');
    const file = (id: string) => path.join(dir, sha(JSON.stringify([scope, id])) + '.json');
    return {
      async get(id) {
        try { return readJson(file(id)); }
        catch (e) { return errorInfo(e).code === 'ENOENT' ? null : fail('Der lokale Zugangsspeicher ist nicht erreichbar.', 503); }
      },
      async set(id, value) {
        checked(value);
        try {
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          atomicJson(file(id), value);
        } catch { fail('Der Zugang konnte nicht im lokalen Zugangsspeicher gespeichert werden.', 503); }
      },
      async remove(id) {
        try { fs.rmSync(file(id), { force: true }); }
        catch { fail('Der Zugang konnte nicht aus dem lokalen Zugangsspeicher gelöscht werden.', 503); }
      },
    };
  }
  const service = 'de.markolenberg.klarbuch.' + scope + '.' + sha(dataRoot).slice(0, 16);
  const security = (command: string, id: string, ...rest: string[]) =>
    exec('/usr/bin/security', [command, '-s', service, '-a', id, ...rest], { maxBuffer: 16384 });
  const missing = 44;
  return {
    async get(id) {
      try { return (await security('find-generic-password', id, '-w')).stdout.trimEnd(); }
      catch (e) { return errorInfo(e).code === missing ? null : fail('Der Mac-Schlüsselbund ist nicht erreichbar.', 503); }
    },
    async set(id, value) {
      checked(value);
      try { await security('add-generic-password', id, '-U', '-w', value); }
      catch { fail('Der Zugang konnte nicht im Mac-Schlüsselbund gespeichert werden.', 503); }
    },
    async remove(id) {
      try { await security('delete-generic-password', id); }
      catch (e) { if (errorInfo(e).code !== missing) fail('Der Zugang konnte nicht aus dem Mac-Schlüsselbund gelöscht werden.', 503); }
    },
  };
}

export type Settings = ReturnType<typeof settingsStore>;
export const settingsStore = (store: Pick<Store, 'sqlite'>) => ({
  get(key: string): any {
    const row = store.sqlite.prepare('SELECT value FROM settings WHERE key=?').get(key);
    return row ? JSON.parse(String(row.value)) : null;
  },
  set(key: string, value: unknown) {
    store.sqlite
      .prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value));
  },
  remove(key: string) {
    store.sqlite.prepare('DELETE FROM settings WHERE key=?').run(key);
  },
  list(prefix: string): any[] {
    const rows = store.sqlite.prepare('SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key').all(prefix + '%');
    return rows.map(row => ({ key: row.key, ...JSON.parse(String(row.value)) }));
  },
  audit(entity: string, id: string, action: string, value: unknown) {
    store.sqlite
      .prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)')
      .run(uuid(), entity, id, action, null, JSON.stringify(value) ?? null, '', now());
  },
});
