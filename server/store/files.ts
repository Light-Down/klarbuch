import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha } from './storage.ts';

export interface FoundFile { name: string; path: string }
/** Alle Dateien unter dir, nach Namen sortiert; name ist der Pfad ab prefix. Verknüpfungen sind nicht erlaubt. */
export function listFiles(dir: string, prefix = ''): FoundFile[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  return entries.flatMap(entry => {
    if (entry.isSymbolicLink()) throw Error('Links in Daten- und Archivordnern sind nicht erlaubt.');
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(file, prefix + entry.name + '/') : [{ name: prefix + entry.name, path: file }];
  });
}
/** Die Jahresordner (JJJJ) in dir. */
export const yearFolders = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /^\d{4}$/.test(name)).sort() : []);
export const fileSha = (file: string) => sha(fs.readFileSync(file));

export function makeDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw Error('Unsicherer Ablageordner.');
}
/** Schreibt eine neue Datei ganz oder gar nicht und ersetzt nie eine vorhandene. */
export function writeNew(file: string, bytes: string | Uint8Array) {
  makeDir(path.dirname(file));
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
  try {
    fs.linkSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
/** Kopiert in die Ablage. Liegt dort schon etwas anderes, ist das ein Fehler und wird nicht überschrieben. */
export function copyExact(source: string, target: string) {
  const bytes = fs.readFileSync(source);
  if (!fs.existsSync(target)) writeNew(target, bytes);
  else if (fileSha(target) !== sha(bytes)) throw Error('Eine vorhandene Archivdatei wurde verändert: ' + path.basename(target));
}
