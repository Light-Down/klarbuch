// Zahlungsübersicht: eigene PDF je Zahlungsstand, Rechnung und Buchungen bleiben unberührt, Versand nur mit aktuellem Stand.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { sha } from '../server/store/storage.ts';
import { buildItems } from '../web/src/screens/invoices/logic.ts';
import { klarbuch, root } from './fixtures/klarbuch.mjs';
import { day, invoicing, item } from './fixtures/rechnungen.mjs';

const profile = {
  id: 'fixture', name: 'Matchmaker Frankfurt', from: 'fixture@example.invalid', replyTo: 'fixture@example.invalid', color: '#dc2626',
  invoiceDesign: 'matchmaker-v1', logo: '', text: 'Anbei die aktuelle Zahlungsübersicht.',
  smtp: { host: 'smtp.example.invalid', port: 465, user: 'fixture' },
};
const context = sha(JSON.stringify([profile.from, profile.smtp.host, profile.smtp.port, profile.smtp.user])), mails = [];
const transport = {
  verify: async () => {}, close() {},
  sendMail: async ({ raw }) => (mails.push(raw.toString()), { accepted: ['client@example.invalid', 'info@example.com'], messageId: 'fixture' }),
};
const book = klarbuch({
  name: 'payment-statement', origin: 'http://127.0.0.1:8787', environment: { id: 'main', testing: false },
  deliveryOptions: { vault: { get: async () => JSON.stringify({ password: 'fixture', context }) }, transportFactory: () => transport },
});
const { api, local, issue, pay, preview, deliver, issuedPdf } = invoicing(() => book);
const sender = { sender: 'Fixture Sender', address: 'Testweg 1', taxId: 'TEST', iban: 'TEST', email: profile.from };
book.settings.set('delivery/profile/fixture', profile);
book.settings.set('sender', sender);
// Python mit pypdf: KLARBUCH_PYTHON oder "testPython" in owner.local.json.
const localConfig = path.join(root, 'owner.local.json');
const python = process.env.KLARBUCH_PYTHON || (fs.existsSync(localConfig) && JSON.parse(fs.readFileSync(localConfig, 'utf8')).testPython) || 'python3';
const reader = 'from pypdf import PdfReader; import sys; print("\\n".join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))';
function text(pdf) {
  const file = book.temp + '/inspect.pdf';
  fs.writeFileSync(file, pdf);
  return execFileSync(python, ['-c', reader, file], { encoding: 'utf8' });
}
const tables = () => JSON.stringify(['invoices', 'payments', 'entries', 'invoice_sequence'].map(name => book.db.prepare('SELECT * FROM ' + name).all()));
try {
  const { id, number } = await issue({
    ...sender, profileId: 'fixture', customer: 'Fixture Client', customerAddress: 'Testweg 2', customerEmail: 'client@example.invalid',
    date: day, serviceDate: day, dueDate: day, note: 'INTERNAL_IMPORT_NOTE_NEVER_SEND', items: [item('Foto-Walk', 40000, 'Paket')],
    advanceIds: [], externalImport: { paymentDiscrepancy: true },
  }, 'standard');
  await book.services.reconcile();
  await pay(id, 35000);
  const originalHash = sha(fs.readFileSync(issuedPdf(id))), before = tables(), statement = () => local('invoices/' + id + '/payment-statement');
  const first = await statement(), content = text(first);
  for (const part of [/Zahlungsübersicht/, /400,00/, /350,00/, /50,00/]) assert.match(content, part);
  assert.doesNotMatch(content, /INTERNAL_IMPORT_NOTE/);
  assert.equal(tables(), before, 'die Übersicht ändert keine Daten');
  assert.equal(sha(await statement()), sha(first), 'gleicher Stand, gleiche Datei');

  const prepare = () => preview(id, { profileId: 'fixture', to: 'client@example.invalid', mode: 'pdf-email' });
  const old = await prepare();
  assert.deepEqual([old.documentKind, old.attachment, old.remaining], ['balance', 'Zahlungsuebersicht-' + number + '.pdf', 5000]);
  assert.match(old.text, /Zahlungsübersicht/);
  await pay(id, 1000);
  await assert.rejects(() => deliver(id, old.token, false), /Zahlungsstand/);
  assert.equal(mails.length, 0);
  const newer = await statement();
  assert.notEqual(sha(newer), sha(first));
  assert.match(text(newer), /40,00/);

  const { token } = await prepare();
  assert.equal((await deliver(id, token, false)).state, 'sent');
  const attached = mails[0].match(/Content-Type: application\/pdf[\s\S]*?Content-Transfer-Encoding: base64[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/);
  assert.match(mails[0], /Zahlungsuebersicht-/);
  assert.equal(sha(Buffer.from(attached[1].replace(/\s/g, ''), 'base64')), sha(newer), 'nur der aktuelle Stand geht hinaus');
  await deliver(id, token, false);
  assert.equal(mails.length, 1);

  await pay(id, 4000);
  assert.match(text(await statement()), /vollständig ausgeglichen/);
  assert.equal(sha(fs.readFileSync(issuedPdf(id))), originalHash, 'das Original bleibt unverändert');

  // Die Schlussrechnung einer Anzahlung folgt der echten Verknüpfung, auch storniert oder als Entwurf.
  const advance = {
    id: 'advance', kind: 'advance', number: 'RE-2026-0100', status: 'paid', total: 10000, direct_paid: 10000, paid_amount: 10000, remaining: 0,
    data: JSON.stringify({ customer: 'Testkunde', date: day, advanceIds: [] }),
  };
  const linked = (status, finalNumber) => {
    const data = JSON.stringify({ customer: 'Testkunde', date: day, advanceIds: ['advance'] });
    const items = buildItems([advance, { id: 'final', kind: 'final', number: finalNumber, status, data }], day);
    const { final, sub } = items.find(entry => entry.row.id === 'advance');
    return [final?.id ?? null, sub];
  };
  assert.deepEqual(linked('paid', 'RE-2026-0101'), ['final', 'Schlussrechnung RE-2026-0101']);
  assert.deepEqual(linked('cancelled', 'RE-2026-0101'), [null, 'Schlussrechnung fehlt noch']);
  assert.deepEqual(linked('draft', null), ['final', 'Schlussrechnung als Entwurf vorhanden']);
  console.log('PASS: payment-statement PDFs at partial/full payment, unchanged ledger and original, cached immutable snapshots, safe email attachment, stale-preview rejection, idempotent mail, linked/cancelled/draft final-invoice actions.');
} finally { book.close(); }
