// Gemeinsames für Rechnungs-PDFs auf der Platte: Fingerabdruck der Rechnung und Dateien, die nie überschrieben werden.
import fs from 'node:fs';
import path from 'node:path';
import { sha, type Row } from '../store/storage.ts';

/** Woran eine gespeicherte PDF ihre Rechnung wiedererkennt (dieselbe Regel wie in server/app/services.ts). */
export const identity = ({ number, kind, total, data }: Row) => sha(JSON.stringify({ number, kind, total, data }));

const folderFor = (file: string) => fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
export function writeNew(file: string, bytes: Uint8Array | string) {
  folderFor(file);
  fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
}
export function copyNew(from: string, to: string) {
  folderFor(to);
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
}
export function writePdf(file: string, pdf: Uint8Array, meta: object) {
  writeNew(file, pdf);
  writeNew(file + '.json', JSON.stringify(meta));
}

export function inTransaction(db: { exec(sql: string): void }, work: () => void) {
  db.exec('BEGIN');
  try {
    work();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
/** Fügt eine Zeile ein, die Schlüssel sind die Spalten. Mit condition nur, wenn sie zutrifft. */
export function insertSql(table: string, row: Row, condition = '') {
  const columns = Object.keys(row), marks = columns.map(() => '?').join(',');
  return `INSERT INTO ${table} (${columns.join(',')}) ` + (condition ? `SELECT ${marks} WHERE ${condition}` : `VALUES (${marks})`);
}
