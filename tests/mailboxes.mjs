// Eigenständige Postfächer: anlegen, prüfen, von Marken nutzen lassen, ändern, löschen. Ohne echte Verbindung.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../server/app/worker.ts';
import { createStore } from '../server/store/storage.ts';
import { createServices } from '../server/app/services.ts';
import { settingsStore, secretVault } from '../server/store/secrets.ts';
import { smtpProblem } from '../server/invoices/delivery.ts';

const root = path.resolve(import.meta.dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-mailboxes-')), origin = 'http://127.0.0.1:8789';
const store = createStore(root, temp + '/data'), settings = settingsStore(store), memory = new Map();
const vault = { get: async id => memory.get(id) ?? null, set: async (id, value) => { memory.set(id, value); }, remove: async id => { memory.delete(id); } };
const used = []; let problem = null;
const transportFactory = options => ({ verify: async () => { used.push(options); if (problem) throw problem; }, sendMail: async () => assert.fail('Prüfen verschickt nichts'), close() {} });
const services = createServices({ root, store, worker, origin, archiveRoot: temp + '/archive', driveRoot: temp + '/drive', environment: { id: 'test', testing: true }, deliveryOptions: { vault, transportFactory }, paymentLinkOptions: { cliEnabled: false } });
const call = async (endpoint, body, method = body === undefined ? 'GET' : 'POST', from = origin) => (await services.route(new Request(origin + '/api/local/' + endpoint, { method, headers: { Origin: from, 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) }))).json();
const refused = (work, pattern, status) => assert.rejects(work, error => { assert.match(error.message, pattern); if (status) assert.equal(error.status, status); return true; });
const smtp = { host: 'smtp.example.org', port: 465, user: '' }, brandInput = { name: 'Studio', color: '#315f54', logo: '' };
const boxes = async () => (await call('mailboxes')).mailboxes, brand = async id => (await call('invoice-profiles')).profiles.find(item => item.id === id);

try {
  // Marken ohne Server: eine mit derselben Adresse, eine mit anderer, eine mit eigenem Zugang.
  const media = (await call('invoice-profiles', { ...brandInput, name: 'Media', from: 'info@example.org' })).profile;
  const other = (await call('invoice-profiles', { ...brandInput, name: 'Foto', from: 'foto@example.org' })).profile;
  const own = (await call('invoice-profiles', { ...brandInput, name: 'Eigen', from: 'info@example.org', smtp: { ...smtp, host: 'alt.example.org' }, password: 'eigenes' })).profile;
  const ownBefore = JSON.stringify(settings.get('delivery/profile/' + own.id));

  await refused(() => call('mailboxes', { from: 'kaputt', smtp }), /gültige E-Mail/);
  await refused(() => call('mailboxes', { from: 'info@example.org', smtp: { ...smtp, host: '' } }), /SMTP-Server/);
  await refused(() => call('mailboxes', { from: 'info@example.org', smtp: { ...smtp, port: 25 } }), /465 oder 587/);
  await refused(() => call('mailboxes', { from: 'info@example.org', smtp }, 'POST', 'https://fremd.example'), /nicht akzeptiert/, 403);

  // Anlegen: Marke derselben Adresse ohne Server zieht mit, alles andere bleibt unberührt.
  const { mailbox } = await call('mailboxes', { from: 'info@example.org', smtp, password: 'geheim-1' });
  assert.equal(mailbox.passwordConfigured, true); assert.equal(mailbox.smtp.user, 'info@example.org'); assert.deepEqual(mailbox.brands, [{ id: media.id, name: 'Media' }]);
  assert.equal((await brand(media.id)).passwordConfigured, true); assert.equal((await brand(media.id)).smtp.host, 'smtp.example.org');
  assert.equal(JSON.stringify(settings.get('delivery/profile/' + own.id)), ownBefore); assert.equal((await brand(own.id)).passwordConfigured, true); assert.equal((await brand(other.id)).passwordConfigured, false);
  await refused(() => call('mailboxes', { from: 'INFO@example.org', smtp }), /schon ein Postfach/, 409);
  for (const place of [JSON.stringify(await call('mailboxes')), JSON.stringify(await call('invoice-profiles')), JSON.stringify(store.read())]) assert.ok(!place.includes('geheim-1'), 'Passwort steht nur im Zugangsspeicher');

  // Prüfen: Ergebnis gilt für Postfach und Marke, Fehler sind verständlich und verraten nichts.
  assert.match((await call('mailboxes/' + mailbox.id + '/verify', {})).message, /erfolgreich/);
  assert.equal(used.at(-1).auth.pass, 'geheim-1'); assert.equal(used.at(-1).secure, true); assert.equal(used.at(-1).tls.rejectUnauthorized, true);
  assert.equal((await boxes())[0].smtpStatus.state, 'verified'); assert.equal((await brand(media.id)).smtpStatus.state, 'verified');
  problem = Object.assign(Error('535 geheim-1'), { code: 'EAUTH' });
  await refused(() => call('mailboxes/' + mailbox.id + '/verify', {}), /^SMTP-Anmeldung fehlgeschlagen\. Der Mailserver hat Login oder Passwort abgelehnt\.$/, 502);
  assert.equal((await boxes())[0].smtpStatus.state, 'failed'); problem = null;
  assert.match(smtpProblem({ code: 'EDNS' }), /Schreibweise/); assert.match(smtpProblem({ code: 'ETIMEDOUT' }), /Server und Port/); assert.match(smtpProblem(Error('x')), /Server, Login und Passwort/);

  // Zweite Marke wählt dasselbe Postfach. Server und Passwort lassen sich dort nicht nebenbei ändern.
  await call('invoice-profiles', { ...other, mailboxId: mailbox.id, from: 'egal@example.org', password: '' });
  assert.equal((await brand(other.id)).from, 'info@example.org'); assert.equal((await brand(other.id)).passwordConfigured, true);
  await refused(() => call('invoice-profiles', { ...other, mailboxId: mailbox.id, password: 'neu' }), /Einstellungen → Postfächer/, 409);
  await refused(() => call('invoice-profiles', { ...other, mailboxId: 'gibt-es-nicht' }), /nicht mehr/, 409);
  // Fehlt das Feld: Die Zuordnung bleibt.
  const { mailboxId, ...old } = await brand(other.id); assert.equal(mailboxId, mailbox.id);
  await call('invoice-profiles', { ...old, name: 'Foto neu' }); assert.equal((await brand(other.id)).mailboxId, mailbox.id); assert.equal((await brand(other.id)).name, 'Foto neu');

  // Ändern: neuer Server braucht das Passwort neu, Marken ziehen mit.
  await call('mailboxes', { id: mailbox.id, from: 'info@example.org', smtp: { ...smtp, host: 'neu.example.org' } });
  assert.equal((await boxes())[0].passwordConfigured, false); assert.equal((await brand(media.id)).smtp.host, 'neu.example.org'); assert.equal((await brand(media.id)).passwordConfigured, false);
  await refused(() => call('mailboxes/' + mailbox.id + '/verify', {}), /Passwort/);
  await call('mailboxes', { id: mailbox.id, from: 'rechnung@example.org', smtp: { ...smtp, host: 'neu.example.org' }, password: 'geheim-2' });
  assert.equal((await brand(media.id)).from, 'rechnung@example.org'); assert.equal((await brand(other.id)).passwordConfigured, true);

  // Löschen nur, wenn keine Marke mehr darüber sendet. Das Passwort verschwindet mit.
  await refused(() => call('mailboxes/' + mailbox.id, undefined, 'DELETE'), /senden noch .*Media/, 409);
  await refused(() => call('mailboxes/' + mailbox.id, undefined, 'DELETE', 'https://fremd.example'), /nicht akzeptiert/, 403);
  for (const id of [media.id, other.id]) await call('invoice-profiles', { ...await brand(id), mailboxId: '', smtp: { host: '', port: 587, user: '' } });
  assert.equal((await brand(media.id)).mailboxId, undefined); assert.equal((await brand(media.id)).passwordConfigured, false);
  await call('mailboxes/' + mailbox.id, undefined, 'DELETE'); assert.deepEqual(await boxes(), []); assert.ok(![...memory.values()].some(value => value.includes('geheim')));
  await refused(() => call('mailboxes/' + mailbox.id + '/verify', {}), /nicht mehr/, 404);

  // Echter Zugangsspeicher (Linux): Löschen entfernt die Datei, auch zweimal.
  if (process.platform === 'linux') { const real = secretVault(temp + '/echt', 'smtp'); await real.set('a', 'b'); await real.remove('a'); await real.remove('a'); assert.equal(await real.get('a'), null); }
  console.log('PASS: Postfächer anlegen, prüfen, Marken zuordnen, ändern und löschen; eigener Zugang einer Marke bleibt unberührt');
} finally { services.stop(); store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
