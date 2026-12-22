// Misst das Tempo der neuen Oberfläche wie am Handy unterwegs: 390 px, Fast 4G, vierfach gebremste CPU, viele Beispieldaten.
// Aufruf: npm run build && node scripts/messen-neu.mjs [ergebnis.json]
// „Bedienbar“: Inhalt steht da und der Hauptfaden ist frei. Gezählt wird, was wirklich über die Leitung geht (gepackt, mit Kopfzeilen).
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { launchBrowser, seed, startServer } from '../tests/fixtures/beispiel-server.mjs';
import { seedMany } from '../tests/fixtures/viele-daten.mjs';

const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const fast4g = { offline: false, latency: 165, downloadThroughput: 9e6 / 8 * .9, uploadThroughput: 1.5e6 / 8 * .9 };
const screens = [['overview', '', '.ko-kpi__value'], ['entries', 'entries', '.entry-item'], ['invoices', 'invoices', '.inv-list button, .inv-list a'], ['bank', 'bank', 'main h1 ~ *, main .stack > * + *'], ['finance', 'finance/overview', 'main .ko-card'], ['receipts', 'receipts', 'main h1']];

// Steht für alles, was lange dauert (Claude, Stripe, Vertragsabgleich): Diese Adresse antwortet erst nach einer Sekunde.
const slow = http.createServer((request, response) => { request.resume(); setTimeout(() => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'beispiel', content: [{ type: 'text', text: 'Fertig.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }, 1000); });
await new Promise(resolve => slow.listen(0, '127.0.0.1', resolve));
const server = await startServer({ port: await freePort(), env: { ANTHROPIC_API_KEY: 'beispiel', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + slow.address().port } });
const browser = await launchBrowser(), out = {}, mark = name => console.error(Math.round(performance.now() / 1000) + ' s: ' + name);
try {
  await seed(server); await seedMany(server); mark('Daten angelegt');

  async function phone() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    const page = await context.newPage(), cdp = await context.newCDPSession(page), net = { requests: 0, bytes: 0, api: [], open: new Set() };
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', fast4g); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    cdp.on('Network.requestWillBeSent', event => { net.requests++; net.open.add(event.requestId); const { pathname, search } = new URL(event.request.url); if (pathname.startsWith('/api/')) net.api.push(pathname.slice(5) + search); });
    cdp.on('Network.requestServedFromCache', event => { net.requests--; net.open.delete(event.requestId); });
    cdp.on('Network.loadingFinished', event => { net.bytes += event.encodedDataLength; net.open.delete(event.requestId); }); cdp.on('Network.loadingFailed', event => net.open.delete(event.requestId));
    return { context, page, net, reset: () => Object.assign(net, { requests: 0, bytes: 0, api: [] }) };
  }
  // Fertig, wenn der Inhalt da ist, kein Platzhalter mehr steht und zwei Bilder gezeichnet sind. Die Zeit misst die Seite selbst.
  const ready = (page, selector) => page.waitForFunction(css => document.querySelector(css) && !document.querySelector('main .skeleton'), selector, { polling: 'raf', timeout: 60000 }).then(() => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now()))))));

  // Ruhe auf der Leitung, höchstens acht Sekunden.
  const quiet = async (net, ms) => { for (let still = 0, all = 0; still < ms && all < 8000; all += 50) { await wait(50); still = net.open.size ? 0 : still + 50; } };

  const starts = { kalt: [], zweiter: [] };
  for (let round = 0; round < 3; round++) {
    const { context, page, net, reset } = await phone();
    for (const kind of ['kalt', 'zweiter']) {
      reset(); await page.goto('about:blank'); reset();
      await page.goto(server.origin + '/neu/', { waitUntil: 'commit' });
      const time = await ready(page, '.ko-kpi__value'), paint = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0);
      mark(kind + ' bedienbar nach ' + Math.round(time)); const atReady = { requests: net.requests, bytes: net.bytes };
      await quiet(net, 1200);
      starts[kind].push({ time, paint, atReady, requests: net.requests, bytes: net.bytes, api: net.api.length });
    }
    await context.close();
  }
  for (const [kind, rows] of Object.entries(starts)) out[kind] = { bedienbarMs: Math.round(median(rows.map(r => r.time))), ersterInhaltMs: Math.round(median(rows.map(r => r.paint))), anfragenBisBedienbar: median(rows.map(r => r.atReady.requests)), kBBisBedienbar: Math.round(median(rows.map(r => r.atReady.bytes)) / 1000), anfragenGesamt: median(rows.map(r => r.requests)), kBGesamt: Math.round(median(rows.map(r => r.bytes)) / 1000), datenabrufe: median(rows.map(r => r.api)) };

  // Bildschirmwechsel: Antippen, Zeit bis zur ersten sichtbaren Änderung und bis zum fertigen Inhalt.
  async function change(page, path, selector) {
    return page.evaluate(async ([target, css]) => {
      const main = document.querySelector('main'), start = performance.now(), before = main.textContent, marked = document.querySelector('.bottom-bar [aria-current]'), frame = () => new Promise(done => requestAnimationFrame(() => done()));
      const link = document.createElement('a'); link.href = target;
      const known = [...document.querySelectorAll('a')].find(a => a.getAttribute('href') === target);
      const event = (type, node) => node.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch' }));
      event('pointerdown', known); await new Promise(done => setTimeout(done, 80)); event('pointerup', known); const click = performance.now(); known.click();
      let first = 0;
      while (performance.now() - start < 8000) {
        await frame();
        if (!first && (main.textContent !== before || document.querySelector('.bottom-bar [aria-current]') !== marked)) first = performance.now() - click;
        if (main.textContent !== before && document.querySelector(css) && !document.querySelector('main .skeleton')) { await frame(); return { first, done: performance.now() - click }; }
      }
      return { first, done: NaN };
    }, ['/neu/' + path, selector]);
  }
  for (const kind of ['erstesMal', 'wieder']) out[kind] = {};
  const rounds = [];
  for (let round = 0; round < 2; round++) {
    const { context, page, net, reset } = await phone();
    await page.goto(server.origin + '/neu/', { waitUntil: 'commit' }); await ready(page, '.ko-kpi__value'); await wait(2500);
    const result = {};
    for (const kind of ['erstesMal', 'wieder']) for (const [name, path, selector] of screens.slice(1)) {
      reset(); const times = await change(page, path, selector); mark(kind + ' ' + name + ' ' + Math.round(times.done)); await quiet(net, 300);
      result[kind + '.' + name] = { ...times, requests: net.requests, kB: net.bytes / 1000, api: net.api };
    }
    rounds.push(result); await context.close();
  }
  for (const key of Object.keys(rounds[0])) { const [kind, name] = key.split('.'), all = rounds.map(r => r[key]); out[kind][name] = { reaktionMs: Math.round(median(all.map(r => r.first))), fertigMs: Math.round(median(all.map(r => r.done))), anfragen: median(all.map(r => r.requests)), kB: Math.round(median(all.map(r => r.kB))), api: all[0].api }; }

  // Warteschlange: Wie lange braucht ein Lesen allein, und wie lange, während Klarbuch auf Claude wartet?
  const reads = ['invoices', 'entries', 'local/bank/notes', 'local/status', 'local/bank', 'local/income-tax/reserve', 'local/crm', 'tax?year=' + new Date().getFullYear(), 'local/finance', 'local/receipt-ai'];
  const timed = async path => { const start = performance.now(), response = await fetch(server.origin + '/api/' + path, { headers: { 'X-Klarbuch-Ansicht': 'neu' } }); await response.arrayBuffer(); return performance.now() - start; };
  out.schlange = {};
  for (const path of reads) { await timed(path); const alone = await timed(path); const ask = fetch(server.origin + '/api/local/ask', { method: 'POST', headers: { Origin: server.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Wie viele Rechnungen sind offen?', history: [] }) }).then(r => r.text()); await wait(100); const behind = await timed(path); await ask; out.schlange[path] = { alleinMs: Math.round(alone * 10) / 10, waehrendClaudeMs: Math.round(behind) }; }
  const text = JSON.stringify(out, null, 1); if (process.argv[2]) fs.writeFileSync(process.argv[2], text); console.log(text);
} finally { await browser.close(); await server.stop(); slow.close(); }
