// Neue Oberfläche unter /neu im echten Browser, mit erfundenen Beispieldaten: Auslieferung, Navigation, Wechsel
// zwischen alter und neuer Ansicht, Hell/Dunkel, Zahlen an der Navigation, Handy, beide Umgebungen, Tailscale.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser, root, seed, startServer } from './fixtures/beispiel-server.mjs';
import { createNeu, isNeu } from '../local-neu.mjs';

const ports = { test: 18801, main: 18802, own: 18803 };
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-neu-')), servers = [];
const start = async options => { const server = await startServer(options); servers.push(server); return server; };
// http statt fetch: fetch räumt „..“ aus Adressen, bevor sie den Server erreichen, und setzt Host selbst.
const raw = (port, pathname, headers = {}) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: pathname, headers }, res => {
  let text = ''; res.on('data', chunk => text += chunk); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
}).on('error', reject));
const files = html => [...html.matchAll(/(?:src|href)="(\/[^"?]+)/g)].map(match => match[1]);

let browser;
try {
  // Ohne gebaute Dateien: verständlicher Hinweis statt Absturz.
  const profile = { environment: { id: 'test', label: 'Testumgebung', testing: true }, port: 8789, urls: {} };
  const missing = createNeu({ root: temp, profile })('/neu/');
  assert.equal(missing.status, 503); assert.ok((await missing.text()).includes('noch nicht gebaut'));
  assert.ok(isNeu('GET', '/neu') && isNeu('HEAD', '/neu/x') && !isNeu('POST', '/neu/') && !isNeu('GET', '/neues'));

  const owner = path.join(temp, 'owner.json'), ownText = `Mein "Büro" & 'Co' \${x} \\`;
  fs.writeFileSync(owner, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(root, 'owner.example.json'), 'utf8')), texts: [['Letzte Buchungen', ownText]] }));
  const remoteHost = 'fuji.beispiel.ts.net:8443';
  const started = await Promise.allSettled([
    start({ port: ports.test }), start({ port: ports.main, profile: 'main' }),
    start({ port: ports.own, env: { KLARBUCH_OWNER_CONFIG: owner, KLARBUCH_REMOTE_URLS: JSON.stringify({ test: 'https://' + remoteHost }), KLARBUCH_REMOTE_LOGINS: 'erika@example.com' } })
  ]);
  const failed = started.find(result => result.status === 'rejected'); if (failed) throw failed.reason;
  const [test, main, own] = started.map(result => result.value);
  await seed(test);

  // Auslieferung
  const redirect = await raw(ports.test, '/neu'); assert.equal(redirect.status, 308); assert.equal(redirect.headers.location, '/neu/');
  const page = await raw(ports.test, '/neu/'), assets = files(page.text);
  assert.equal(page.status, 200); assert.ok(assets.some(file => /^\/neu\/assets\/.+\.js$/.test(file)) && assets.some(file => /^\/neu\/assets\/.+\.css$/.test(file)));
  for (const file of assets) {
    const first = await raw(ports.test, file); assert.equal(first.status, 200, file);
    if (file.startsWith('/neu/')) assert.equal((await raw(ports.test, file, { 'If-None-Match': first.headers.etag })).status, 304, file + ' wird nicht doppelt geladen');
  }
  for (const bad of ['/neu/assets/fehlt.js', '/neu/gibtsnicht.png']) assert.equal((await raw(ports.test, bad)).status, 404, bad);
  for (const bad of ['/neu/../local-owner.mjs', '/neu/assets/../../../package.json', '/neu/assets/..%2f..%2f..%2fpackage.json', '/neu/%2e%2e/%2e%2e/owner.example.json']) {
    const { text } = await raw(ports.test, bad); assert.ok(!text.includes('"dependencies"') && !text.includes('deployHosts') && !text.includes('ownerText'), bad + ' gibt nichts preis');
  }
  // Ein Code-Stand: Buchhaltung und Testumgebung laden dieselben Dateien.
  const mainPage = await raw(ports.main, '/neu/'); assert.equal(mainPage.status, 200); assert.deepEqual(files(mainPage.text), assets);
  // Über Tailscale zeigt der Umgebungswechsel auf die Tailscale-Adresse, lokal auf 127.0.0.1.
  const viaRemote = await raw(ports.own, '/neu/', { Host: remoteHost, 'tailscale-user-login': 'erika@example.com' });
  assert.equal(viaRemote.status, 200); assert.ok(viaRemote.text.includes('https://' + remoteHost));
  assert.ok(!(await raw(ports.own, '/neu/')).text.includes(remoteHost)); assert.equal((await raw(ports.own, '/neu/', { Host: remoteHost })).status, 403);

  browser = await launchBrowser();
  const problems = [];
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', ...options }), tab = await context.newPage(); tab.setDefaultTimeout(10000);
    tab.on('pageerror', error => problems.push(error.message));
    tab.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    return tab;
  };
  const tab = await open(), requests = [];
  tab.on('request', request => requests.push(request.method() + ' ' + new URL(request.url()).pathname));
  await tab.goto(test.origin + '/neu/');

  // Daten aus der vorhandenen API, nur lesend und ohne Dateien der alten Seite.
  const [entries, invoices] = await Promise.all([test.api('/api/entries'), test.api('/api/invoices')]);
  const cent = text => Number(text.replace(/[^\d,-]/g, '').replace(',', '')), openCard = page => page.locator('.ov-kpi', { hasText: 'Offene Rechnungen' }).locator('.ko-kpi__value');
  const year = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }).slice(0, 4), business = entries.filter(entry => entry.date.startsWith(year) && entry.classification !== 'private');
  const openSum = invoices.filter(invoice => invoice.number && invoice.kind !== 'cancellation' && invoice.status !== 'cancelled').reduce((sum, invoice) => sum + invoice.remaining, 0);
  await openCard(tab).filter({ hasText: '€' }).waitFor();
  assert.equal(cent(await tab.locator('.ov-hero .ko-kpi__value').textContent()), business.reduce((sum, entry) => sum + (entry.type === 'income' ? entry.amount : -entry.amount), 0));
  assert.equal(cent(await openCard(tab).textContent()), openSum);
  assert.equal(await tab.locator('.test-badge').textContent(), 'Testumgebung');
  assert.match(await tab.title(), /Klarbuch · Testumgebung$/);
  await tab.locator('.sidebar .badge').nth(2).waitFor();
  const foreign = requests.filter(request => !/^GET \/(?:neu\/|api\/|brand\/)/.test(request) && !request.endsWith('favicon.ico'));
  assert.deepEqual(foreign, ['POST /api/local/refresh'], 'nur /neu, /brand und lesende /api-Aufrufe, dazu einmal Aktualisieren beim Öffnen');

  // Zahlen an der Navigation stimmen mit der alten Ansicht überein.
  const badge = (scope, name, selector) => scope.locator(`button:has-text("${name}") ${selector}, a:has-text("${name}") ${selector}`).first().textContent();
  const fresh = {}; for (const name of ['Rechnungen', 'Belege', 'Bankkonto']) fresh[name] = await badge(tab.locator('.sidebar'), name, '.badge');
  // Bankkonto gegen die API: In der alten Ansicht überschreibt die KI-Zahl diese Zahl (beide tragen .ki-badge).
  assert.equal(fresh.Bankkonto, String((await test.api('/api/local/bank')).transactions.filter(row => row.status === 'open').length)); delete fresh.Bankkonto;
  const old = await open(); await old.goto(test.origin + '/alt');
  for (const [name, value] of Object.entries(fresh)) await old.waitForFunction(([label, count]) => [...document.querySelectorAll('aside button')].some(b => b.textContent.includes(label) && b.querySelector('.ws-badge:not(.hide)')?.textContent.trim() === count), [name, value], { timeout: 10000 }).catch(() => { throw Error('Zahl an „' + name + '“ weicht ab: neu ' + value); });

  // Hell/Dunkel: sofort wirksam, bleibt nach dem Neuladen, gilt auch in der alten Ansicht und umgekehrt.
  const theme = p => p.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(await theme(tab), 'dark');
  const darkBackground = await tab.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await tab.locator('.topbar').getByRole('button', { name: 'Hell' }).click(); assert.equal(await theme(tab), 'light');
  assert.notEqual(await tab.evaluate(() => getComputedStyle(document.body).backgroundColor), darkBackground);
  await tab.reload(); assert.equal(await theme(tab), 'light');
  await tab.locator('.topbar').getByRole('button', { name: 'System' }).click();
  await tab.emulateMedia({ colorScheme: 'dark' }); await tab.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 3000 });
  await tab.emulateMedia({ colorScheme: 'light' }); await tab.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, { timeout: 3000 });

  // Sprungziele der alten Ansicht (gleiche Darstellung) und der Weg zurück.
  const oldPage = name => tab.waitForFunction(id => document.getElementById(id)?.classList.contains('active') || document.querySelector(`[data-page="${id}"].active, [data-crm-tab="${id}"].active, [data-crm-tab="${id}"][aria-selected="true"], [data-crm-tab="${id}"][aria-pressed="true"]`), name, { timeout: 10000 });
  await tab.goto(test.origin + '/alt#seite=entries'); await oldPage('entries'); assert.equal(await theme(tab), 'light');
  await tab.locator('aside').getByRole('link', { name: 'Neue Ansicht' }).click(); await tab.waitForURL(test.origin + '/neu/');
  await tab.goto(test.origin + '/alt#seite=crm/customers'); await oldPage('customers');
  await tab.goto(test.origin + '/neu/gibt-es-nicht'); await tab.getByRole('heading', { name: 'Übersicht', exact: true }).waitFor();
  await tab.locator('.sidebar').getByRole('link', { name: 'Zurück zur alten Ansicht' }).click(); await tab.waitForURL(url => url.pathname === '/alt'); await oldPage('overview');

  // Gelöschte Entwürfe zählen nicht mit.
  await tab.route('**/api/invoices', async route => { const response = await route.fetch(), rows = await response.json(); await route.fulfill({ response, json: [...rows, { ...rows.find(row => row.number && row.remaining > 0), id: 'papierkorb', data: JSON.stringify({ ...JSON.parse(rows.find(row => row.number && row.remaining > 0).data), draftDeletedAt: '2026-01-01' }) }] }); });
  await tab.goto(test.origin + '/neu/'); await openCard(tab).filter({ hasText: '€' }).waitFor();
  assert.equal(cent(await openCard(tab).textContent()), openSum);

  // Gesperrter Browser-Speicher: Umschalten wirkt trotzdem.
  const locked = await open(); await locked.addInitScript(() => { Storage.prototype.setItem = () => { throw Error('gesperrt'); }; });
  await locked.goto(test.origin + '/neu/'); await locked.locator('.topbar').getByRole('button', { name: 'Hell' }).click(); assert.equal(await theme(locked), 'light');

  // Umgebung wechseln
  const mainTab = await open(); await mainTab.goto(main.origin + '/neu/');
  await mainTab.locator('.environment summary').click();
  assert.equal(await mainTab.locator('.environment [aria-current=page] strong').textContent(), 'Buchhaltung'); assert.equal(await mainTab.locator('.test-badge').count(), 0);
  await mainTab.keyboard.press('Escape'); assert.equal(await mainTab.locator('.environment').getAttribute('open'), null);

  // Handy: nichts ragt über den Rand, „Mehr“ enthält alles Übrige, Wechsel in beide Richtungen.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); await phone.goto(test.origin + '/neu/');
  await phone.locator('.bottom-bar').getByRole('button', { name: 'Mehr' }).tap(); await phone.locator('dialog[open]').getByRole('link', { name: 'Einstellungen' }).waitFor();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Gerät gedreht oder Fenster vergrößert: Das Blatt schließt sich, die Seite bleibt bedienbar.
  await phone.setViewportSize({ width: 1000, height: 700 }); await phone.locator('dialog[open]').waitFor({ state: 'detached' });
  await phone.setViewportSize({ width: 390, height: 844 }); await phone.locator('.bottom-bar').getByRole('button', { name: 'Mehr' }).tap();
  await phone.locator('dialog[open]').getByRole('link', { name: 'Zurück zur alten Ansicht' }).tap(); await phone.waitForURL(url => url.pathname === '/alt');
  await phone.locator('.kb-more').tap(); await phone.getByRole('link', { name: 'Neue Ansicht' }).tap(); await phone.waitForURL(test.origin + '/neu/');

  // Eigene Texte mit Sonderzeichen machen das gebaute Skript nicht kaputt.
  const ownTab = await open(); await ownTab.goto(own.origin + '/neu/'); await ownTab.locator('.ov-recent h2').waitFor();
  assert.equal(await ownTab.locator('.ov-recent h2').textContent(), ownText);
  assert.deepEqual(problems, [], 'keine Fehler in der Browser-Konsole');

  // Fehler beim Laden: verständliche Meldung statt leerer Seite.
  const broken = await browser.newPage(); await broken.route('**/api/entries', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Testfehler"}' }));
  await broken.goto(test.origin + '/neu/'); await broken.getByRole('alert').waitFor({ timeout: 20000 });
  console.log('PASS: /neu ausgeliefert, ohne alte Dateien, Navigation und Wechsel alt/neu, Hell/Dunkel, Zahlen wie in der alten Ansicht, beide Umgebungen, Handy, Tailscale, eigene Texte');
} finally {
  await browser?.close(); await Promise.all(servers.map(server => server.stop())); fs.rmSync(temp, { recursive: true, force: true });
}
