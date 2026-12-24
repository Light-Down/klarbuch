// Private local application; deliberately listens only on the loopback address.
import http, { type IncomingMessage } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import worker from './worker.ts';
import { esc } from '../store/html.ts';
import { createStore, readJson, type Store } from '../store/storage.ts';
import { createServices } from './services.ts';
import { resolveEnvironment } from './environments.ts';
import { requestLimit } from '../store/ersatz.ts';
import { remoteAccess } from './remote.ts';
import { liveSource } from '../store/live-copy.ts';
import { createHash } from 'node:crypto';
import { owner, ownerText } from './owner.ts';
import { createNeu, isNeu } from './web.ts';
import { isAsk } from '../ai/ask.ts';
import { isPureRead, readBeside } from './read-beside.ts';
import { packJson } from './pack.ts';
import { errorInfo, json, today } from './common.ts';
process.umask(0o077);
const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const configFile = path.join(root, 'local-config.json');
const config = fs.existsSync(configFile) ? readJson(configFile) : {};
const profile = resolveEnvironment(root, config);
const { dataRoot, archiveRoot, driveRoot, port, origin, environment } = profile;
const remote = remoteAccess(profile);
const neu = createNeu({ root, profile });
// Ersatzbetrieb: Auf dem Mac startet die Buchhaltung nur, wenn der Abgleich eine aktuelle Fuji-Kopie
// bereitgelegt hat (ersatz-bereit.json) und die Gerätekennung M gesetzt ist. Sonst wie bisher abbrechen.
let ersatz: { at: string } | null = null;
if (process.platform === 'darwin' && !environment.testing && fs.existsSync(path.join(dataRoot, 'fuji-live'))) {
  const marker = path.join(dataRoot, 'ersatz-bereit.json');
  if (process.env.KLARBUCH_NODE !== 'M' || !fs.existsSync(marker)) {
    console.error('Die Buchhaltung läuft auf dem Fuji. Bitte den Klarbuch-SSH-Tunnel prüfen.');
    process.exit(1);
  }
  ersatz = readJson(marker);
  console.log('Ersatzbetrieb auf dem Mac, Fuji-Stand vom ' + ersatz!.at);
}
const ersatzBanner = ersatz
  ? `<div role="status" style="position:sticky;top:0;z-index:9999;background:#7a2e0e;color:#fff;padding:10px 16px;font:600 14px/1.4 system-ui,sans-serif;text-align:center">Ersatzbetrieb auf dem Mac: Der Fuji ist nicht erreichbar. Stand vom ${esc(String(ersatz.at))}. Neue Rechnungen bekommen M-Nummern und gehen automatisch an den Fuji, sobald er wieder da ist.</div>`
  : '';
// Nur die Buchhaltung fragt die Bank ab. Testumgebung 1 (Port 8789) übernimmt die Umsätze lesend aus der Buchhaltung:
// mit eigenen Standard-Daten automatisch (abschaltbar mit KLARBUCH_BANK_MIRROR=0), mit eigenem KLARBUCH_DATA_DIR
// (z. B. Testumgebung auf dem Fuji) nur, wenn ausdrücklich KLARBUCH_BANK_MIRROR=1 gesetzt ist.
// Alle anderen Testumgebungen haben keinen Bankabruf.
const bankMirror =
  process.env.KLARBUCH_BANK_MIRROR === '1' ||
  (!process.env.KLARBUCH_DATA_DIR && process.env.KLARBUCH_BANK_MIRROR !== '0');
const bankSource = !environment.testing ? 'bank' : port === 8789 && bankMirror ? { mirror: profile.urls.main! } : 'off';
let store: Store, services: ReturnType<typeof createServices> | undefined;
let dirty = false, closing = false, lastRefresh = 0, backupTimer: NodeJS.Timeout | undefined, queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
  const task = queue.then(fn);
  queue = task.catch(e => console.error('Klarbuch:', e.message));
  return task;
}
/** Aufgabe ohne Anfrage dahinter: Ein Fehler wird nur gemeldet. */
const attempt = async (fn: () => unknown) => {
  try {
    await fn();
  } catch (e) {
    console.error('Klarbuch Hintergrundaufgabe fehlgeschlagen:', errorInfo(e).stack || e);
  }
};
// Nach einer Anfrage wird nur gesichert, wenn sich der Datenstand wirklich geändert hat (nicht bei jeder Frage an die KI oder jedem Knopfdruck).
function scheduleBackup() {
  dirty = true;
  clearTimeout(backupTimer);
  const run = async () => {
    if (services!.needsBackup()) await services!.backup('automatisch nach Änderungen', { detach: true });
    dirty = false;
  };
  backupTimer = setTimeout(() => enqueue(() => attempt(run)), 10000).unref();
}
// „Jetzt aktualisieren“: ruft die Oberfläche beim Öffnen auf. Mails und Bank starten im Hintergrund, die übrigen
// Abgleiche (Verträge, Stripe, Ablage) laufen danach einmal, höchstens alle 5 Minuten.
function refresh() {
  const started = services!.refresh(), due = Date.now() - lastRefresh >= 5 * 60 * 1000;
  if (due) {
    lastRefresh = Date.now();
    const run = async () => {
      await services!.start();
      if (services!.needsBackup()) scheduleBackup();
    };
    setTimeout(() => enqueue(() => attempt(run)), 0).unref();
  }
  return json({ ...started, abgleich: due ? 'gestartet' : 'frisch' });
}
async function answer(request: Request, pathname: string): Promise<Response> {
  const { method } = request;
  if (pathname === '/api/local/refresh' && method === 'POST') return refresh();
  const local = await services!.route(request);
  if (local) {
    if (method === 'POST' && local.ok && pathname !== '/api/local/income-tax/calculate' && !isAsk(method, pathname)) scheduleBackup();
    return local;
  }
  const result = await worker.fetch(await services!.prepareRequest(request), { DB: store.DB, BUCKET: store.BUCKET });
  if (!reads(method) && result.ok) {
    scheduleBackup();
    try {
      await services!.reconcile();
      await services!.afterMutation();
    } catch (e) {
      console.error('Archivierung:', errorInfo(e).message);
    }
  }
  return result;
}
const reads = (method: string) => method === 'GET' || method === 'HEAD';

/** Nimmt eine Anfrage nur von der eigenen Adresse an. Ergebnis: der Grund der Ablehnung oder null. */
function refusal({ headers }: IncomingMessage, method: string, pathname: string, viaRemote: boolean | null) {
  if (viaRemote === false) return 'Die Anfrage wurde nicht akzeptiert.';
  // Ausnahme: Rückkehr von der Bank (Weiterleitung über die eigene Website), nur GET und nur mit passendem state.
  const bankReturn = reads(method) && pathname === '/bank/rueckkehr';
  if (headers.host !== `127.0.0.1:${port}` || (headers.origin && headers.origin !== origin)
    || (headers['sec-fetch-site'] === 'cross-site' && !bankReturn)) return 'Bitte die lokale Adresse 127.0.0.1 verwenden.';
  const webhook = pathname === '/api/local/stripe/webhook' && method === 'POST';
  return reads(method) || headers.origin === origin || webhook ? null : 'Die Anfrage wurde nicht akzeptiert.';
}
/** Liest den Inhalt der Anfrage; null, wenn er zu groß ist. */
async function readBody(incoming: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
/** Feste Dateien: Browser darf sie behalten und fragt nur kurz nach, ob sie sich geändert haben (ETag, dann 304 ohne Inhalt). */
async function withTag(response: Response, known?: string) {
  const bytes = await response.arrayBuffer(), headers = new Headers(response.headers);
  const tag = '"' + createHash('sha1').update(Buffer.from(bytes)).digest('base64url') + '"';
  headers.set('ETag', tag);
  headers.set('Cache-Control', 'no-cache');
  return known === tag ? new Response(null, { status: 304, headers }) : new Response(bytes, { headers });
}

const server = http.createServer(async (incoming, outgoing) => {
  const end = (status: number, text?: string, headers = {}) => void outgoing.writeHead(status, headers).end(text);
  try {
    if (closing) return end(503, 'Klarbuch wird beendet.');
    const method = incoming.method || 'GET';
    // Zugriff über Tailscale (nur wenn eingerichtet): wird geprüft und danach wie eine lokale Anfrage behandelt.
    const viaRemote = remote.accept(incoming.headers), url = new URL(incoming.url!, origin), { pathname } = url;
    const refused = refusal(incoming, method, pathname, viaRemote);
    if (refused) return end(403, refused);
    const limit = pathname === '/api/local/restore/preview' ? 512 * 1024 * 1024 : requestLimit(pathname, 15 * 1024 * 1024);
    const body = await readBody(incoming, limit);
    if (!body) return end(413, 'Anfrage zu groß.');
    // Bewusst nur vorläufig (302, nicht gemerkt): So lässt sich die Hauptadresse jederzeit wieder umstellen.
    if ((pathname === '/' || pathname === '/alt') && reads(method)) return end(302, undefined, { Location: '/neu/', 'Cache-Control': 'no-store' });

    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, String(value));
    const request = new Request(url, { method, headers, body: reads(method) ? undefined : body });
    // Feste Dateien warten nicht in der Schlange hinter Sicherungen, Abgleichen oder Versand: Sie lesen nur Dateien.
    // Die Oberfläche (/neu) besteht nur aus festen Dateien.
    const neuView = isNeu(method, pathname);
    const staticAsset = !neuView && reads(method) && /^\/(?!api\/)[\w./-]+\.(?:css|js|woff2?|ttf|otf|png|svg|ico|webp|jpe?g)$/.test(pathname);
    const handle = () => answer(request, pathname);
    let response: Response;
    if (neuView) response = neu(pathname, { rewrite: viaRemote ? remote.rewrite : undefined, banner: ersatzBanner, headers: incoming.headers });
    // „Frag Klarbuch“ liest nur und wartet lange auf Claude: neben der Schlange, sonst stünde solange das Speichern still.
    else if (staticAsset || isAsk(method, pathname)) response = await handle();
    else response = isPureRead(method, pathname) ? await readBeside({ store, handle, enqueue }) : await enqueue(handle);
    if (!neuView && owner.texts.length && response.body && response.headers.get('content-type')?.startsWith('text/html')) {
      const { status, headers } = response;
      response = new Response(ownerText(await response.text()), { status, headers });
    }
    if (staticAsset && response.ok && response.body) response = await withTag(response, incoming.headers['if-none-match']);
    if (!neuView) response = await packJson(response, incoming.headers['accept-encoding']);
    // Die Belegerkennung in der Oberfläche ist WebAssembly. Das erlaubt nur diese, kein eval() für Skripte.
    outgoing.writeHead(response.status, {
      ...Object.fromEntries(response.headers),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': `default-src 'self' data: blob:; script-src 'self'${neuView ? " 'wasm-unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'`,
    });
    if (response.body && method !== 'HEAD') await pipeline(Readable.fromWeb(response.body as never), outgoing);
    else outgoing.end();
  } catch (e) {
    const { status, message, stack } = errorInfo(e);
    console.error('Lokaler Server:', status ? message : stack || String(e));
    if (outgoing.headersSent) return void outgoing.destroy();
    const error = status ? message : 'Lokale Funktion fehlgeschlagen. Bitte die Verbindung und Einstellungen prüfen.';
    end(status || 500, JSON.stringify({ error }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  }
});
/** Holt eine fehlgeschlagene Drive-Kopie nach oder sichert, wenn seit gestern oder der letzten Änderung keine Sicherung entstand. */
async function dailyBackup(force: boolean, save: () => Promise<unknown>) {
  const { lastBackup, driveError } = services!.getStatus();
  if (force || !lastBackup || services!.needsBackup() || today(new Date(lastBackup.at)) !== today()) await attempt(save);
  else if (driveError) services!.mirror(lastBackup.path);
}
server.listen(port, '127.0.0.1', () => {
  try {
    store = createStore(root, dataRoot);
    const started = services = createServices({
      root, archiveRoot, driveRoot, store, worker, environment, origin, bankSource,
      liveSource: environment.testing && (port === 8789 || process.env.KLARBUCH_LIVE_DATA_DIR) ? liveSource() : null,
    });
    started.structure(today().slice(0, 4));
    console.log('Klarbuch lokal: ' + origin);
    console.log('Daten: ' + dataRoot);
    console.log('Ablage: ' + archiveRoot);
    enqueue(async () => {
      await started.start();
      await dailyBackup(false, () => started.backup('beim Start'));
    });
  } catch (e) {
    console.error(errorInfo(e).message);
    server.close();
    process.exitCode = 1;
  }
});
// Leerlauf-Takte. Bank und Mail haben eigene Zeitpläne; der volle Abgleich läuft außerdem beim Start und beim Öffnen der Oberfläche.
const MINUTE = 60 * 1000, timers: NodeJS.Timeout[] = [];
const every = (time: number, run: (running: NonNullable<typeof services>) => unknown) =>
  timers.push(setInterval(() => services && enqueue(() => run(services!)), time).unref());
// Nur der billige Änderungs-Check (und in Testumgebungen der Online-Abgleich).
every(MINUTE, async running => {
  if (environment.testing) await running.onlineSync();
  if (running.needsBackup()) scheduleBackup();
});
// Kurzer Blick auf neue Verträge (Kunde wartet auf den Bezahl-Knopf), stündlich der volle Abgleich.
every(MINUTE / 3, running => running.contractQuick());
every(60 * MINUTE, running => running.contractSync());
// Stripe-Abgleich (der Stripe-Lauscher meldet Zahlungen sofort), Nachweise, Ablage nur bei Änderungen.
every(15 * MINUTE, async running => {
  await running.periodic();
  if (running.needsBackup()) scheduleBackup();
});
every(15 * MINUTE, async running => {
  await dailyBackup(dirty, async () => {
    await running.reconcile();
    await running.backup('automatische Tagessicherung', { detach: true });
    dirty = false;
  });
  // Nach der Tagessicherung: Am 1. Januar entsteht das Archiv des alten Jahres, danach monatlich nur bei Änderungen.
  await running.yearArchive.tick();
});
function halt() {
  clearTimeout(backupTimer);
  timers.forEach(clearInterval);
  services?.stop();
}
server.on('error', e => {
  console.error(errorInfo(e).code === 'EADDRINUSE' ? `Klarbuch läuft bereits oder der Port ${port} ist belegt.` : e.message);
  halt();
  store?.close();
  process.exitCode = 1;
});
async function shutdown() {
  if (closing) return;
  closing = true;
  halt();
  server.close();
  server.closeIdleConnections();
  await enqueue(async () => {
    if (dirty && services) await attempt(() => services!.backup('beim Beenden'));
    await services?.backupIdle();
    store?.close();
  });
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
