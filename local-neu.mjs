// Liefert die neue Oberfläche (Quelltext in web/, gebaut nach dist/web/) unter /neu aus.
// Sie läuft neben der alten Seite, nutzt dieselben /api-Wege und lädt weder deren Skripte noch deren CSS.
import fs from 'node:fs';
import path from 'node:path';
import { ownerText, ownerTextInScript } from './local-owner.mjs';

const types = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2' };
const attribute = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const notBuilt = '<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Klarbuch</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 20px"><h1>Die neue Ansicht ist noch nicht gebaut.</h1><p>Bitte im Klarbuch-Ordner <code>npm run build</code> ausführen und die Seite neu laden.</p><p><a href="/">Zurück zur alten Ansicht</a></p>';

export const isNeu = (method, pathname) => ['GET', 'HEAD'].includes(method) && /^\/neu(?:\/|$)/.test(pathname);

export function createNeu({ root, profile }) {
  const dir = path.join(root, 'dist', 'web');
  const { id, label, testing } = profile.environment;
  const settings = JSON.stringify({ id, label, testing, port: profile.port, urls: profile.urls });
  // rewrite: Adressen der Umgebungen für den Zugriff über Tailscale; banner: Hinweis im Ersatzbetrieb.
  return function neu(pathname, { rewrite = html => html, banner = '' } = {}) {
    if (pathname === '/neu') return new Response(null, { status: 308, headers: { Location: '/neu/' } });
    // Gebaute Dateien. Nur ein einfacher Dateiname, optional unter assets/, damit nichts außerhalb von dist/web lesbar ist.
    const asset = pathname.match(/^\/neu\/((?:assets\/)?[\w-][\w.-]*\.(\w+))$/);
    if (asset) {
      const file = path.join(dir, asset[1]), type = types[asset[2]];
      if (!type || !fs.existsSync(file)) return new Response('Nicht gefunden.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
      return new Response(asset[2] === 'js' ? ownerTextInScript(fs.readFileSync(file, 'utf8')) : fs.readFileSync(file), { headers: { 'Content-Type': type } });
    }
    // Alles andere unter /neu/ ist ein Bildschirm der Oberfläche: immer dieselbe Startseite.
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, index = path.join(dir, 'index.html');
    if (!fs.existsSync(index)) return new Response(notBuilt, { status: 503, headers });
    const html = ownerText(fs.readFileSync(index, 'utf8'))
      .replace('</head>', () => `<meta name="klarbuch-umgebung" content="${attribute(rewrite(settings))}"></head>`)
      .replace(/<body([^>]*)>/, tag => tag + banner);
    return new Response(html, { headers });
  };
}
