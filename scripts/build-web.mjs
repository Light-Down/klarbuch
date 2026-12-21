// Baut die neue Oberfläche (web/) nach dist/web/. Die Werkzeuge dafür stehen nur in web/package.json; der Server
// selbst braucht sie nicht. Fehlen sie oder hat sich web/package-lock.json geändert, werden sie vorher installiert
// (ohne Installationsskripte fremder Pakete).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'web'), marker = path.join(web, 'node_modules', '.klarbuch-lock');
const lock = createHash('sha256').update(fs.readFileSync(path.join(web, 'package-lock.json'))).digest('hex');
const npm = (...args) => {
  const r = spawnSync('npm', args, { cwd: web, stdio: 'inherit' });
  if (r.error) console.error('npm konnte nicht gestartet werden: ' + r.error.message);
  if (r.status !== 0) process.exit(r.status || 1);
};
if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== lock) { npm('ci', '--ignore-scripts', '--no-audit', '--no-fund'); fs.writeFileSync(marker, lock); }
npm('run', '--silent', 'build');
