// Klarbuch als App auf dem iPhone, alte und neue Ansicht: Menüleiste unten, nichts breiter als der Bildschirm (auch in
// der Testumgebung mit echten Daten), Dateien öffnen in der App und lassen sich mit „Zurück“ schließen.
import assert from 'node:assert/strict';
import { neuTest } from '../fixtures/neu.mjs';

const phones = [320, 375, 390, 428];
/** Sichtbares, das über den Rand ragt, ohne in einem eigenen Rollbereich zu liegen. scrollWidth allein reicht nicht: Die alte Seite schneidet ab, das iPhone macht sie trotzdem breiter. */
const tooWide = page => page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height || (box.right <= screen.width + 1 && box.left >= -1) || el.closest('svg') !== null && el.tagName !== 'svg') return false;
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return false;
  return true;
}).map(el => el.tagName + '.' + el.className + ' bis ' + Math.round(el.getBoundingClientRect().right)));
/** Mitte der Symbole und Beschriftungen, dazu die Zahlen an der Leiste. */
const barOf = (page, selector) => page.evaluate(selector => {
  const bar = document.querySelector(selector), rect = el => { const { top, bottom, left, right } = el.getBoundingClientRect(); return { top, bottom, left, right }; };
  const items = [...bar.children].filter(el => el.offsetWidth && !el.matches('.scan-button'));
  return { bar: rect(bar), height: innerHeight, items: items.map(el => ({ name: el.textContent.trim(), icon: rect(el.querySelector('svg')), badges: [...el.querySelectorAll('.badge, .ws-badge, .ki-badge')].filter(b => b.offsetWidth).map(rect) })) };
}, selector);
function checkBar({ bar, height, items }, where, count = 5) {
  assert.equal(items.length, count, where + ': ' + count + ' Punkte'); assert.ok(Math.abs(bar.bottom - height) <= 1, where + ': Leiste sitzt unten');
  for (const { name, icon, badges } of items) {
    assert.ok(Math.abs(icon.top - items[0].icon.top) <= 1.5, where + ': „' + name + '“ sitzt nicht auf einer Höhe mit den anderen');
    for (const badge of badges) assert.ok(badge.top < icon.top + 6 && badge.bottom <= icon.bottom && badge.left >= icon.left && badge.right <= bar.right, where + ': Zahl von „' + name + '“ sitzt nicht am Symbol');
  }
}

await neuTest('Handy als App: Leiste, Breite, Dateien mit „Zurück“', async ({ server, api, open }) => {
  const day = new Date().toISOString().slice(0, 10), pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
  const form = new FormData(); for (const [key, value] of Object.entries({ date: day, description: 'Beleg als PDF', type: 'expense', amount: '12', category: 'Material', classification: 'operating', turnover: '0' })) form.set(key, value);
  form.set('file', new File([pdf], 'beleg.pdf', { type: 'application/pdf' })); await api('/api/entries', form);

  for (const width of phones) {
    const page = await open('', { viewport: { width, height: 800 }, isMobile: true, hasTouch: true }), cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, topMax: 47, bottomMax: 34 } });
    await page.route('**/api/local/live-copy', route => route.fulfill({ json: { available: true, sourceAt: day + 'T03:41:00Z', info: { sourceAt: day + 'T03:41:00Z', invoices: 1, entries: 1, bank: 1 } } }));
    for (const screen of ['overview', 'invoices', 'receipts', 'report', 'crm/customers']) {
      await page.goto(server.origin + '/neu/' + screen); await page.locator('main h1').first().waitFor(); await page.waitForTimeout(250);
      assert.deepEqual(await tooWide(page), [], 'neu, ' + screen + ', ' + width + ' px');
    }
    checkBar(await barOf(page, '.bottom-bar'), 'neu, ' + width + ' px', 4);
    // Zwei Punkte links, Scannen genau in der Mitte, zwei rechts.
    const order = await page.evaluate(() => [...document.querySelectorAll('.bottom-bar > *')].map(el => el.getAttribute('aria-label') ?? el.querySelector('.nav-name').textContent)), scan = await page.locator('.scan-button').boundingBox();
    assert.deepEqual(order, ['Übersicht', 'Belege', 'Beleg scannen', 'Rechnungen', 'Mehr']); assert.ok(Math.abs(scan.x + scan.width / 2 - width / 2) <= 1);
    for (const screen of ['overview', 'invoices', 'receipts', 'bank', 'crm/customers']) {
      await page.goto('about:blank'); await page.goto(server.origin + '/alt#seite=' + screen); await page.getByText('Testumgebung · Echte Daten').waitFor({ state: 'attached' }); await page.waitForTimeout(700);
      assert.deepEqual(await tooWide(page), [], 'alt, ' + screen + ', ' + width + ' px');
      if (screen !== 'crm/customers') {
        await page.evaluate(() => document.querySelectorAll('.navmobile .bank-badge').forEach(badge => { badge.textContent = '5'; badge.classList.remove('hide'); }));
        const bar = await barOf(page, '.navmobile'); checkBar(bar, 'alt, ' + screen + ', ' + width + ' px'); assert.ok(bar.items.some(item => item.badges.length));
      }
    }
    await page.context().close();
  }

  // Die Hauptadresse öffnet die neue Ansicht, auch über ein altes Symbol auf dem Startbildschirm. Bankkonto steht im Blatt „Mehr“ vorn.
  const home = await open('', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await home.goto(server.origin + '/#seite=bank'); await home.locator('.bottom-bar').waitFor(); assert.equal(new URL(home.url()).pathname, '/neu/');
  await home.locator('.bottom-bar').getByRole('button', { name: 'Mehr' }).tap(); const sheet = home.getByRole('dialog', { name: 'Mehr' }); assert.match(await sheet.locator('.sheet-links a').first().textContent(), /^Bankkonto/);
  await sheet.getByRole('link', { name: 'Bankkonto' }).tap(); await home.locator('main h1', { hasText: 'Bankkonto' }).waitFor(); assert.equal(await home.locator('.bottom-bar [aria-current]').textContent().then(text => text.startsWith('Mehr')), true);

  // Alte Ansicht: Bild und PDF aus den Buchungen, Rechnungsentwurf als Vorschau. Kein neuer Tab, „Zurück“ schließt.
  const old = await open('', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), dialog = old.locator('dialog.dv'), back = dialog.getByRole('button', { name: 'Zurück' });
  await old.goto(server.origin + '/alt#seite=entries');
  const links = old.locator('#allentries a[target="_blank"][href^="/api/file/"]:visible'); await links.first().waitFor();
  for (let i = 0, count = await links.count(); i < count; i++) { await links.nth(i).tap(); await dialog.locator('img, iframe').waitFor(); const box = await back.boundingBox(); assert.ok(box.y >= 0 && box.height >= 44); await back.tap(); await dialog.waitFor({ state: 'hidden' }); }
  assert.equal(old.context().pages().length, 1); assert.equal(new URL(old.url()).pathname, '/alt');

  // Neue Ansicht: dasselbe, auch aus dem Menü einer Rechnung und mit der Zurück-Geste.
  const page = await open('entries', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), viewer = page.getByRole('dialog', { name: 'Beleg' });
  await page.locator('.entry-row', { hasText: 'Beleg als PDF' }).first().tap(); await page.getByRole('link', { name: 'Beleg ansehen' }).tap(); await viewer.locator('iframe').waitFor();
  await page.waitForTimeout(80); await page.evaluate(() => history.back()); await viewer.waitFor({ state: 'detached' }); await page.getByRole('link', { name: 'Beleg ansehen' }).tap();
  await viewer.getByRole('button', { name: 'Zurück' }).tap(); await viewer.waitFor({ state: 'detached' });
  const draft = (await api('/api/invoices')).find(invoice => !invoice.number); await page.goto(server.origin + '/neu/invoices/' + draft.id);
  await page.getByRole('link', { name: 'Vorschau ansehen' }).tap(); const preview = page.getByRole('dialog', { name: 'Rechnung' }); await preview.frameLocator('iframe').getByText('Portrait-Shooting').waitFor(); await preview.getByRole('button', { name: 'Zurück' }).tap();
  assert.equal(page.context().pages().length, 1);

  // Am Rechner öffnet der Browser weiter einen eigenen Tab.
  const desk = await open('invoices/' + draft.id), [tab] = await Promise.all([desk.waitForEvent('popup'), desk.getByRole('link', { name: 'Vorschau ansehen' }).click()]); assert.match(tab.url(), /\/invoice\//);
}, { allowed: [/Blocked script execution in 'about:srcdoc'/] }); // Die Vorschau läuft absichtlich ohne Skripte.
