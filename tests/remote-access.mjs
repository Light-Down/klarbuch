// Zugriff über Tailscale: nur mit KLARBUCH_REMOTE_URLS, nur *.ts.net, sonst unverändert nur 127.0.0.1.
import assert from 'node:assert/strict';
import http from 'node:http';
import { remoteAccess } from '../server/app/remote.ts';
import { startServer } from './fixtures/beispiel-server.mjs';

const port = 8796, local = '127.0.0.1:' + port, host = 'fuji.beispiel.ts.net:8443', remote = 'https://' + host;
const logins = { KLARBUCH_REMOTE_LOGINS: 'mark@example.com' }, urls = value => ({ KLARBUCH_REMOTE_URLS: JSON.stringify(value) });
const start = env => startServer({ port, env });
// fetch darf den Host-Kopf nicht setzen, darum von Hand.
const call = (pathname, headers, body) => new Promise((resolve, reject) => {
  const asked = http.request({ host: '127.0.0.1', port, path: pathname, method: body ? 'POST' : 'GET', headers }, response => {
    let text = '';
    response.on('data', part => (text += part));
    response.on('end', () => resolve({ status: response.statusCode, text }));
  });
  asked.on('error', reject);
  asked.end(body);
});
const denied = async (pathname, headers, body, why) => assert.equal((await call(pathname, headers, body)).status, 403, why);

// Konfiguration: nur https unter .ts.net, und mit eigener Adresse ist die Kontoliste Pflicht.
const [main, test, test2] = [8787, 8789, 8794].map(number => 'http://127.0.0.1:' + number);
const profile = { environment: { testing: true }, port: 8789, origin: test, urls: { main, test, test2 } };
for (const bad of [
  '{"test":"https://klarbuch.example.com"}', '{"test":"http://fuji.beispiel.ts.net"}', '{"test":"https://fuji.beispiel.ts.net/pfad"}',
  '{"sonst":"https://fuji.beispiel.ts.net"}', 'kein json',
]) assert.throws(() => remoteAccess(profile, { ...logins, KLARBUCH_REMOTE_URLS: bad }));
assert.equal(remoteAccess(profile, {}).enabled, false);
assert.equal(remoteAccess(profile, urls({ main: 'https://fuji.beispiel.ts.net' })).enabled, false, 'fremde Umgebung: aus, auch ohne Kontoliste');
for (const none of [{}, { KLARBUCH_REMOTE_LOGINS: ' , ' }])
  assert.throws(() => remoteAccess(profile, { ...urls({ test: remote }), ...none }), /KLARBUCH_REMOTE_LOGINS/);
const access = remoteAccess(profile, { ...logins, ...urls({ test: remote, main: 'https://fuji.beispiel.ts.net' }) });
const links = (...targets) => targets.map(target => `<a href="${target}">x</a>`).join('');
assert.equal(access.rewrite(links(main, test, test2)), links('https://fuji.beispiel.ts.net', remote, test2));
// Funnel (Anfrage aus dem Internet) wird immer abgelehnt, auch mit passendem Konto.
const known = { host, 'tailscale-user-login': 'mark@example.com' };
assert.equal(access.accept({ ...known }), true);
for (const funnel of ['?1', '']) assert.equal(access.accept({ ...known, 'tailscale-funnel-request': funnel }), false);
assert.equal(access.accept({ host }), false);
assert.equal(access.accept({ host: '127.0.0.1:8789' }), null);

// Ohne Einrichtung wird ein fremder Host abgelehnt, mit Adresse ohne Kontoliste startet der Server nicht.
let server = await start();
await denied('/', { Host: host });
await server.stop();
await assert.rejects(start(urls({ test: remote })), /KLARBUCH_REMOTE_LOGINS/);

// Mit Einrichtung: nur das eingetragene Tailscale-Konto, nie über Funnel.
server = await start({ ...urls({ test: remote }), ...logins });
try {
  const me = { Host: host, 'Tailscale-User-Login': 'Mark@example.com' };
  await denied('/', { Host: host }, undefined, 'ohne Konto');
  await denied('/', { ...me, 'Tailscale-User-Login': 'jemand@example.com' }, undefined, 'fremdes Konto');
  await denied('/', { ...me, 'Tailscale-Funnel-Request': '?1' }, undefined, 'Funnel');
  await denied('/', { ...me, Host: 'fremd.beispiel.ts.net:8443' });
  await denied('/', { ...me, Origin: 'https://evil.example' });
  const page = await call('/neu/', me), localPage = await call('/neu/', { Host: local });
  assert.equal(page.status, 200);
  assert.ok(page.text.includes(remote) && !page.text.includes('http://' + local), 'Umgebungslink zeigt auf die Tailscale-Adresse');
  assert.equal(localPage.status, 200);
  assert.ok(!localPage.text.includes(remote));
  assert.equal((await call('/api/entries', me)).status, 200);

  const form = 'date=2026-12-10&description=Remote-Test&type=expense&amount=1.00&category=Sonstiges&classification=operating&turnover=0';
  const typed = { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) };
  await denied('/api/entries', { ...typed, ...me }, form, 'Schreiben ohne Origin bleibt verboten');
  await denied('/api/entries', { ...typed, ...me, Origin: 'http://' + local }, form, 'lokale Origin über die Tailscale-Adresse');
  await denied('/api/entries', { ...typed, Host: host, Origin: remote }, form, 'Schreiben ohne Konto');
  assert.equal((await call('/api/entries', { ...typed, ...me, Origin: remote }, form)).status, 200);
  console.log('PASS: Zugriff über Tailscale nur mit Adresse, Konto und eigener Herkunft, nie über Funnel');
} finally {
  await server.stop();
}
