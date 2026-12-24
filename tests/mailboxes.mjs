// Eigenständige Postfächer: anlegen, prüfen, von Marken nutzen lassen, ändern, löschen. Ohne echte Verbindung.
import assert from 'node:assert/strict';
import { smtpProblem } from '../server/invoices/profiles.ts';
import { secretVault } from '../server/store/secrets.ts';
import { klarbuch, memoryVault } from './fixtures/klarbuch.mjs';
import { invoicing } from './fixtures/rechnungen.mjs';

const memory = memoryVault(), vault = { ...memory, remove: async id => void memory.values.delete(id) }, used = [];
let problem = null;
const transportFactory = options => ({
  async verify() { used.push(options); if (problem) throw problem; },
  sendMail: async () => assert.fail('Prüfen verschickt nichts'),
  close() {},
});
const book = klarbuch({ name: 'mailboxes', deliveryOptions: { vault, transportFactory } }), { settings } = book, { local } = invoicing(() => book);
const refused = (work, message, status) =>
  assert.rejects(work, error => (assert.match(error.message, message), assert.equal(error.status, status ?? error.status), true));
const smtp = { host: 'smtp.example.org', port: 465, user: '' }, foreign = { headers: { Origin: 'https://fremd.example' } };
const saveBox = (values, options) => local('mailboxes', { from: 'info@example.org', smtp, ...values }, options);
const saveBrand = async values => (await local('invoice-profiles', { name: 'Studio', color: '#315f54', logo: '', ...values })).profile;
const boxes = async () => (await local('mailboxes')).mailboxes, brand = async ({ id }) => (await local('invoice-profiles')).profiles.find(x => x.id === id);
try {
  // Marken ohne Server: eine mit derselben Adresse, eine mit anderer, eine mit eigenem Zugang.
  const media = await saveBrand({ name: 'Media', from: 'info@example.org' }), other = await saveBrand({ name: 'Foto', from: 'foto@example.org' });
  const own = await saveBrand({ name: 'Eigen', from: 'info@example.org', smtp: { ...smtp, host: 'alt.example.org' }, password: 'eigenes' });
  const stored = () => JSON.stringify(settings.get('delivery/profile/' + own.id)), ownBefore = stored();

  await refused(() => saveBox({ from: 'kaputt' }), /gültige E-Mail/);
  await refused(() => saveBox({ smtp: { ...smtp, host: '' } }), /SMTP-Server/);
  await refused(() => saveBox({ smtp: { ...smtp, port: 25 } }), /465 oder 587/);
  await refused(() => saveBox({}, foreign), /nicht akzeptiert/, 403);

  // Anlegen: Marke derselben Adresse ohne Server zieht mit, alles andere bleibt unberührt.
  const { mailbox } = await saveBox({ password: 'geheim-1' }), box = 'mailboxes/' + mailbox.id, verify = () => local(box + '/verify', {});
  assert.deepEqual([mailbox.passwordConfigured, mailbox.smtp.user, mailbox.brands], [true, 'info@example.org', [{ id: media.id, name: 'Media' }]]);
  assert.equal((await brand(media)).smtp.host, 'smtp.example.org');
  assert.equal(stored(), ownBefore);
  const configured = async () => [(await brand(media)).passwordConfigured, (await brand(own)).passwordConfigured, (await brand(other)).passwordConfigured];
  assert.deepEqual(await configured(), [true, true, false]);
  await refused(() => saveBox({ from: 'INFO@example.org' }), /schon ein Postfach/, 409);
  for (const place of [await local('mailboxes'), await local('invoice-profiles'), book.store.read()])
    assert.ok(!JSON.stringify(place).includes('geheim-1'), 'Passwort steht nur im Zugangsspeicher');

  // Prüfen: Ergebnis gilt für Postfach und Marke, Fehler sind verständlich und verraten nichts.
  assert.match((await verify()).message, /erfolgreich/);
  const { auth, secure, tls } = used.at(-1);
  assert.deepEqual([auth.pass, secure, tls.rejectUnauthorized], ['geheim-1', true, true]);
  assert.equal((await boxes())[0].smtpStatus.state, 'verified');
  assert.equal((await brand(media)).smtpStatus.state, 'verified');
  problem = Object.assign(Error('535 geheim-1'), { code: 'EAUTH' });
  await refused(verify, /^SMTP-Anmeldung fehlgeschlagen\. Der Mailserver hat Login oder Passwort abgelehnt\.$/, 502);
  assert.equal((await boxes())[0].smtpStatus.state, 'failed');
  problem = null;
  assert.match(smtpProblem({ code: 'EDNS' }), /Schreibweise/);
  assert.match(smtpProblem({ code: 'ETIMEDOUT' }), /Server und Port/);
  assert.match(smtpProblem(Error('x')), /Server, Login und Passwort/);

  // Zweite Marke wählt dasselbe Postfach. Server und Passwort lassen sich dort nicht nebenbei ändern.
  await saveBrand({ ...other, mailboxId: mailbox.id, from: 'egal@example.org', password: '' });
  assert.equal((await brand(other)).from, 'info@example.org');
  assert.equal((await brand(other)).passwordConfigured, true);
  await refused(() => saveBrand({ ...other, mailboxId: mailbox.id, password: 'neu' }), /Einstellungen → Postfächer/, 409);
  await refused(() => saveBrand({ ...other, mailboxId: 'gibt-es-nicht' }), /nicht mehr/, 409);
  // Fehlt das Feld: Die Zuordnung bleibt.
  const { mailboxId, ...withoutBox } = await brand(other);
  assert.equal(mailboxId, mailbox.id);
  await saveBrand({ ...withoutBox, name: 'Foto neu' });
  const renamed = await brand(other);
  assert.deepEqual([renamed.mailboxId, renamed.name], [mailbox.id, 'Foto neu']);

  // Ändern: neuer Server braucht das Passwort neu, Marken ziehen mit.
  const moved = { id: mailbox.id, smtp: { ...smtp, host: 'neu.example.org' } };
  await saveBox(moved);
  assert.equal((await boxes())[0].passwordConfigured, false);
  assert.equal((await brand(media)).smtp.host, 'neu.example.org');
  assert.equal((await brand(media)).passwordConfigured, false);
  await refused(verify, /Passwort/);
  await saveBox({ ...moved, from: 'rechnung@example.org', password: 'geheim-2' });
  assert.equal((await brand(media)).from, 'rechnung@example.org');
  assert.equal((await brand(other)).passwordConfigured, true);

  // Löschen nur, wenn keine Marke mehr darüber sendet. Das Passwort verschwindet mit.
  const remove = options => local(box, undefined, { method: 'DELETE', ...options });
  await refused(() => remove(), /senden noch .*Media/, 409);
  await refused(() => remove(foreign), /nicht akzeptiert/, 403);
  for (const x of [media, other]) await saveBrand({ ...await brand(x), mailboxId: '', smtp: { host: '', port: 587, user: '' } });
  assert.equal((await brand(media)).mailboxId, undefined);
  assert.equal((await brand(media)).passwordConfigured, false);
  await remove();
  assert.deepEqual(await boxes(), []);
  assert.ok(![...memory.values.values()].some(value => value.includes('geheim')));
  await refused(verify, /nicht mehr/, 404);

  // Echter Zugangsspeicher (Linux): Löschen entfernt die Datei, auch zweimal.
  if (process.platform === 'linux') {
    const real = secretVault(book.temp + '/echt', 'smtp');
    await real.set('a', 'b');
    await real.remove('a');
    await real.remove('a');
    assert.equal(await real.get('a'), null);
  }
  console.log('PASS: Postfächer anlegen, prüfen, Marken zuordnen, ändern und löschen; eigener Zugang einer Marke bleibt unberührt');
} finally { book.close(); }
