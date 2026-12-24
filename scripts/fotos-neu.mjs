// Fotografiert Bildschirme der neuen Oberfläche mit erfundenen Beispieldaten: Handy und Rechner, hell und dunkel.
// Aufruf: node scripts/fotos-neu.mjs <Zielordner> [bildschirm …]   z. B. node scripts/fotos-neu.mjs /tmp/fotos entries crm/leads
// Meldet nebenbei Konsolenfehler und Seiten, die breiter sind als der Bildschirm. Vorher npm run build.
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, root, seed, startServer } from '../tests/fixtures/beispiel-server.mjs';

const [folder, ...chosen] = process.argv.slice(2), target = path.resolve(folder || path.join(root, 'output', 'fotos-neu'));
const screensDir = path.join(root, 'web', 'src', 'screens');
const all = ['', ...fs.readdirSync(screensDir, { recursive: true }).map(String).filter(file => file.endsWith('screen.tsx')).map(file => path.dirname(file).split(path.sep).join('/')).sort()];
const screens = chosen.length ? chosen : all;
const devices = { rechner: { viewport: { width: 1440, height: 900 } }, handy: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };

const server = await startServer({ port: Number(process.env.KLARBUCH_FOTO_PORT) || 8798 });
let browser, problems = 0;
try {
  await seed(server);
  browser = await launchBrowser();
  const views = Object.entries(devices).flatMap(([device, options]) => [['dark', 'dunkel'], ['light', 'hell']].map(([theme, label]) => ({ device, options, theme, label })));
  await Promise.all(views.map(async ({ device, options, theme, label }) => {
    const context = await browser.newContext({ ...options, locale: 'de-DE', timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
    await context.addInitScript(value => localStorage.setItem('klarbuch-theme', value), theme);
    const dir = path.join(target, device + '-' + label); fs.mkdirSync(dir, { recursive: true });
    for (const screen of screens) {
      const page = await context.newPage(), report = text => { problems++; console.log(device + ' ' + label + ' /' + screen + ': ' + text); };
      page.on('pageerror', error => report(error.message));
      page.on('console', message => { if (message.type() === 'error') report(message.text()); });
      await page.goto(server.origin + '/neu/' + screen);
      await page.waitForTimeout(1200);
      const width = await page.evaluate(() => document.documentElement.scrollWidth - Math.min(innerWidth, screen.width)); if (width > 1) report(width + ' px zu breit');
      await page.screenshot({ path: path.join(dir, (screen || 'start').replace(/[/?&=]/g, '-') + '.png'), fullPage: true });
      await page.close();
    }
    await context.close();
  }));
  console.log('Fertig: ' + target + (problems ? ', ' + problems + ' Auffälligkeiten' : ', keine Auffälligkeiten'));
} finally { await browser?.close(); await server.stop(); }
