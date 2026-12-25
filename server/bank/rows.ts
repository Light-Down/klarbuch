// Statuswechsel der Bankumsätze und Notizen dazu, gemeinsam für Buchen und Abgleich.
import { randomBytes } from 'node:crypto';
import type { currentDb } from '../store/storage.ts';
import type { TxRow } from './shared.ts';

type BankDb = ReturnType<typeof currentDb>;

/** Ändert einen Umsatz nur, wenn er noch den Stand from hat. Buchungen reservieren ihn so mit „booking“, nie doppelt. */
export const txMover =
  (db: BankDb, stamp: () => string) =>
  (
    id: string,
    from: TxRow['status'],
    to: TxRow['status'],
    values: { decision?: object | null; suggestion?: object; result?: object } = {},
  ) => {
    const fields = Object.entries(values),
      set = fields.map(([name]) => `,${name}=?`).join('');
    const sql = `UPDATE bank_transactions SET status=?,updated=?,version=version+1${set} WHERE id=? AND status=?`;
    return db.prepare(sql).run(to, stamp(), ...fields.map(([, value]) => value && JSON.stringify(value)), id, from).changes === 1;
  };

type NoteKind = 'gebucht' | 'frage' | 'plan';
/** Notizen von Claude an Mark: gebucht (was automatisch passiert ist), frage (braucht Mark), plan (Zusammenfassung eines Abrufs). */
export const bankNotes = (db: BankDb, stamp: () => string) => ({
  add(kind: NoteKind, title: string, text: string, txId: string | null = null, receiptId: string | null = null) {
    const at = stamp();
    db.prepare('INSERT INTO ai_notes (id,created,kind,title,text,tx_id,receipt_id,status,updated) VALUES (?,?,?,?,?,?,?,?,?)').run(
      randomBytes(12).toString('hex'),
      at,
      kind,
      title.slice(0, 160),
      text.slice(0, 1500),
      txId,
      receiptId,
      kind === 'frage' ? 'open' : 'done',
      at,
    );
  },
  /** Eine Frage zu einem Umsatz ist erledigt, sobald der Umsatz gebucht oder aussortiert ist, egal auf welchem Weg. */
  close(txId: string) {
    db.prepare("UPDATE ai_notes SET status='done',updated=? WHERE tx_id=? AND status='open'").run(stamp(), txId);
  },
  closeSettled() {
    const settled = "SELECT id FROM bank_transactions WHERE status IN ('booked','ignored')";
    db.prepare(`UPDATE ai_notes SET status='done',updated=? WHERE status='open' AND tx_id IN (${settled})`).run(stamp());
  },
});
