// Nachgebaute Bank für Tests: Schlüssel, Umsätze wie von Enable Banking und Zeilen direkt in der Datenbank.
import { generateKeyPairSync } from 'node:crypto';
import { berlinDate } from '../../server/store/storage.ts';

export const today = berlinDate();
/** Tag vor n Tagen, negativ in der Zukunft. */
export const day = n => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
export { publicKey };
export const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
/** Verbundenes Konto für die Einstellung bank/config. */
export const account = { uid: 'acc-1', iban: 'DE89370400440532013000', name: 'Mark' };

/** Umsatz, wie ihn die Bank liefert. Ohne Angabe eine gebuchte Abbuchung von gestern. */
export function bankTx(values) {
  const { ref, amount, party, text, date, dir, status } = { date: day(1), dir: 'DBIT', status: 'BOOK', ...values }, income = dir === 'CRDT';
  return {
    entry_reference: ref, transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: dir, status, booking_date: date,
    creditor: income ? null : { name: party }, debtor: income ? { name: party } : null,
    debtor_account: income ? { iban: 'DE02120300000000202051' } : null, remittance_information: text ? [text] : [],
  };
}
/** Offener Umsatz direkt in der Datenbank. Die Kennung ist 32-mal dasselbe Zeichen. */
export function addTx(db, sign, { amount, party, text = '', date = '2026-11-30' }) {
  const id = sign.repeat(32), at = new Date().toISOString();
  db.prepare(`INSERT INTO bank_transactions (id,account,date,amount,currency,status,party,iban,text,created,updated)
    VALUES (?,'acc-1',?,?,'EUR','open',?,'',?,?,?)`).run(id, date, amount, party, text, at, at);
  return id;
}
