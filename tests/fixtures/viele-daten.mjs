// Viele frei erfundene Beispieldaten für Tempo-Messungen: rund 300 Buchungen, 80 Rechnungen, 400 Umsätze, 100 Belege.
// Ergänzt seed() aus beispiel-server.mjs. Buchungen und Umsätze kommen direkt in die Wegwerf-Datenbank, Rechnungen über den Server.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const day = back => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 864e5));
const id = (prefix, n) => prefix + '000000-0000-4000-8000-' + String(n).padStart(12, '0');
const pick = (list, n) => list[n % list.length];
const expenses = [['Speicherkarte', 'Material'], ['Bildbearbeitung Abo', 'Software & Abos'], ['Fahrt zum Shooting', 'Reisekosten'], ['Studiomiete Beispielstudio', 'Miete'], ['Fotopapier Musterladen', 'Material'], ['Parkhaus Musterstadt', 'Reisekosten'], ['Wolkendienst Beispiel', 'Software & Abos']];
const people = ['Thea Muster', 'Jonas Beispiel', 'Mara Mustermann', 'Nele Beispiel', 'Paula Beispiel', 'Tom Muster', 'Lena Muster', 'Emil Beispiel'];
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

export const openDatabase = dataDir => {
  const state = path.join(dataDir, 'states', JSON.parse(fs.readFileSync(path.join(dataDir, 'current.json'), 'utf8')).id), db = new DatabaseSync(path.join(state, 'klarbuch.sqlite'));
  db.exec('PRAGMA busy_timeout=5000');
  return { db, state };
};

export async function seedMany({ api, dataDir }, { entries = 300, invoices = 80, transactions = 400, receipts = 100 } = {}) {
  // Rechnungen zuerst: Mit wenig Bestand legt der Server sie schneller ab.
  for (let i = 0; i < invoices; i++) {
    const customer = pick(people, i), date = day(i * 4), draft = await api('/api/invoices', { kind: 'standard', data: { sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '000/000/00000', iban: 'DE89370400440532013000', email: 'erika@example.com', customer, customerAddress: 'Beispielallee 2\n12345 Musterstadt', customerEmail: 'kunde' + i + '@example.com', date, serviceDate: date, dueDate: day(i * 4 - 14), note: '', items: [{ description: 'Portrait-Shooting', quantity: 1, unit: 'Pauschale', price: 15000 + i * 250 }], advanceIds: [] } });
    if (i % 10) { await api('/api/invoices/' + draft.id + '/issue', {}); if (i % 3) await api('/api/invoices/' + draft.id + '/pay', { date: day(Math.max(0, i * 4 - 5)), amount: 15000 + i * 250, idempotencyKey: 'viele-daten-zahlung-' + i }); }
  }
  const { db, state } = openDatabase(dataDir), now = new Date().toISOString();
  try {
    db.exec('BEGIN');
    const entry = db.prepare('INSERT INTO entries (id,date,description,type,amount,category,note,file_key,file_name,created) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (let i = 0; i < entries; i++) {
      const income = i % 6 === 5, [text, category] = income ? ['Shooting ' + pick(people, i), 'Dienstleistungen'] : pick(expenses, i), file = i < receipts ? 'receipts/' + id('b', i).replace(/[^a-zA-Z0-9-]/g, '') : null;
      if (file) { const target = path.join(state, 'files', file.replace('/', '_')); fs.writeFileSync(target, pdf); fs.writeFileSync(target + '.json', JSON.stringify({ contentType: 'application/pdf' })); }
      entry.run(id('e', i), day(i), text + ' ' + (i + 1), income ? 'income' : 'expense', 900 + i * 37 % 24000, category, i % 9 ? '' : 'Notiz zur Beispielbuchung', file, file && 'beispielbeleg-' + (i + 1) + '.pdf', now);
    }
    const tx = db.prepare('INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,decision,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    for (let i = 0; i < transactions; i++) {
      const income = i % 7 === 6, open = i < 30;
      tx.run('d'.repeat(8) + i.toString(16).padStart(24, '0'), 'beispiel', day(Math.floor(i / 2)), income ? 12000 + i * 53 % 30000 : -(500 + i * 71 % 9000), 'EUR', income ? pick(people, i) : pick(expenses, i)[0], 'DE00000000000000000000', income ? 'Rechnung Shooting' : 'Kartenzahlung Beispiel ' + i, open ? 'open' : 'ignored', open ? null : '{"kind":"private","reason":"privat"}', now, now);
    }
    db.exec('COMMIT');
  } finally { db.close(); }
}
