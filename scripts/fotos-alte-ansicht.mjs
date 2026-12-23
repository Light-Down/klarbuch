// Fotografiert alle Bildschirme der alten Ansicht mit erfundenen Beispieldaten: Handy und Rechner, hell und dunkel.
// Die Fotos sind die Vorlage für die neue Oberfläche (web/) und kommen nicht ins git.
// Aufruf: npm run fotos:alt -- [Zielordner]   (Standard: output/fotos-alt)
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, root, seed, startServer } from '../tests/fixtures/beispiel-server.mjs';

const target = path.resolve(process.argv[2] || path.join(root, 'output', 'fotos-alt'));
// Namen wie in alte-ansicht.js: „bereich“ oder „bereich/reiter“.
const screens = ['overview', 'invoices', 'entries', 'bank', 'receipts', 'report', 'month', 'taxes', 'ki', 'settings', 'history', 'assets', 'guide', 'crm/leads', 'crm/customers', 'crm/contracts', 'finance/overview', 'finance/fixed', 'finance/plan', 'finance/tx'];
const devices = { rechner: { viewport: { width: 1440, height: 900 } }, handy: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };

const server = await startServer({ port: 8797 });
let browser;
try {
  await seed(server);
  browser = await launchBrowser();
  const variants = Object.entries(devices).flatMap(([device, options]) => [['dark', 'dunkel'], ['light', 'hell']].map(([theme, label]) => ({ device, options, theme, label })));
  await Promise.all(variants.map(async ({ device, options, theme, label }) => {
    const context = await browser.newContext({ ...options, locale: 'de-DE', timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
    await context.addInitScript(value => localStorage.setItem('klarbuch-theme', value), theme);
    const dir = path.join(target, device + '-' + label); fs.mkdirSync(dir, { recursive: true });
    for (const screen of screens) {
      const page = await context.newPage();
      await page.goto(server.origin + '/alt#seite=' + screen);
      // Nicht auf „networkidle“ warten: die alte Seite fragt im Hintergrund immer wieder nach.
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(dir, screen.replace('/', '-') + '.png'), fullPage: true });
      await page.close();
    }
    await context.close();
    console.log(device + ', ' + label + ': ' + screens.length + ' Fotos');
  }));
  console.log('Fertig: ' + target);
} finally { await browser?.close(); await server.stop(); }
