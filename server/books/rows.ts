// Gemeinsames für Buchungen und Anlagen: Zeilen anlegen, ändern und stornieren, immer mit Versionsprüfung und Protokoll.
import { audit, changed, fail } from '../app/common.ts';
import type { Db, Row } from '../store/storage.ts';

export interface Entry {
  id: string;
  date: string;
  description: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  note: string;
  file_key: string | null;
  file_name: string | null;
  created: string;
  version: number;
  archived: number;
  classification: 'operating' | 'asset' | 'private';
  turnover: number;
}
export interface Asset {
  id: string;
  name: string;
  date: string;
  cost: number;
  business_percent: number;
  years: number;
  method: 'linear' | 'immediate' | 'pending';
  entry_id: string | null;
  note: string;
  version: number;
  archived: number;
  created: string;
}
type Table = 'entries' | 'assets' | 'documents';

/** Bedingung: Die Zeile hat noch die gelesene Version. Platzhalter sind id und version. */
export const unchanged = (table: Table) => `EXISTS (SELECT 1 FROM ${table} WHERE id=? AND version=? AND archived=0)`;
export function insert(db: Db, table: Table, row: object) {
  const columns = Object.keys(row);
  return db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`).bind(...Object.values(row));
}
export function update<T extends { id: string }>(db: Db, table: Table, row: T, columns: (keyof T & string)[], version: number) {
  return db
    .prepare(`UPDATE ${table} SET ${columns.map(name => name + '=?')} WHERE id=? AND version=? AND archived=0`)
    .bind(...columns.map(name => row[name]), row.id, version);
}
export const rowById = <T = Row>(db: Db, table: string, id: unknown) => db.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(id).first<T>();
/** Diese Buchungen gehören zu einer Rechnungszahlung und werden nur dort korrigiert. */
export const isPaymentEntry = (id: string) => id.startsWith('invpay:') || id.startsWith('payment:');

export async function readReason(request: Request, missing: string): Promise<string> {
  const { reason } = await request.json();
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) fail(missing);
  return reason;
}
/** Storniert oder archiviert eine Zeile; false, wenn sie inzwischen geändert wurde. */
export async function archiveRow(
  db: Db,
  table: Table,
  entity: string,
  action: string,
  old: { id: string; version: number },
  reason: string,
) {
  const after = { ...old, archived: 1, version: old.version + 1 };
  const result = await db.batch([
    audit(db, entity, old.id, action, old, after, reason, unchanged(table), [old.id, old.version]),
    update(db, table, after, ['archived', 'version'], old.version),
  ]);
  return changed(result[1]);
}
