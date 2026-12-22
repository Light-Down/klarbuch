// Startet einen echten Klarbuch-Server mit Wegwerf-Ordnern und frei erfundenen Beispieldaten.
// Genutzt vom Browser-Test (tests/neu-browser.mjs) und von den Fotos der alten Ansicht (scripts/fotos-alte-ansicht.mjs).
// Es werden nie echte Daten, Zugänge oder die eigene owner.local.json gelesen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sampleRows } from './finance-sample.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));

const pad = n => String(n).padStart(2, '0');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const plusMonths = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number), first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return first.getUTCFullYear() + '-' + pad(first.getUTCMonth() + 1) + '-' + pad(Math.min(d, last));
};

export function findChrome() {
  const candidates = [process.env.KLARBUCH_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium'];
  const found = candidates.find(file => file && fs.existsSync(file));
  if (!found) throw Error('Kein Chrome gefunden. Bitte KLARBUCH_CHROME auf die Programmdatei setzen.');
  return found;
}

// Playwright liegt bei den Entwicklungswerkzeugen der neuen Oberfläche (web/package.json), nicht beim Server.
export const launchBrowser = () => createRequire(path.join(root, 'web', 'package.json'))('playwright-core').chromium.launch({ executablePath: findChrome() });

export async function startServer({ port, profile = 'test', env = {} }) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-beispiel-')), origin = 'http://127.0.0.1:' + port, dataDir = path.join(temp, 'data');
  const full = { ...process.env, KLARBUCH_OWNER_CONFIG: path.join(root, 'owner.example.json'), KLARBUCH_PROFILE: profile, KLARBUCH_PORT: String(port), KLARBUCH_DATA_DIR: dataDir, KLARBUCH_ARCHIVE_DIR: path.join(temp, 'archive'), KLARBUCH_DRIVE_DIR: '', KLARBUCH_BANK_MIRROR: '0', KLARBUCH_NODE: '', ...env };
  for (const key of ['KLARBUCH_REMOTE_URLS', 'KLARBUCH_REMOTE_LOGINS']) if (!env[key]) delete full[key];
  const child = spawn(process.execPath, ['local-server.mjs'], { cwd: root, env: full, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', b => log += b); child.stderr.on('data', b => log += b);
  const done = new Promise(resolve => child.once('exit', resolve));
  const stop = async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await done; } fs.rmSync(temp, { recursive: true, force: true }); };
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 150) { await stop(); throw Error('Server startet nicht: ' + log); }
    // Erst wenn dieser Server den Port selbst hat: Sonst könnte ein anderes Klarbuch antworten und die Beispieldaten bekommen.
    if (log.includes('Klarbuch lokal: ' + origin)) try { if ((await fetch(origin + '/api/local/health')).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  const api = async (pathname, body, method = body === undefined ? 'GET' : 'POST') => {
    const form = body instanceof FormData;
    const r = await fetch(origin + pathname, { method, headers: { Origin: origin, ...(form || body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
    if (!r.ok) throw Error(pathname + ' ' + r.status + ' ' + await r.text());
    return r.json();
  };
  return { origin, dataDir, api, stop, log: () => log };
}

export async function seed({ api, dataDir }) {
  const now = today(), year = now.slice(0, 4), inYear = iso => iso < year + '-01-01' ? year + '-01-01' : iso;
  const ago = n => inYear(plusDays(now, -n));
  await api('/api/sender', { sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '000/000/00000', iban: 'DE89370400440532013000', email: 'erika@example.com' });

  const entry = (date, description, type, amount, category, extra = {}) => {
    const f = new FormData(); for (const [k, v] of Object.entries({ date, description, type, amount: String(amount), category, classification: 'operating', turnover: type === 'income' ? '1' : '0', ...extra })) f.set(k, v);
    return api('/api/entries', f);
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await entry(ago(2), 'Speicherkarte', 'expense', 48.9, 'Material', { file: new File([png], 'beispielbeleg.png', { type: 'image/png' }) });
  await entry(ago(9), 'Bildbearbeitung Abo', 'expense', 15.46, 'Software & Abos');
  await entry(ago(16), 'Fahrt zum Shooting', 'expense', 27.4, 'Reisekosten');
  await entry(ago(40), 'Studiomiete Beispielstudio', 'expense', 120, 'Miete');
  await entry(ago(75), 'Mini-Shooting', 'income', 150, 'Dienstleistungen');
  await entry(ago(110), 'Kamera Beispiel X1', 'expense', 1299, 'Technik', { classification: 'asset' });

  const invoice = (customer, date, price, kind = 'standard') => ({ kind, data: { sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '000/000/00000', iban: 'DE89370400440532013000', email: 'erika@example.com', customer, customerAddress: 'Beispielallee 2\n12345 Musterstadt', customerEmail: customer.split(' ')[0].toLowerCase() + '@example.com', date, serviceDate: date, dueDate: plusDays(date, 14), note: '', items: [{ description: 'Portrait-Shooting', quantity: 1, unit: 'Pauschale', price }], advanceIds: [] } });
  const issue = async (...args) => { const x = await api('/api/invoices', invoice(...args)); return api('/api/invoices/' + x.id + '/issue', {}); };
  const pay = (x, date, amount, key) => api('/api/invoices/' + x.id + '/pay', { date, amount, idempotencyKey: 'beispiel-' + key });
  const paid = await issue('Thea Muster', ago(60), 34900); await pay(paid, ago(50), 34900, 'zahlung-1');
  const partial = await issue('Jonas Beispiel', ago(12), 48000); await pay(partial, ago(5), 12000, 'zahlung-2');
  await issue('Mara Mustermann', ago(35), 22900);
  await api('/api/invoices', invoice('Nele Beispiel', now, 19900));

  await api('/api/local/crm/leads', { name: 'Paula Beispiel', email: 'paula@example.com', phone: '', package: 'Portrait', message: 'Hast du im Frühjahr noch Termine frei?', source: 'email' });
  await api('/api/local/crm/leads', { name: 'Tom Muster', email: 'tom@example.com', phone: '', package: 'Paarshooting', message: 'Wir hätten gern Bilder am See.', source: 'whatsapp' });

  // Umsätze so verschieben, dass der letzte Beispielmonat der laufende Monat ist; Künftiges bleibt weg.
  const { DatabaseSync } = await import('node:sqlite');
  const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'current.json'), 'utf8')).id, db = new DatabaseSync(path.join(dataDir, 'states', state, 'klarbuch.sqlite'));
  db.exec('PRAGMA busy_timeout=5000');
  const shift = (Number(year) - 2026) * 12 + Number(now.slice(5, 7)) - 12;
  const add = db.prepare('INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  const rows = sampleRows().map(r => ({ ...r, date: plusMonths(r.date, shift) })).filter(r => r.date <= now);
  for (const r of rows) add.run(r.id, r.account, r.date, r.amount, r.currency, r.party, r.iban, r.text, r.date < ago(20) ? 'ignored' : 'open', now, now);
  db.close();
}
