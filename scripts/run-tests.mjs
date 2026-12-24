// Führt die Testdateien in tests/ aus, mehrere gleichzeitig, und gibt am Ende eine Übersicht aus.
// Aufruf: node scripts/run-tests.mjs [offline|online|alle] [Muster]   z. B. node scripts/run-tests.mjs offline 'bank|match'
// offline (Standard): alles, was nur Wegwerf-Ordner braucht. online: gegen die Neon-Testdatenbank (tests/online-prereq.mjs).
// Was im gemeinsamen Lauf scheitert, läuft danach noch einmal allein: Dann ist klar, ob es an der Last lag.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.dirname(import.meta.dirname), [mode = 'offline', pattern = ''] = process.argv.slice(2);
if (!['offline', 'online', 'alle'].includes(mode)) { console.error('Unbekannte Auswahl: ' + mode + ' (offline|online|alle)'); process.exit(2); }
// Tests laufen immer mit den erfundenen Werten, nie mit der eigenen owner.local.json.
const env = { ...process.env, KLARBUCH_OWNER_CONFIG: path.join(root, 'owner.example.json') };
const testFile = /^(?!fixtures).*\.(?:mjs|ts)$/, isOnline = name => name.startsWith('online-');
const files = fs.readdirSync(path.join(root, 'tests'), { recursive: true }).map(name => name.split(path.sep).join('/')).filter(name => testFile.test(name) && name !== 'online-prereq.mjs').sort();
const list = files.filter(name => mode === 'alle' || isOnline(name) === (mode === 'online')).flatMap(name => name.startsWith('invoice-delivery') ? [[name], [name, '--live']] : [[name]])
  .filter(args => new RegExp(pattern).test(args.join(' ')));

const run = args => new Promise(resolve => {
  const started = Date.now(), child = spawn(process.execPath, [path.join(root, 'tests', args[0]), ...args.slice(1)], { cwd: root, env });
  let output = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 240_000);
  child.on('exit', (code, signal) => { clearTimeout(timer); resolve({ args, ok: code === 0, code: code ?? signal, output, seconds: Math.round((Date.now() - started) / 100) / 10 }); });
});
const queue = [...list], results = [], workers = Number(process.env.KLARBUCH_TEST_WORKERS) || Math.min(5, os.availableParallelism() + 1);
await Promise.all(Array.from({ length: workers }, async () => {
  while (queue.length) { const result = await run(queue.shift()); results.push(result); console.log(`${result.ok ? 'OK    ' : 'FEHLER'} ${result.args.join(' ')} (${result.seconds} s)`); }
}));
const failed = [];
for (const { args } of results.filter(result => !result.ok)) {
  const again = await run(args);
  if (again.ok) console.log('OK erst im Einzellauf: ' + args.join(' ')); else { failed.push(args); console.log(`\n=== FEHLER ${args.join(' ')}, Code ${again.code}\n${again.output}`); }
}
console.log(`\n${list.length - failed.length}/${list.length} bestanden` + (failed.length ? ', offen: ' + failed.map(args => args.join(' ')).join(', ') : ''));
process.exit(failed.length ? 1 : 0);
