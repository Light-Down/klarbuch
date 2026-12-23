// Tempo der neuen Oberfläche: Größen, Zwischenspeicher, Anzahl der Abrufe, Lesen neben der Warteschlange, Verbindungsabbruch, Startbildschirm.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { encodingFor } from '../../local-packen.mjs';
import { createStore } from '../../local-storage.mjs';
import { readBeside } from '../../local-lesen.mjs';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { openDatabase, seedMany } from '../fixtures/viele-daten.mjs';

assert.deepEqual(['br, gzip', 'gzip;q=1.0, deflate', 'br;q=0, gzip', 'identity', undefined].map(encodingFor), ['br', 'gzip', 'gzip', null, null]);

// Was die Startseite lädt, bleibt klein. Wird eine Grenze gerissen: erst nachsehen, was dazugekommen ist, dann anheben.
const web = path.join(root, 'dist', 'web'), page = fs.readFileSync(path.join(web, 'index.html'), 'utf8'), packed = pattern => fs.statSync(path.join(web, page.match(pattern)[1] + '.br')).size;
assert.ok(packed(/\/neu\/(assets\/index-[\w-]+\.js)/) < 90_000, 'Startprogramm unter 90 kB gepackt'); assert.ok(packed(/\/neu\/(assets\/index-[\w-]+\.css)/) < 15_000, 'Start-CSS unter 15 kB gepackt');
for (const [id, files] of Object.entries(JSON.parse(fs.readFileSync(path.join(web, 'bildschirme.json'), 'utf8')))) assert.ok(files.reduce((sum, file) => sum + fs.statSync(path.join(web, file + '.br')).size, 0) < 30_000, id + ' unter 30 kB gepackt');

// Leseverbindung: fester Stand, Schreiben unmöglich, danach wieder die Hauptverbindung.
{
  const temp = fs.mkdtempSync('/tmp/klarbuch-lesen-'), store = createStore(root, path.join(temp, 'data')), count = () => store.sqlite.prepare('SELECT COUNT(*) n FROM settings').get().n, add = key => store.sqlite.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(key, '1');
  try {
    const main = store.sqlite; add('a');
    let go, left; const gate = new Promise(resolve => { go = resolve; });
    const reader = store.readOnly(async () => { assert.notEqual(store.sqlite, main); const before = count(); left = gate.then(() => store.sqlite); await gate; return [before, count(), (await store.DB.prepare('SELECT COUNT(*) n FROM settings').first()).n]; });
    main.exec('BEGIN'); add('b');
    assert.equal(await store.readOnly(async () => count()), 1, 'eine laufende Änderung ist nicht zu sehen');
    main.exec('COMMIT'); go();
    assert.deepEqual(await reader, [1, 1, 1], 'ein Lesevorgang sieht durchgehend denselben Stand'); await left;
    assert.equal(await store.readOnly(async () => count()), 2); assert.equal(store.sqlite, main);
    for (const write of [() => add('c'), () => store.DB.prepare('DELETE FROM settings').run(), () => store.DB.batch([store.DB.prepare('DELETE FROM settings')]), () => store.sqlite.exec('CREATE TABLE x (y)')]) await assert.rejects(store.readOnly(async () => write()), /readonly|transaction within/);
    assert.equal(count(), 2);
    // Will ein Weg doch schreiben, läuft er einmal ganz in der Schlange. Gewollte Fehler (404) gehen direkt zurück.
    let queued = 0; const enqueue = fn => { queued++; return fn(); };
    assert.equal(await (await readBeside({ store, enqueue, handle: async () => { add('c'); return new Response(String(count())); } })).text(), '3'); assert.equal(queued, 1);
    await assert.rejects(readBeside({ store, enqueue, handle: async () => { throw Object.assign(Error('Nicht gefunden.'), { status: 404 }); } }), /Nicht gefunden/); assert.equal(queued, 1);
    // Anderer Datenstand (Wiederherstellung): keine Verbindung zum alten.
    store.activate('00000000-neu'); assert.equal(await store.readOnly(async () => count()), 0);
  } finally { store.close(); fs.rmSync(temp, { recursive: true, force: true }); }
}

const raw = (origin, pathname, headers = {}) => new Promise((resolve, reject) => http.get(origin + pathname, { headers }, response => { const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) })); }).on('error', reject));
const neu = { 'X-Klarbuch-Ansicht': 'neu' };

// Steht für alles, was lange dauert: Claude antwortet erst, wenn der Test es erlaubt.
let asked = 0, free = false; const waiting = [], answer = () => { free = true; for (const send of waiting.splice(0)) send(); };
const slow = http.createServer((request, response) => { request.resume(); asked++; waiting.push(() => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'beispiel', content: [{ type: 'text', text: 'Fertig.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }); if (free) answer(); });
await new Promise(resolve => slow.listen(0, '127.0.0.1', resolve));
const env = { ANTHROPIC_API_KEY: 'beispiel', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + slow.address().port };

try { await neuTest('Tempo: Ausliefern, Abrufe, Warteschlange, Verbindungsabbruch, Startbildschirm', async ({ server, api, open, phone }) => {
  await seedMany(server, { entries: 120, invoices: 6, transactions: 150, receipts: 5 });
  const { origin } = server;

  // Ausliefern: gepackt, dauerhaft behalten, Startseite immer frisch
  const start = await raw(origin, '/neu/'), html = start.body.toString(), script = html.match(/\/neu\/assets\/index-[\w-]+\.js/)[0];
  assert.equal(start.headers['cache-control'], 'no-cache'); assert.equal(start.headers['content-encoding'], undefined);
  assert.equal(zlib.brotliDecompressSync((await raw(origin, '/neu/', { 'Accept-Encoding': 'gzip, br' })).body).toString(), html);
  assert.match(html, /rel="preload" as="font"[^>]+\/neu\/assets\/Geist-Variable-/); assert.match(html, /rel="modulepreload"[^>]+\/neu\/assets\/screen-/);
  const editor = (await raw(origin, '/neu/invoices/new')).body.toString().match(/modulepreload[^>]+href="([^"]+)"/)[1]; assert.notEqual(editor, html.match(/modulepreload[^>]+href="([^"]+)"/)[1], 'jeder Bildschirm bringt seine eigenen Dateien mit');
  const plain = await raw(origin, script);
  for (const [accept, unpack] of [['br', zlib.brotliDecompressSync], ['gzip', zlib.gunzipSync]]) {
    const small = await raw(origin, script, { 'Accept-Encoding': accept });
    assert.equal(small.headers['content-encoding'], accept); assert.equal(small.headers.vary, 'Accept-Encoding'); assert.match(small.headers['cache-control'], /max-age=31536000, immutable/); assert.ok(small.body.length < plain.body.length / 2.5); assert.ok(unpack(small.body).equals(plain.body));
  }
  // Daten: nur für die neue Oberfläche gepackt, Inhalt gleich
  const entries = await raw(origin, '/api/entries', { 'Accept-Encoding': 'br' }), small = await raw(origin, '/api/entries', { 'Accept-Encoding': 'br', ...neu });
  assert.equal(entries.headers['content-encoding'], undefined, 'die alte Ansicht bekommt dieselbe Antwort wie bisher'); assert.equal(entries.headers['cache-control'], small.headers['cache-control']);
  assert.equal(small.headers['content-encoding'], 'br'); assert.ok(small.body.length < entries.body.length / 4); assert.ok(zlib.brotliDecompressSync(small.body).equals(entries.body));

  // Lesen neben der Warteschlange: Während dort eine lange Aufgabe läuft (hier ein Kategorie-Vorschlag von Claude), antworten die Lesewege sofort, mit demselben Inhalt.
  const year = new Date().getFullYear(), month = new Date().toISOString().slice(0, 7), invoice = (await api('/api/invoices'))[0], audit = (await api('/api/audit?limit=1'))[0], tx = (await api('/api/local/bank')).transactions[0];
  const reads = ['entries', 'invoices', 'sender', 'assets', 'documents', 'audit?limit=5', 'audit/' + audit.id, 'tax?year=' + year, 'month-report?month=' + month, 'month-note?month=' + month, 'annual-preparation?year=' + year,
    'local/status', 'local/live-copy', 'local/crm', 'local/bank', 'local/bank/notes', 'local/bank/erledigt?limit=5', 'local/bank/umsatz/' + tx.id, 'local/income-tax?year=' + year, 'local/income-tax/reserve', 'local/stripe/links/status', 'local/finance', 'local/receipt-ai', 'local/receipt-ai/settings', 'local/invoices/' + invoice.id + '/delivery/history'];
  const same = body => body.toString().replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'Zeit'); // Berichte tragen den Zeitpunkt der Abfrage
  await api('/api/local/finance'); // merkt sich beim ersten Mal die erkannten Abos
  const { db } = openDatabase(server.dataDir), stand = () => db.prepare('PRAGMA data_version').get().data_version, before = Object.fromEntries(await Promise.all(reads.map(async item => [item, same((await raw(origin, '/api/' + item)).body)])));
  asked = 0; const written = stand(), question = api('/api/local/assist/category', { type: 'expense', description: 'Völlig Unbekanntes', amount: 5, categories: ['Material', 'Miete'] }); for (let i = 0; !asked && i < 250; i++) await new Promise(resolve => setTimeout(resolve, 20)); assert.ok(asked, 'die lange Aufgabe läuft');
  let oldDone = false; const old = raw(origin, '/api/entries').then(result => { oldDone = true; return result; });
  try { for (const item of reads) {
    const result = await Promise.race([raw(origin, '/api/' + item, neu), new Promise((_, reject) => setTimeout(reject, 3000, Error(item + ' wartet in der Schlange')))]);
    assert.equal(result.status, 200, item); assert.equal(same(result.body), before[item], item);
  }
  assert.equal((await raw(origin, '/api/audit/fehlt', neu)).status, 404); assert.equal((await raw(origin, '/api/entries', { ...neu, Origin: 'https://example.com' })).status, 403);
  assert.equal(stand(), written, 'Lesen ändert nichts an der Datenbank'); assert.equal(oldDone, false, 'die alte Ansicht wartet wie bisher'); }
  finally { answer(); } // sonst käme der Server nach einem Fehler nie zur Ruhe
  await question; assert.equal((await old).status, 200); db.close();
  // „Frag Klarbuch“ hält nichts auf: Während Claude antwortet, lässt sich speichern, auch aus der alten Ansicht.
  asked = 0; free = false; const thinking = api('/api/local/ask', { question: 'Wie viele Rechnungen sind offen?', history: [] }); for (let i = 0; !asked && i < 250; i++) await new Promise(resolve => setTimeout(resolve, 20)); assert.ok(asked, 'die Frage an Claude läuft');
  try { await Promise.race([api('/api/month-note?month=' + month, { note: 'Während der Frage gespeichert', agreedAmount: 0, transferredAmount: 0 }), new Promise((_, reject) => setTimeout(reject, 3000, Error('Speichern wartet auf Claude')))]); } finally { answer(); }
  assert.equal((await thinking).answer, 'Fertig.'); assert.equal((await api('/api/month-note?month=' + month)).note, 'Während der Frage gespeichert');
  // Eigene Änderungen sind sofort zu sehen.
  const form = new FormData(); for (const [key, value] of Object.entries({ date: month + '-01', description: 'Eben gebucht', type: 'expense', amount: '12.5', category: 'Material', classification: 'operating', turnover: '0' })) form.set(key, value);
  await api('/api/entries', form); assert.ok(JSON.parse((await raw(origin, '/api/entries', neu)).body).some(entry => entry.description === 'Eben gebucht'));

  // Start: jeder Datenweg einmal, Dateien beim zweiten Mal gar nicht mehr
  const small390 = await phone('settings'), calls = []; await small390.locator('main h1').waitFor(); small390.on('request', request => calls.push(new URL(request.url()).pathname));
  const loaded = async () => { await small390.locator('.ko-kpi__value').first().waitFor(); await small390.waitForLoadState('networkidle'); };
  await small390.goto(origin + '/neu/'); await loaded();
  const data = calls.filter(item => item.startsWith('/api/')); assert.deepEqual(data, [...new Set(data)], 'nichts wird doppelt geholt'); assert.ok(data.length <= 8, 'höchstens acht Abrufe beim Start: ' + data);
  await small390.goto('about:blank'); await small390.goto(origin + '/neu/'); await loaded();
  const again = await small390.evaluate(() => performance.getEntriesByType('resource').filter(item => item.name.includes('/neu/assets/')).map(item => item.transferSize)); assert.ok(again.length > 3 && again.every(size => size === 0), 'Dateien kommen aus dem Zwischenspeicher');

  // Bildschirmwechsel: sofort sichtbar, auch wenn der Server trödelt; Bekanntes steht beim Zurückkehren gleich da
  await small390.route('**/api/local/bank', async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.continue().catch(() => {}); });
  const tap = name => small390.evaluate(async label => { const link = [...document.querySelectorAll('.bottom-bar a')].find(item => item.textContent.includes(label)), begin = performance.now(); link.click(); while (link.getAttribute('aria-current') !== 'page' && performance.now() - begin < 5000) await new Promise(requestAnimationFrame); return performance.now() - begin; }, name);
  assert.ok(await tap('Belege') < 100, 'Antippen zeigt in unter 100 ms etwas'); await small390.locator('main .skeleton').first().waitFor(); await small390.waitForFunction(() => !document.querySelector('main .skeleton'));
  await tap('Rechnungen'); await small390.locator('.inv-list').waitFor(); await small390.waitForTimeout(100); await tap('Belege');
  await small390.locator('main h1', { hasText: 'Belege' }).waitFor({ timeout: 1000 }); assert.equal(await small390.locator('main .skeleton').count(), 0, 'Bekanntes steht sofort da');
  await small390.unroute('**/api/local/bank');

  // Verbindung weg: verständlicher Hinweis, Eingaben bleiben, nichts wird von selbst noch einmal gesendet
  const form390 = await phone('entries?neu=income'), sheet = form390.getByRole('dialog'), field = sheet.getByLabel('Beschreibung'); await field.fill('Unterwegs erfasst'); await form390.waitForTimeout(3500); // Bildschirme laden im Hintergrund vor
  await sheet.getByLabel('Betrag').fill('9,90'); await form390.context().setOffline(true); let posts = 0; form390.on('request', request => { if (request.method() === 'POST') posts++; });
  await sheet.getByRole('button', { name: 'Buchung speichern' }).tap();
  await form390.locator('.connection-note', { hasText: 'Keine Verbindung zu Klarbuch.' }).waitFor(); await form390.getByText('Klarbuch ist gerade nicht erreichbar.').first().waitFor(); await checkLayout(form390);
  assert.equal(await field.inputValue(), 'Unterwegs erfasst'); const sent = posts;
  await form390.context().setOffline(false); await form390.locator('.toast', { hasText: 'Wieder verbunden.' }).waitFor(); await form390.locator('.connection-note').waitFor({ state: 'detached' });
  await form390.waitForTimeout(500); assert.equal(await field.inputValue(), 'Unterwegs erfasst'); assert.equal(posts, sent, 'nichts wird von selbst wiederholt'); assert.ok(!(await api('/api/entries')).some(entry => entry.description === 'Unterwegs erfasst'));
  // Vorgeladene Bildschirme öffnen auch ohne Verbindung
  await small390.waitForTimeout(3000); await small390.context().setOffline(true); await tap('Rechnungen'); await small390.locator('.inv-list').waitFor(); await small390.context().setOffline(false);

  // Startbildschirm: Manifest, Symbole, Kurzbefehle
  const manifest = JSON.parse((await raw(origin, '/neu/klarbuch.webmanifest')).body); assert.equal(manifest.start_url, '/neu/'); assert.equal(manifest.display, 'standalone'); assert.notEqual(manifest.name, 'Klarbuch', 'die Testumgebung heißt auf dem Startbildschirm anders');
  assert.match((await raw(origin, '/neu/klarbuch.webmanifest')).headers['content-type'], /application\/manifest\+json/);
  for (const icon of manifest.icons) assert.equal((await raw(origin, icon.src)).headers['content-type'], icon.type);
  const scan = await phone(manifest.shortcuts.find(item => item.name === 'Beleg scannen').url.replace('/neu/', '')); await scan.locator('dialog[open]', { hasText: 'Beleg scannen' }).waitFor(); assert.equal(new URL(scan.url()).search, '');
  const bill = await phone(manifest.shortcuts.find(item => item.name === 'Neue Rechnung').url.replace('/neu/', '')); await bill.locator('main form, main .editor, main input').first().waitFor();
  // Farbe der Statusleiste schon vor dem Programm
  const light = await open('', { colorScheme: 'light' }); await light.evaluate(() => localStorage.setItem('klarbuch-theme', 'system')); await light.reload({ waitUntil: 'commit' }); await light.waitForFunction(() => document.querySelector('meta[name=theme-color]')?.content === '#f6f4fb');
}, { env, allowed: [/ERR_INTERNET_DISCONNECTED/, /ERR_FAILED/] }); } finally { slow.close(); slow.closeAllConnections(); }
