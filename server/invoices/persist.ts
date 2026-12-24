// Gemeinsames beim Speichern von Rechnungen: PDF samt Prüfdaten, Transaktion und Einfügen einer Zeile.
import { writeNew } from '../store/files.ts';
import type { Row } from '../store/storage.ts';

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
