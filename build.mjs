// Baut dist/server: eingebettete Oberflächen-Dateien (generated-*.mjs) und den Einstieg index.js.
// Alle Server-Module (common.mjs, invoices-v2.mjs, invoice-server.mjs, …) gibt es nur einmal im Wurzelordner:
// worker.mjs importiert sie direkt, dist/server/index.js reicht worker.mjs nur durch. So teilen sich
// local-*.mjs und der Worker dieselben Modulinstanzen. Pfade hängen nicht vom Arbeitsverzeichnis ab.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'dist', 'server');
const rel = path.relative(out, root).split(path.sep).join('/');

// Früher kopierte Module: alte Kopien entfernen, stattdessen dünne Weiterleitungen (für ältere Importe
// wie tests/finance-flows.mjs -> dist/server/assets-server.mjs). Weiterleitungen erzeugen keine zweite Instanz.
const forwarded = ['invoice-server.mjs', 'invoice-design.mjs', 'invoice-workflow.mjs', 'common.mjs', 'ledger-server.mjs', 'invoices-v2.mjs', 'assets-server.mjs', 'reports-server.mjs', 'payments-correction.mjs', 'zip-stream.mjs', 'tax-controls.mjs'];
const embedded = [['app.html', 'generated-html.mjs'], ['app.js', 'generated-js.mjs'], ['invoice.js', 'generated-invoice-js.mjs'], ['workspace.js', 'generated-workspace-js.mjs'], ['Anleitung.txt', 'generated-guide.mjs']];

fs.mkdirSync(out, { recursive: true });
const write = (name, text) => { const file = path.join(out, name), tmp = file + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); };
// Eine eigene Fassung der Anleitung (nicht im git) hat Vorrang.
const own = name => { const local = path.join(root, name.replace(/\.(\w+)$/, '.local.$1')); return name.startsWith('Anleitung') && fs.existsSync(local) ? local : path.join(root, name); };
for (const [source, target] of embedded) write(target, 'export default ' + JSON.stringify(fs.readFileSync(own(source), 'utf8')) + ';\n');
write('generated-guide-pdf.mjs', 'export default ' + JSON.stringify(fs.readFileSync(own('Anleitung.pdf')).toString('base64')) + ';\n');
for (const file of forwarded) write(file, `export * from '${rel}/${file}';\n`);
write('index.js', `export { default } from '${rel}/worker.mjs';\n`);

await import('./scripts/build-atelier-theme.mjs');
await import('./scripts/build-night-theme.mjs');
