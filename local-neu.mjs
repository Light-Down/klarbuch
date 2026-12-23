// Liefert die neue Oberfläche (Quelltext in web/, gebaut nach dist/web/) unter /neu aus.
// Sie läuft neben der alten Seite, nutzt dieselben /api-Wege und lädt weder deren Skripte noch deren CSS.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ownerText, ownerTextInScript } from './local-owner.mjs';
import { encodingFor, packSync, suffix } from './local-packen.mjs';

const types = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', bin: 'application/octet-stream', webmanifest: 'application/manifest+json; charset=utf-8' }, packed = new Set(['js', 'css', 'svg', 'webmanifest']);
const attribute = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const notBuilt = '<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Klarbuch</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 20px"><h1>Die neue Ansicht ist noch nicht gebaut.</h1><p>Bitte im Klarbuch-Ordner <code>npm run build</code> ausführen und die Seite neu laden.</p><p><a href="/alt">Zurück zur alten Ansicht</a></p>';

export const isNeu = (method, pathname) => ['GET', 'HEAD'].includes(method) && /^\/neu(?:\/|$)/.test(pathname);

export function createNeu({ root, profile }) {
  const dir = path.join(root, 'dist', 'web');
  const { id, label, testing } = profile.environment;
  const settings = JSON.stringify({ id, label, testing, port: profile.port, urls: profile.urls });
  // Gebaute Dateien bleiben im Speicher, solange sie sich auf der Platte nicht ändern: roh und je Packart.
  const memory = new Map();
  function load(name, extension) {
    const file = path.join(dir, name), info = fs.statSync(file, { throwIfNoEntry: false });
    if (!info?.isFile()) return null;
    const stand = info.mtimeMs + '|' + info.size, known = memory.get(name);
    if (known?.stand === stand) return known;
    const raw = fs.readFileSync(file);
    let bytes = raw;
    if (extension === 'js') bytes = Buffer.from(ownerTextInScript(raw.toString('utf8')));
    // Am Handy liegen Live und Test oft nebeneinander auf dem Startbildschirm. Der Name sagt, welches Klarbuch es ist.
    if (extension === 'webmanifest' && testing) bytes = Buffer.from(JSON.stringify({ ...JSON.parse(raw), name: 'Klarbuch ' + label, short_name: label }));
    const entry = { stand, file, bytes, changed: !raw.equals(bytes), tag: '"' + createHash('sha1').update(bytes).digest('base64url') + '"', packs: {} };
    memory.set(name, entry); return entry;
  }
  // Beim Bauen fertig gepackt (web/vite.config.ts). Wurden eigene Texte eingesetzt oder fehlt die Datei, packt der Server einmal selbst.
  function pack(entry, encoding) {
    if (entry.packs[encoding]) return entry.packs[encoding];
    const ready = entry.file + suffix[encoding], usable = !entry.changed && fs.existsSync(ready) && fs.statSync(ready).mtimeMs >= fs.statSync(entry.file).mtimeMs;
    return entry.packs[encoding] = usable ? fs.readFileSync(ready) : packSync(entry.bytes, encoding, 6);
  }
  // Dateien je Bildschirm, damit der Browser sie schon mit der Startseite holt und nicht erst, wenn das Programm läuft.
  function screenFiles(pathname) {
    const list = load('bildschirme.json', 'json'); if (!list) return '';
    const all = list.parsed ??= JSON.parse(list.bytes), parts = pathname.slice('/neu/'.length).split('/').filter(Boolean);
    let files = parts.length ? undefined : all.overview;
    for (let n = parts.length; n && !files; n--) { const id = parts.slice(0, n).join('/'); if (Object.hasOwn(all, id)) files = all[id]; }
    return (files ?? []).map(file => file.endsWith('.css') ? `<link rel="preload" as="style" crossorigin href="/neu/${file}">` : `<link rel="modulepreload" crossorigin href="/neu/${file}">`).join('');
  }
  // rewrite: Adressen der Umgebungen für den Zugriff über Tailscale; banner: Hinweis im Ersatzbetrieb.
  return function neu(pathname, { rewrite = html => html, banner = '', headers: asked = {} } = {}) {
    if (pathname === '/neu') return new Response(null, { status: 308, headers: { Location: '/neu/' } });
    // Gebaute Dateien. Nur ein einfacher Dateiname, optional unter assets/, damit nichts außerhalb von dist/web lesbar ist.
    const asset = pathname.match(/^\/neu\/((?:assets\/)?[\w-][\w.-]*\.(\w+))$/);
    if (asset) {
      const [, name, extension] = asset, type = types[extension], entry = type && load(name, extension);
      if (!entry) return new Response('Nicht gefunden.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
      // Dateien unter assets/ tragen eine Prüfsumme im Namen: Neuer Inhalt heißt neuer Name, der Browser muss nie wieder fragen.
      // Nicht so mit eigenen Texten (owner.local.json): Dort kann sich der Inhalt bei gleichem Namen ändern.
      const headers = { 'Content-Type': type, ETag: entry.tag, 'Cache-Control': name.startsWith('assets/') && !entry.changed ? 'public, max-age=31536000, immutable' : 'no-cache', ...(packed.has(extension) && { Vary: 'Accept-Encoding' }) };
      if (asked['if-none-match'] === entry.tag) return new Response(null, { status: 304, headers });
      const encoding = packed.has(extension) ? encodingFor(asked['accept-encoding']) : null;
      return encoding ? new Response(pack(entry, encoding), { headers: { ...headers, 'Content-Encoding': encoding } }) : new Response(entry.bytes, { headers });
    }
    // Alles andere unter /neu/ ist ein Bildschirm der Oberfläche: immer dieselbe Startseite.
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, index = path.join(dir, 'index.html');
    if (!fs.existsSync(index)) return new Response(notBuilt, { status: 503, headers });
    const html = ownerText(fs.readFileSync(index, 'utf8'))
      .replace('</head>', () => `<meta name="klarbuch-umgebung" content="${attribute(rewrite(settings))}">${screenFiles(pathname)}</head>`)
      .replace(/<body([^>]*)>/, tag => tag + banner);
    const encoding = encodingFor(asked['accept-encoding']); headers.Vary = 'Accept-Encoding';
    return encoding ? new Response(packSync(Buffer.from(html), encoding, 5), { headers: { ...headers, 'Content-Encoding': encoding } }) : new Response(html, { headers });
  };
}
