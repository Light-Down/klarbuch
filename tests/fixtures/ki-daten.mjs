// Erfundene Rückfragen, Regeln und Verbrauchszahlen für den KI-Bildschirm (Test und Fotos), direkt in die Wegwerf-Datenbank.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hex = (n, length) => n.toString(16).padStart(length, '0');
export const noteId = n => 'c1' + hex(n, 22);
export const txId = n => 'c1' + hex(n, 30);

export function seedKi({ dataDir }) {
  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'current.json'), 'utf8')).id, db = new DatabaseSync(path.join(dataDir, 'states', state, 'klarbuch.sqlite'));
  db.exec('PRAGMA busy_timeout=5000');
  const now = new Date(), day = back => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now - back * 864e5)), at = minutes => new Date(now - minutes * 6e4).toISOString();
  const tx = (n, back, amount, party, text, status = 'open', suggestion = null, decision = null) => db.prepare('INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,suggestion,decision,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(txId(n), 'beispiel', day(back), amount, 'EUR', party, '', text, status, suggestion && JSON.stringify(suggestion), decision && JSON.stringify(decision), at(0), at(0));
  const note = (n, minutes, kind, title, text, tx = null) => db.prepare('INSERT INTO ai_notes (id,created,kind,title,text,tx_id,status,updated) VALUES (?,?,?,?,?,?,?,?)').run(noteId(n), at(minutes), kind, title, text, tx, kind === 'frage' ? 'open' : 'done', at(minutes));

  tx(1, 1, -3999, 'Funknetz Beispiel', 'Mobilfunk Dezember', 'open', { kind: 'expense', category: 'Büro & Telefon', description: 'Funknetz Beispiel (Handy)', share: 20 });
  tx(2, 2, -8450, 'Technikhaus Muster', 'Kartenzahlung', 'open', { kind: 'expense', category: 'Material & Waren', description: 'Technikhaus Muster', share: 100 });
  tx(3, 3, 9000, 'Lena Muster', 'Anzahlung Shooting', 'open', { kind: 'income', category: 'Dienstleistungen', description: 'Anzahlung Lena Muster', share: 100 });
  note(1, 30, 'frage', 'Funknetz Beispiel: -39,99 €', 'Das sieht nach deinem Handyvertrag aus. Soll ich wie sonst 20 % geschäftlich buchen?', txId(1));
  note(2, 40, 'frage', 'Technikhaus Muster: -84,50 €', 'Kamera- oder Technikkauf: geschäftlich oder privat?', txId(2));
  note(3, 50, 'frage', 'Lena Muster: 90,00 €', 'Ich finde keine offene Rechnung mit diesem Betrag. Bitte unter Bankkonto prüfen und bestätigen.', txId(3));
  note(4, 60, 'frage', 'Beispielbank: Freigabe läuft bald ab', 'Die Verbindung zum Bankkonto muss bald erneuert werden.');
  note(5, 90, 'gebucht', 'Thea Muster: 349,00 € zu Rechnung gebucht', 'Der Betrag stimmt genau und der Name passt.');
  for (let i = 0; i < 60; i++) note(100 + i, 200 + i * 300, 'plan', 'Automatischer Abruf: ' + (i % 4) + ' neue Umsätze', 'Nichts Auffälliges.');

  // Dreimal gleich zugeordnet: Daraus macht der Server Regelvorschläge.
  for (let i = 0; i < 3; i++) {
    tx(20 + i, 10 + i * 30, -1190, 'Wolkendienst Beispiel', 'Abo', 'booked', null, { kind: 'expense', category: 'Software & Abos', description: 'Wolkendienst Abo', share: 100 });
    tx(30 + i, 12 + i * 30, -2500, 'Sportverein Muster', 'Beitrag', 'ignored', null, { kind: 'private', reason: 'privat' });
  }
  tx(40, 1, -1190, 'Wolkendienst Beispiel', 'Abo');

  const use = db.prepare('INSERT INTO ai_usage (day,feature,model,batch,calls,input,cache_write,cache_read,output,usd,usd_full) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 14; i++) if (i % 5 !== 3) use.run(day(i), 'mail-filter', 'claude-haiku-5-5', 0, 4 + i * 3 % 11, 21000, 5000, 90000, 1400, .0043, .0124);
  use.run(day(0), 'beleg', 'claude-sonnet-5-5', 0, 3, 14000, 0, 0, 2100, .049, .049);
  use.run(day(0), 'finanzen-abo', 'claude-haiku-5-5', 1, 12, 18000, 0, 0, 900, .0011, .0022);
  db.close();
}

/** Antwort in der Form, die server/ai/ask.ts vom Modell verlangt. */
export const sampleAnswer = number => `**589,00 €**
Zwei Rechnungen sind offen, eine davon ist seit drei Wochen überfällig.

- Rechnung ${number}: 229,00 €
- **Jonas Beispiel**: 360,00 €

Quelle: Rechnungen
Weiter: Wer zahlt meistens spät? | Was ist im Januar fällig?`;
