import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname, design = path.join(root, '..', 'design2.css');

// Farben, Abstände und Schriften gibt es nur einmal: Der Abschnitt „Tokens“ aus design2.css der alten Ansicht
// wird beim Bauen übernommen (import 'virtual:tokens.css'). Der Rest von design2.css bleibt draußen.
function tokens(): Plugin {
  const name = 'virtual:tokens.css', id = '\0' + name;
  return {
    name: 'klarbuch-tokens',
    resolveId: source => source === name ? id : null,
    load(source) {
      if (source !== id) return null;
      this.addWatchFile(design);
      const css = fs.readFileSync(design, 'utf8'), start = css.indexOf('/* ---------- Tokens ---------- */'), end = css.indexOf('/* Alte Namen → neue Tokens');
      if (start < 0 || end < start) throw Error('Der Abschnitt „Tokens“ in design2.css wurde nicht gefunden.');
      return css.slice(start, end);
    }
  };
}

// Alles, was am Handy beim Laden Zeit spart: Startskript mit Prüfsumme im Namen, Schrift vorab, Dateien je Bildschirm, fertig gepackt.
function delivery(): Plugin {
  const start = path.join(root, 'src', 'start', 'start.js');
  return {
    name: 'klarbuch-auslieferung',
    // Entwicklung: Startskript unter derselben Adresse wie im index.html.
    configureServer: server => { server.middlewares.use('/neu/start.js', (_, response) => { response.setHeader('Content-Type', 'text/javascript'); response.end(fs.readFileSync(start)); }); },
    generateBundle() {
      const source = fs.readFileSync(start, 'utf8');
      this.emitFile({ type: 'asset', fileName: 'assets/start-' + createHash('sha256').update(source).digest('base64url').slice(0, 8) + '.js', source });
    },
    writeBundle(options, bundle) {
      const out = options.dir!, names = Object.keys(bundle), find = (pattern: RegExp) => { const name = names.find(item => pattern.test(item)); if (!name) throw Error('Datei fehlt im Bau: ' + pattern); return name; };
      const index = path.join(out, 'index.html');
      fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('/neu/start.js', '/neu/' + find(/^assets\/start-[\w-]+\.js$/)).replace('<link rel="manifest"', `<link rel="preload" as="font" type="font/woff2" crossorigin href="/neu/${find(/^assets\/Geist-Variable-.+\.woff2$/)}">\n    <link rel="manifest"`));

      // Welche Dateien ein Bildschirm braucht, ohne die, die ohnehin mit der Startseite kommen (local-neu.mjs trägt sie ein).
      const files = (name: string, seen = new Set<string>()): Set<string> => {
        const chunk = bundle[name];
        if (seen.has(name) || chunk?.type !== 'chunk') return seen;
        seen.add(name); chunk.viteMetadata?.importedCss.forEach(css => seen.add(css)); chunk.imports.forEach(item => files(item, seen));
        return seen;
      };
      const always = files(Object.values(bundle).find(item => item.type === 'chunk' && item.isEntry)!.fileName);
      const screens = Object.fromEntries(Object.values(bundle).flatMap(item => {
        const id = item.type === 'chunk' && item.facadeModuleId?.replaceAll('\\', '/').match(/\/src\/screens\/(.+)\/screen\.tsx$/)?.[1];
        return id ? [[id, [...files(item.fileName)].filter(name => !always.has(name))]] : [];
      }));
      fs.writeFileSync(path.join(out, 'bildschirme.json'), JSON.stringify(screens));

      for (const name of [...names, 'klarbuch.webmanifest'].filter(item => /\.(?:js|css|svg|webmanifest)$/.test(item))) {
        const file = path.join(out, name), bytes = fs.readFileSync(file);
        fs.writeFileSync(file + '.br', zlib.brotliCompressSync(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
        fs.writeFileSync(file + '.gz', zlib.gzipSync(bytes, { level: 9 }));
      }
      if (process.env.KLARBUCH_GROESSEN) for (const item of Object.values(bundle)) if (item.type === 'chunk' && item.isEntry) console.log(Object.entries(item.modules).map(([id, module]) => [module.renderedLength, path.relative(root, id)] as const).sort((a, b) => b[0] - a[0]).slice(0, 40).map(row => row.join(' ')).join('\n'));
    }
  };
}

const devServer = (process.env.KLARBUCH_DEV_SERVER || 'http://127.0.0.1:8789').replace(/\/+$/, '');

export default defineConfig(({ command }) => ({
  root,
  base: '/neu/',
  plugins: [react(), tokens(), delivery()],
  define: { OLD_VIEW_ORIGIN: JSON.stringify(command === 'serve' ? devServer : '') },
  build: {
    outDir: process.env.KLARBUCH_WEB_OUT || path.join(root, '..', 'dist', 'web'),
    emptyOutDir: true,
    // Die Sicherheitsregeln des Servers erlauben nur Skripte und Schriften aus eigenen Dateien.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false }
  },
  // Entwicklung mit sofortiger Aktualisierung: Klarbuch-Testumgebung (Port 8789) läuft daneben und liefert die Daten.
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: Object.fromEntries(['/api', '/brand'].map(p => [p, {
      target: devServer,
      changeOrigin: true,
      // Der Server nimmt Änderungen nur von seiner eigenen Adresse an.
      headers: { Origin: devServer }
    }]))
  }
}));
