// Leerlauf: schneller Vertrags-Check ohne Schreiben, neue Verträge im nächsten Check, billige Sicherungsprüfung,
// stille Viertelstunden-Aufgaben, verkleinerte Logos und eine schlanke Protokoll-Liste.
// Website, SMTP und Stripe sind nachgebaut.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodePng, LOGO_MAX_WIDTH, logoInfo, migrateStoredLogos } from '../server/invoices/logo.ts';
import { sha } from '../server/store/storage.ts';
import { findChrome } from './fixtures/beispiel-server.mjs';
import { klarbuch, memoryVault, tempDir } from './fixtures/klarbuch.mjs';

process.env.KLARBUCH_CHROME ||= findChrome();
const account = 'acct_fixture', sourceId = 'fixture-source', key = 'rk_live_' + 'a'.repeat(32), pdf = Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF');
const mails = [], contracts = [];
let siteCalls = 0;
const contract = (letter, acceptedAt, deposit = true) => {
  const id = letter.repeat(32);
  contracts.push({
    id, reference: 'MM-20261209-' + letter.repeat(8).toUpperCase() + '-V1', acceptedAt, pdfHash: sha(pdf), withdrawn: false, sandbox: false,
    customer: { name: 'Kunde ' + letter, street: 'Testweg 1', postal_code: '60311', city: 'Frankfurt', country: 'Deutschland', email: letter + '@example.invalid' },
    package: { name: 'Match-Magnet', services: '90 Min. Foto-Walk', price_cents: 34900, appointment_date: '2026-12-30', deposit_required: deposit },
  });
  return id;
};
const site = query => {
  siteCalls++;
  if (query.has('document')) return { sha256: sha(pdf), base64: pdf.toString('base64') };
  const answer = { version: 1, environment: 'production', sourceId, hasMore: false };
  if (query.has('leads')) return { ...answer, leads: [] };
  const time = Number(query.get('afterTime')), id = query.get('afterId');
  const fresh = contracts.filter(c => c.acceptedAt > time || (c.acceptedAt === time && c.id > id));
  return { ...answer, contracts: fresh.sort((a, b) => a.acceptedAt - b.acceptedAt || (a.id < b.id ? -1 : 1)) };
};
const stripe = {
  '/v1/account': { id: account }, '/v1/balance': { livemode: true },
  '/v1/balance_transactions': { object: 'list', data: [], has_more: false }, '/v1/checkout/sessions': { object: 'list', data: [], has_more: false },
};
const fetchImpl = async url => {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'matchmaker-frankfurt.de') return Response.json(site(searchParams));
  if (!stripe[pathname]) throw Error('unexpected request ' + pathname);
  return Response.json(stripe[pathname]);
};
const transportFactory = () => ({
  verify: async () => {}, close() {},
  sendMail: async mail => (mails.push(mail), { accepted: mail.envelope.to, messageId: '<fixture@local>' }),
});

const temp = tempDir('leerlauf'), driveRoot = path.join(temp, 'drive'), credentials = { get: async () => ({ account, key }) };
fs.mkdirSync(driveRoot);
const options = {
  temp, driveRoot, environment: { id: 'main', testing: false }, deliveryOptions: { vault: memoryVault(), transportFactory },
  contractSyncOptions: {
    fetchImpl, tokenOverride: 'fixture-token',
    configOverride: { url: 'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php', sourceId, autoSendAdvance: true, autoSendSince: '2000-01-01T00:00:00Z' },
  },
  paymentLinkOptions: { credentials: { get: async () => key, set: async () => {} }, readCredentials: credentials, fetchImpl, cliEnabled: false },
  stripeOptions: { credentials, fetchImpl },
};
const { api, archiveRoot, close, db, services, settings, store } = klarbuch(options);
services.structure('2026');
const changes = () => db.prepare('SELECT total_changes() n').get().n;
const row = id => db.prepare('SELECT * FROM invoices WHERE id=?').get(id);
const invoiceFor = id => row(settings.get('contract-sync/contract/' + id)?.invoiceId);
const sender = address => api('/api/sender', { sender: 'Erika Beispiel', address, taxId: 'TEST', iban: '', email: 'inhaber@matchmaker-frankfurt.de' });

// Großes RGBA-PNG (1800×900, Verlauf mit Transparenz), wie ein frisch exportiertes Logo.
function bigPng(width = 1800, height = 900) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = (x - 900) ** 2 / 700 ** 2 + (y - 450) ** 2 / 350 ** 2 < 1;
      raw.set(inside ? [(x >> 3) & 255, (y >> 2) & 255, 40, 255] : [0, 0, 40, x % 97 < 3 ? 128 : 0], y * (width * 4 + 1) + 1 + x * 4);
    }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

try {
  // 1. Das Logo wird beim Speichern der Marke verkleinert und bleibt ein PNG.
  const png = bigPng(), big = 'data:image/png;base64,' + png.toString('base64');
  assert.ok(png.length > 40000, 'Ausgangslogo ist groß');
  await sender('Teststraße 1');
  await api('/api/local/invoice-profiles', {
    name: 'Matchmaker Frankfurt', from: 'inhaber@matchmaker-frankfurt.de', color: '#ff0044', text: 'Hallo,\nanbei deine Rechnung.', invoiceDesign: 'matchmaker-v1',
    invoiceClosing: 'Viele Grüße', logo: big, smtp: { host: 'smtp.example.de', port: 465, user: 'inhaber@matchmaker-frankfurt.de' }, password: 'fixture-password',
  });
  const { logo } = settings.list('delivery/profile/')[0], info = logoInfo(logo);
  assert.match(logo, /^data:image\/png;base64,/);
  assert.ok(info.width <= LOGO_MAX_WIDTH && info.height <= 300, JSON.stringify(info));
  assert.equal(decodePng(Buffer.from(logo.split(',')[1], 'base64')).width, info.width);

  // 2. Der volle Abgleich holt und versendet den ersten Vertrag.
  const start = 1796800000, first = contract('a', start), full = await services.contractSync();
  assert.equal(full.ok, true, JSON.stringify(full));
  assert.equal(full.imported, 1);
  assert.equal(mails.length, 1);
  assert.deepEqual(settings.get('contract-sync/cursor'), { time: start, id: first });

  // 3. Schneller Check ohne neue Verträge: ein Abruf, kein Schreiben.
  const silent = async times => {
    const before = changes(), calls = siteCalls;
    for (let i = 0; i < times; i++) {
      const result = await services.contractQuick();
      assert.equal(result.quick, true);
      assert.equal(result.imported, 0);
    }
    assert.equal(changes(), before, 'ohne neue Verträge wird nichts geschrieben');
    assert.equal(siteCalls - calls, times, 'genau ein Abruf je Check');
  };
  await silent(3);

  // 4. Ein neuer Vertrag kommt mit dem nächsten schnellen Check, auch wenn er kurz vor dem Stand eingetragen wurde.
  const second = contract('b', start + 600);
  assert.equal((await services.contractQuick()).imported, 1);
  assert.match(invoiceFor(second).number, /^RE-\d{4}-/);
  assert.equal(mails.length, 2);
  assert.equal(settings.get('contract-sync/contract/' + second).autoDelivery.state, 'sent');
  assert.deepEqual(settings.get('contract-sync/cursor'), { time: start + 600, id: second });
  contract('c', start + 60);
  assert.equal((await services.contractQuick()).imported, 1);
  assert.equal(mails.length, 3);
  await silent(1);

  // 5. Ob eine Sicherung nötig ist: ohne Änderung nein, auch ohne Zwischenspeicher; jede Änderung zählt sofort.
  const saved = async () => {
    await services.backup('Test');
    assert.equal(services.needsBackup(), false);
  };
  await services.reconcile();
  await saved();
  assert.equal(services.needsBackup(), false);
  const other = klarbuch({ ...options, store });
  assert.equal(other.services.needsBackup(), false, 'die volle Berechnung kommt zum selben Ergebnis');
  for (const change of [
    () => settings.set('test/change', { x: 1 }), () => sender('Teststraße 2'),
    () => fs.writeFileSync(path.join(archiveRoot, '2026', 'Berichte', 'neu.txt'), 'x'),
  ]) {
    await change();
    assert.equal(services.needsBackup(), true, String(change));
    await saved();
  }

  // 6. Die Viertelstunden-Aufgaben schreiben ohne Änderung nichts.
  await services.periodic();
  const quiet = changes();
  await services.periodic();
  assert.equal(changes(), quiet);
  assert.equal(services.needsBackup(), false);

  // 7. Entwürfe bekommen das kleine Logo, ausgestellte Rechnungen bleiben unverändert.
  const third = contract('d', start + 700, false);
  await services.contractQuick();
  const draft = invoiceFor(third), issued = invoiceFor(second), data = JSON.parse(draft.data);
  assert.equal(draft.number, null);
  data.brandSnapshot = { ...data.brandSnapshot, logo: big };
  db.prepare('UPDATE invoices SET data=? WHERE id=?').run(JSON.stringify(data), draft.id);
  assert.ok(migrateStoredLogos(store).some(item => item.invoice === draft.id));
  assert.ok(logoInfo(JSON.parse(row(draft.id).data).brandSnapshot.logo).bytes < 40000);
  assert.equal(row(issued.id).data, issued.data);
  assert.deepEqual(migrateStoredLogos(store), [], 'zweiter Lauf ändert nichts');

  // 8. Die Protokoll-Liste kommt ohne Vorher/Nachher, die Einzelheiten kommen auf Abruf.
  const list = await api('/api/audit'), one = list.find(item => item.has_after);
  assert.ok(list.length > 3);
  assert.ok(list.every(item => !('before_json' in item) && !('after_json' in item)));
  assert.ok((await api('/api/audit/' + encodeURIComponent(one.id))).after_json);
  assert.ok(JSON.stringify(list).length < JSON.stringify(db.prepare('SELECT * FROM audit_events').all()).length / 2);
  console.log('PASS: Leerlauf (schneller Vertrags-Check, Sicherungsprüfung, Viertelstunden-Aufgaben, Logo, Protokoll)');
} finally {
  close();
}
