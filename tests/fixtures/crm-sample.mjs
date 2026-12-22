// Zusätzliche erfundene CRM-Daten: Wiedervorlagen, Notizen, ein Kunde mit zwei Vorgängen, Anzahlungen und Verträge.
// Verträge kommen sonst nur über die Website herein; hier werden sie direkt in die Wegwerf-Datenbank geschrieben.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const day = offset => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
export const contractId = letter => letter.repeat(32);

export async function seedCrm({ api, dataDir }) {
  const lead = data => api('/api/local/crm/leads', { phone: '', email: '', package: '', message: '', source: 'manual', ...data });
  const step = (project, stage, nextDate = '', nextStep = '') => api('/api/local/crm/project', { projectId: project.id, stage, nextDate, nextStep });
  const lina = await lead({ name: 'Lina Muster-Beispielhausen', email: 'lina@example.com', phone: '0151 0000000', package: 'Portrait Plus', message: 'Hallo!\nIch suche Fotos für meine Website.', source: 'whatsapp' });
  const lina2 = await lead({ name: 'Lina Muster-Beispielhausen', email: 'lina@example.com', package: 'Familie', message: 'Im Sommer gern noch einmal mit Familie.', source: 'email' });
  await step(lina, 'contacted', day(-2), 'Vorgespräch vereinbaren');
  const ben = await lead({ name: 'Ben Probe', phone: '+49 (0)69 0000000', source: 'phone', package: 'Bewerbung' });
  await step(ben, 'contacted', day(9), 'Termin bestätigen');
  await api('/api/local/crm/notes', { projectId: ben.id, text: 'Möchte lieber draußen fotografieren.' });
  await step(await lead({ name: 'Ida Fertig', email: 'ida@example.com' }), 'completed');

  const invoice = (customer, email, kind, price, full = Math.round(price / 0.3)) => api('/api/invoices', { kind, data: { sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '000/000/00000', iban: 'DE89370400440532013000', email: 'erika@example.com', customer, customerEmail: email, customerAddress: 'Beispielallee 2\n12345 Musterstadt', date: day(0), serviceDate: day(20), dueDate: day(7), note: '', advanceIds: [], items: [{ description: kind === 'advance' ? '30 % Anzahlung für Portrait Plus' : 'Portrait Plus', quantity: 1, unit: 'Paket', price }], ...(kind === 'advance' && { advanceBasis: { mode: 'percent', value: 30, items: [{ description: 'Portrait Plus', quantity: 1, unit: 'Paket', price: full, amount: full }], total: full, amount: price } }) } });
  const issue = row => api('/api/invoices/' + row.id + '/issue', {});
  const paid = await issue(await invoice('Karla Beispiel', 'karla@example.com', 'advance', 12000));
  await api('/api/invoices/' + paid.id + '/pay', { date: day(0), amount: 12000, idempotencyKey: 'crm-anzahlung' });
  const waiting = await invoice('Ole Muster', 'ole@example.com', 'advance', 12000);
  const tom = await invoice('Tom Muster', 'tom@example.com', 'advance', 9000);

  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'current.json'), 'utf8')).id, folder = path.join(dataDir, 'states', state), db = new DatabaseSync(path.join(folder, 'klarbuch.sqlite'));
  db.exec('PRAGMA busy_timeout=5000');
  const contract = (letter, customer, email, row, ago, extra = {}) => {
    const id = contractId(letter), reference = 'MM-20260901-' + letter.toUpperCase().repeat(8) + '-V1', at = new Date(Date.now() - ago * 864e5).toISOString(), key = 'receipts/contract-' + id;
    fs.writeFileSync(path.join(folder, 'files', key.replace('/', '_')), pdf);
    db.prepare('INSERT INTO documents (id,name,kind,file_key,content_type,created) VALUES (?,?,?,?,?,?)').run('website-contract-' + id, 'Vertrag-' + reference + '.pdf', 'contract', key, 'application/pdf', at);
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('contract-sync/contract/' + id, JSON.stringify({ id, reference, customer, email, address: 'Beispielallee 2\n12345 Musterstadt', package: 'Portrait Plus', appointmentDate: day(20), acceptedAt: at, importedAt: at, invoiceId: row?.id ?? '', documentId: 'website-contract-' + id, pdfHash: createHash('sha256').update(pdf).digest('hex'), withdrawn: false, ...extra }));
  };
  contract('a', 'Karla Beispiel', 'karla@example.com', paid, 3);
  contract('b', 'Ole Muster', 'ole@example.com', waiting, 1);
  contract('c', 'Tom Muster', 'tom@example.com', tom, 0);
  contract('d', 'Ria Widerruf', 'ria@example.com', null, 8, { withdrawn: true, withdrawal: { action: 'draft_trashed' } });
  db.close();
  return { lina, lina2, ben, paid };
}
