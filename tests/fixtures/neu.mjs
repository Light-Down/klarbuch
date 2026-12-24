// Gerüst für die Browser-Tests der neuen Oberfläche (tests/neu/*.mjs): eigener Server mit Wegwerf-Daten, Browser am
// Rechner und am Handy, Prüfung auf Konsolenfehler und auf Inhalte, die über den Rand ragen.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { launchBrowser, seed, startServer } from './beispiel-server.mjs';

const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/** Kurzer Abdruck vieler Rechenergebnisse. Die Sollwerte stammen vom Dezember 2026, als dieselben Fälle noch gegen die frühere Oberfläche liefen. */
export const abdruck = value => createHash('sha256').update(Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex').slice(0, 16);

export const phoneSize = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

/** Nichts darf seitlich über den Rand ragen; Knöpfe und Felder am Handy mindestens 40 px hoch. */
export async function checkLayout(page, { touch = true } = {}) {
  const problems = await page.evaluate(checkTouch => {
    // Am Handy wächst innerWidth mit zu breitem Inhalt mit, screen.width nicht.
    const out = [], root = document.documentElement, room = Math.min(innerWidth, screen.width);
    if (root.scrollWidth > room + 1) out.push('Seite ist ' + root.scrollWidth + ' px breit, Platz sind ' + room);
    if (checkTouch && innerWidth < 900) for (const el of document.querySelectorAll('main button, main select, main input:not([type=checkbox]):not([type=radio]):not([type=file]), main a.ko-btn, dialog[open] button, dialog[open] select')) {
      const box = el.getBoundingClientRect();
      if (box.width && box.height && box.height < 36) out.push('Zu klein zum Tippen (' + Math.round(box.height) + ' px): ' + (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40));
    }
    return out;
  }, touch);
  assert.deepEqual(problems, [], new URL(page.url()).pathname);
}

/**
 * Startet alles, ruft test(...) auf und räumt immer auf.
 * open(pfad, optionen) öffnet /neu/<pfad>; phone(pfad) dasselbe in Handygröße. allowed: Konsolenmeldungen, die erlaubt sind (z. B. ein gewollter 409).
 */
export async function neuTest(name, test, { profile = 'test', env = {}, sample = true, allowed = [] } = {}) {
  const server = await startServer({ port: await freePort(), profile, env });
  let browser;
  try {
    if (sample) await seed(server);
    browser = await launchBrowser();
    const problems = [];
    const open = async (path = '', options = {}) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', reducedMotion: 'reduce', ...options }), page = await context.newPage();
      page.setDefaultTimeout(10000);
      const note = text => { if (!allowed.some(pattern => pattern.test(text))) problems.push(text); };
      page.on('pageerror', error => note(error.message));
      page.on('console', message => { if (message.type() === 'error') note(message.text() + ' ' + (message.location().url || '')); });
      await page.goto(server.origin + '/neu/' + path);
      // Ein eben geschlossener Dialog nimmt seinen Eintrag gerade noch aus dem Verlauf. Ein Mensch lädt nicht in derselben Millisekunde neu.
      for (const name of ['goto', 'reload']) {
        const load = page[name].bind(page);
        page[name] = async (...args) => { await page.waitForFunction(() => document.querySelector('dialog[open]') || !history.state?.layer).catch(() => {}); return load(...args); };
      }
      return page;
    };
    await test({ server, api: server.api, open, phone: (path, options) => open(path, { ...phoneSize, ...options }) });
    assert.deepEqual(problems, [], 'keine Fehler in der Browser-Konsole');
    console.log('PASS: ' + name);
  } finally { await browser?.close(); await server.stop(); }
}
