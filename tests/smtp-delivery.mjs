// Versand mit dem echten Nodemailer (TLS, Anmeldung, Daten) an einen Mailserver im Test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import tls from 'node:tls';
import nodemailer from 'nodemailer';
import { klarbuch, memoryVault, tempDir } from './fixtures/klarbuch.mjs';
import { day, invoicing, item, sender } from './fixtures/rechnungen.mjs';

const temp = tempDir('smtp'), key = temp + '/key.pem', certFile = temp + '/cert.pem', password = 'smtp-test-password';
execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', certFile, '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
const cert = fs.readFileSync(certFile), mails = [], recipients = [], connections = new Set();
let refused = '';
function answer(line) {
  if (/^EHLO/.test(line)) return '250-localhost\r\n250-AUTH PLAIN\r\n250 SIZE 15000000';
  if (/^AUTH PLAIN /.test(line)) {
    assert.match(Buffer.from(line.slice(11), 'base64').toString(), new RegExp(password));
    return '235 2.7.0 Authenticated';
  }
  if (/^RCPT TO/.test(line)) {
    recipients.push(line);
    return refused && line.includes(refused) ? '550 5.1.1 Archive unavailable' : '250 2.1.0 OK';
  }
  return { DATA: '354 End with dot', QUIT: '221 Bye' }[line] ?? '250 OK';
}
const server = tls.createServer({ key: fs.readFileSync(key), cert }, socket => {
  let buffer = '', message = null;
  connections.add(socket);
  socket.on('error', () => {});
  socket.on('close', () => connections.delete(socket));
  socket.write('220 localhost Klarbuch test SMTP\r\n');
  socket.on('data', chunk => {
    const lines = (buffer + chunk).split('\r\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (message && line !== '.') message.push(line);
      else if (message) {
        mails.push(message.join('\r\n'));
        message = null;
        socket.write('250 2.0.0 Accepted\r\n');
      } else {
        socket.write(answer(line) + '\r\n');
        if (line === 'DATA') message = [];
        if (line === 'QUIT') socket.end();
      }
    }
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const transportFactory = options => nodemailer.createTransport({
  ...options, host: 'localhost', port: server.address().port, secure: true, tls: { ...options.tls, ca: cert, servername: 'localhost' },
});
const book = klarbuch({ temp, deliveryOptions: { vault: memoryVault(), transportFactory } });
const { api, local, issue, preview, deliver } = invoicing(() => book);
try {
  await api('sender', sender);
  const { profile } = await local('invoice-profiles', {
    name: 'SMTP Brand', from: 'test@example.org', color: '#315f54', logo: '', text: 'Hallo,\nDas ist eine lokale SMTP-Testrechnung.',
    smtp: { host: 'localhost', port: 465, user: 'test@example.org' }, password,
  });
  await local('invoice-profiles/' + profile.id + '/verify', {});
  assert.equal(mails.length, 0, 'Prüfen verschickt nichts');
  const { id } = await issue({
    ...sender, profileId: profile.id, customer: 'SMTP Testkunde', customerAddress: 'Testweg 2', date: day, serviceDate: day, dueDate: day,
    note: '', items: [item('SMTP Testleistung', 10000, 'Stück')], advanceIds: [],
  });
  /** Sendet eine Rechnung zweimal mit derselben Vorschau: Es darf nur eine Mail hinausgehen. */
  async function send(changes) {
    const { token } = await preview(id, { profileId: profile.id, to: 'recipient@example.org', subject: 'SMTP Rechnung', text: 'Hallo,\nTest.', ...changes });
    const before = mails.length, sent = await deliver(id, token);
    await deliver(id, token);
    assert.equal(sent.state, 'sent');
    assert.equal(mails.length, before + 1);
    return { ...sent, mail: mails.at(-1) };
  }
  const sent = await send({ to2: 'partner@example.org' });
  for (const address of ['info@example.com', 'partner@example.org']) assert.ok(recipients.some(line => line.includes(address)), address);
  assert.equal(sent.bccStatus, 'accepted');
  assert.equal(sent.to2, 'partner@example.org');
  assert.deepEqual(sent.recipientStatus.map(x => x.state), ['accepted', 'accepted']);
  for (const part of [/partner@example.org/, /Content-Type: application\/pdf/, /multipart\/alternative/, /To: recipient@example.org/])
    assert.match(sent.mail, part);
  for (const part of [/info@example\.com/, /^Bcc:/im, new RegExp(password)]) assert.doesNotMatch(sent.mail, part);
  assert.equal(book.store.read().entries.length, 0, 'Versand bucht keine Einnahme');

  refused = 'info@example.com';
  const withoutArchive = await send();
  assert.equal(withoutArchive.bccStatus, 'failed');
  assert.ok(withoutArchive.archiveWarning);

  refused = '';
  const count = recipients.length, same = await send({ to: 'INFO@EXAMPLE.COM' });
  assert.equal(same.bccStatus, 'accepted');
  assert.equal(recipients.length - count, 1, 'Archivadresse als Empfänger bekommt die Mail nur einmal');
  assert.doesNotMatch(same.mail, /^Bcc:/im);

  refused = 'partner@example.org';
  const withoutPartner = await send({ to2: 'partner@example.org' });
  assert.equal(withoutPartner.recipientStatus[1].state, 'rejected');
  assert.match(withoutPartner.recipientWarning, /partner@example.org/);
  await assert.rejects(() => preview(id, { profileId: profile.id, to: 'recipient@example.org', to2: 'invalid', subject: 'Validation', text: 'Hallo' }));
  console.log('PASS: actual SMTP TLS certificate validation, authentication, verify without mail, multipart HTML/plain/PDF accepted by test sink, idempotent send, no income on email');
} finally {
  book.close();
  for (const socket of connections) socket.destroy();
  await new Promise(resolve => server.close(resolve));
}
