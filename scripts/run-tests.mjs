// Führt Testdateien nacheinander aus, läuft bei Fehlern weiter und gibt am Ende eine Übersicht aus.
// Aufruf: node scripts/run-tests.mjs [offline|online|alle]  (Standard: offline)
// offline: alle Tests, die nur Wegwerf-Ordner (und lesend die lokale Klarbuch-Test-Kopie) brauchen.
// online:  Tests gegen die Neon-Testdatenbank und den PHP-Vertragsserver (externe Dienste, siehe tests/online-prereq.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Tests laufen immer mit den erfundenen Werten, nie mit der eigenen owner.local.json.
process.env.KLARBUCH_OWNER_CONFIG = path.join(root, 'owner.example.json');
const offline = [
  ['local-flows'], ['local-server'], ['local-environments'], ['stripe-sandbox'],
  ['invoice-delivery'], ['invoice-delivery', '--live'], ['live-mode'], ['smtp-delivery'], ['mailboxes'], ['draft-trash'],
  ['payment-confirmation'], ['payment-statement'], ['true-love'], ['media-design'], ['pay-code'], ['historical-invoices'], ['finance-flows'],
  ['contract-sync'], ['contract-auto-send'], ['contract-stripe-deposit'], ['crm'],
  ['income-tax'], ['tax-elster'], ['tax-export'], ['receipt-ai'], ['mail-receipts'], ['ask'], ['einvoice'], ['income-overview'], ['pdf-exit'], ['ersatz'], ['bank'], ['bank-readable'], ['quiet-refresh-mirror'], ['backup-retention'], ['year-archive'], ['idle-load'], ['ai-assist'], ['ai-cost'], ['mail-rules'], ['match'], ['scan'], ['finance'], ['live-copy'], ['remote-access'], ['neu-browser']
];
// Je Bildschirm der neuen Oberfläche eine eigene Datei in tests/neu/.
offline.push(...fs.readdirSync(path.join(root, 'tests', 'neu')).filter(name => name.endsWith('.mjs')).sort().map(name => ['neu/' + name.slice(0, -4)]));
const online = [['online-sync'], ['online-delete'], ['online-concurrency']];
const mode = process.argv[2] || 'offline';
const list = mode === 'online' ? online : mode === 'alle' ? [...offline, ...online] : mode === 'offline' ? offline : null;
if (!list) { console.error('Unbekannte Auswahl: ' + mode + ' (offline|online|alle)'); process.exit(2); }

const results = [];
for (const [name, ...args] of list) {
  const label = [name, ...args].join(' '), started = Date.now();
  process.stdout.write(`\n=== ${label}\n`);
  const r = spawnSync(process.execPath, [path.join(root, 'tests', name + '.mjs'), ...args], { cwd: root, stdio: 'inherit', env: process.env });
  results.push({ label, ok: r.status === 0, code: r.status ?? r.signal, seconds: Math.round((Date.now() - started) / 100) / 10 });
}
console.log('\n=== Übersicht');
for (const r of results) console.log(`${r.ok ? 'OK    ' : 'FEHLER'} ${r.label} (${r.seconds} s${r.ok ? '' : ', Code ' + r.code})`);
const failed = results.filter(r => !r.ok);
console.log(`${results.length - failed.length}/${results.length} bestanden`);
process.exit(failed.length ? 1 : 0);
