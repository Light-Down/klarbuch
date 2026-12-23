// Neue Oberfläche gefahrlos ausprobieren: eigener Port, eigener Datenordner, keine Verbindung zur Buchhaltung.
// Echte Daten gibt es hier absichtlich nicht. Die übernimmt nur die feste Testumgebung (Port 8789) in den Einstellungen.
//   npm run probe              Beispieldaten, öffnet http://127.0.0.1:8796/neu/
//   npm run probe -- --handy   zusätzlich für die eigenen Geräte im Tailscale-Netz (https, Port 8446), endet mit diesem Fenster
//   npm run probe -- --leer    ohne Beispieldaten, so wie bei einem frischen Klarbuch
//   npm run probe -- --neu     vorher alle Probedaten löschen
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { root, seed } from '../tests/fixtures/beispiel-server.mjs';

const want = name => process.argv.includes('--' + name), PORT = 8796, REMOTE_PORT = 8446, origin = 'http://127.0.0.1:' + PORT, mac = process.platform === 'darwin';
const home = process.env.KLARBUCH_PROBE_DIR || (mac ? path.join(os.homedir(), 'Library', 'Application Support', 'Klarbuch-Probe') : path.join(os.homedir(), '.local', 'share', 'klarbuch-probe')), marker = path.join(home, 'probe.json');
const quit = text => { console.error(text); process.exit(1); };
if (Number(process.versions.node.split('.')[0]) < 24) quit('Klarbuch braucht Node 24 oder neuer, hier läuft ' + process.version + '.');
if (await fetch(origin + '/api/local/health').then(() => true, () => false)) quit('Auf Port ' + PORT + ' läuft schon etwas. Bitte das andere Fenster schließen.');

// Gelöscht wird nur ein Ordner, den dieses Skript selbst angelegt hat.
if (want('neu') && fs.existsSync(home)) { if (!fs.existsSync(marker)) quit('Kein Probe-Ordner: ' + home); fs.rmSync(home, { recursive: true }); }
const run = (command, args, options) => { const done = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options }); if (done.status) quit('Fehlgeschlagen: ' + command + ' ' + args.join(' ')); };
if (!fs.existsSync(path.join(root, 'node_modules'))) run('npm', ['ci', '--omit=dev']);
run('npm', ['run', 'build']);

const tailscale = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'].find(file => !spawnSync(file, ['version']).error), remote = {};
let phone = null;
if (want('handy')) {
  if (!tailscale) quit('Tailscale wurde auf diesem Rechner nicht gefunden.');
  const status = JSON.parse(spawnSync(tailscale, ['status', '--json'], { encoding: 'utf8' }).stdout || '{}'), name = status.Self?.DNSName?.replace(/\.$/, ''), login = status.User?.[status.Self?.UserID]?.LoginName;
  if (!name || !login) quit('Tailscale ist nicht verbunden.');
  phone = `https://${name}:${REMOTE_PORT}`;
  Object.assign(remote, { KLARBUCH_REMOTE_URLS: JSON.stringify({ test: phone }), KLARBUCH_REMOTE_LOGINS: login });
}

const env = { ...process.env, KLARBUCH_PROFILE: 'test', KLARBUCH_PORT: String(PORT), KLARBUCH_PROBE: '1', KLARBUCH_DATA_DIR: path.join(home, 'daten'), KLARBUCH_ARCHIVE_DIR: path.join(home, 'ablage'), KLARBUCH_DRIVE_DIR: '', KLARBUCH_BANK_MIRROR: '0', KLARBUCH_NODE: '' };
for (const key of ['KLARBUCH_REMOTE_URLS', 'KLARBUCH_REMOTE_LOGINS']) delete env[key];
fs.mkdirSync(home, { recursive: true });
const server = spawn(process.execPath, ['local-server.mjs'], { cwd: root, env: { ...env, ...remote }, stdio: ['ignore', 'ignore', 'inherit'] });
let shared = false;
const end = code => { if (shared) spawnSync(tailscale, ['serve', '--https=' + REMOTE_PORT, 'off']); shared = false; if (server.exitCode === null) server.kill('SIGTERM'); process.exitCode = code; };
server.once('exit', code => end(code || 0));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => end(0));
for (let i = 0; !await fetch(origin + '/api/local/health').then(r => r.ok, () => false); i++) { if (i > 150 || server.exitCode !== null) { end(1); quit('Klarbuch startet nicht.'); } await new Promise(resolve => setTimeout(resolve, 200)); }

if (!fs.existsSync(marker)) {
  if (!want('leer')) {
    const api = async (pathname, body, method = body === undefined ? 'GET' : 'POST') => {
      const form = body instanceof FormData, response = await fetch(origin + pathname, { method, headers: { Origin: origin, ...(form || body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined || form ? body : JSON.stringify(body) });
      if (!response.ok) throw Error(pathname + ' ' + response.status + ' ' + await response.text());
      return response.json();
    };
    await seed({ api, dataDir: env.KLARBUCH_DATA_DIR });
  }
  fs.writeFileSync(marker, JSON.stringify({ angelegt: new Date().toISOString(), beispieldaten: !want('leer') }));
}
if (phone) { const done = spawnSync(tailscale, ['serve', '--bg', '--https=' + REMOTE_PORT, origin], { encoding: 'utf8' }); shared = !done.status; if (done.status) console.error('Handy-Freigabe hat nicht geklappt: ' + (done.stderr || done.stdout)); }
console.log(`\nKlarbuch Probe läuft: ${origin}/neu/${shared ? '\nAm Handy (mit Tailscale): ' + phone + '/neu/' : ''}\nDaten: ${home}\nBeenden mit Strg+C.\n`);
if (mac && !want('still')) spawn('open', [origin + '/neu/'], { stdio: 'ignore' });
