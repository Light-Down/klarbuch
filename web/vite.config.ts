import fs from 'node:fs';
import path from 'node:path';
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

const devServer = (process.env.KLARBUCH_DEV_SERVER || 'http://127.0.0.1:8789').replace(/\/+$/, '');

export default defineConfig(({ command }) => ({
  root,
  base: '/neu/',
  plugins: [react(), tokens()],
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
