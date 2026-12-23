// Neue Finanzseiten: Rechnungen, Vergleich mit der alten Ansicht auf den Cent, alle Aktionen am Rechner und am Handy.
// Mit KLARBUCH_FOTOS=<Ordner> entstehen nebenbei Fotos der Dialoge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addMonths, axis, budget, filterTransactions, monthsBetween, planState, projection, ratePreview, sumOf, tidy } from '../../web/src/screens/finance/calc.ts';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Rechnungen ohne Browser.
assert.equal(addMonths('2026-12', 1), '2027-01'); assert.equal(addMonths('2026-01-31', -1), '2025-12'); assert.equal(monthsBetween('2026-11-30', '2027-02'), 3);
assert.deepEqual(ratePreview(65000, 5000, '2027-03', '2026-12-22'), { months: 3, rest: 60000, rate: 20000 });
assert.equal(ratePreview(100, 0, '2027-03', '2026-12-22').rate, 34); assert.equal(ratePreview(100, 200, '2027-03', '2026-12-22').rest, 0); assert.equal(ratePreview(100, 0, '2026-12', '2026-12-22').rate, 0);
assert.deepEqual(axis(126000), { step: 50000, top: 150000 }); assert.equal(axis(1).top, 2000); assert.ok(axis(9e9).top >= 9e9);
const plan = { status: 'open', amount: 60000, covered: 20000, due: '2027-06' };
assert.equal(planState(plan, '2026-12-22').state, 'ok'); assert.equal(planState({ ...plan, due: '2027-01' }, '2026-12-22').state, 'soon');
assert.deepEqual(planState({ ...plan, due: '2026-12' }, '2026-12-22'), { state: 'missing', missing: 40000, days: 0, dueNow: true });
assert.equal(planState({ ...plan, covered: 60000 }, '2026-12-22').state, 'full'); assert.equal(planState({ ...plan, status: 'done' }, '2026-12-22').state, 'done');

const sumLines = b => b.lines.reduce((sum, line) => sum + (line.cent ?? 0), 0);
const cents = text => { const raw = text.replace(/[^\d,.\-−–]/g, ''), digits = raw.replace(/[^\d]/g, ''); return digits ? (/[-−]/.test(raw) ? -1 : 1) * Number(raw.includes(',') ? digits : digits + '00') : 0; };
const shots = process.env.KLARBUCH_FOTOS, shot = async (page, name) => { await checkLayout(page); if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
const said = (page, text) => page.locator('.toast', { hasText: text }).first().waitFor();

await neuTest('Finanzen: Überblick, Abos, Planung und Umsätze', async ({ server, api, open, phone }) => {
  const finance = month => api('/api/local/finance' + (month ? '?month=' + month : '')), start = await finance();
  const settled = page => page.locator('.fin-body:not([aria-busy])').waitFor();
  const itemOf = async name => (await finance()).items.find(item => item.name === name);

  // Alt gegen neu: Zeilen ergeben die Summe, Zahlen gleich der alten Ansicht, in jedem Monat.
  const old = await open('../alt#seite=finance/overview'), page = await open('finance/overview');
  await old.locator('#finance .ko-budget__free').waitFor(); await settled(page);
  const compare = async data => {
    const b = budget(data, false); assert.equal(sumLines(b), b.free, data.month);
    const oldFree = cents(await old.locator('#finance .ko-budget__free').innerText());
    assert.equal(b.free, oldFree, 'frei ' + data.month);
    assert.equal(cents(await page.locator('.fin-free').innerText()), oldFree);
    const oldLines = (await old.locator('#finance .ko-ledger li .num').allInnerTexts()).map(cents), line = id => (b.lines.find(entry => entry.id === id)?.cent ?? 0) + 0;
    assert.equal(line('income') + Math.max(0, line('internal')), oldLines[0]); assert.equal(line('spent') + Math.min(0, line('internal')), oldLines[1]);
    if (data.isCurrent) { assert.equal(line('fixed'), oldLines[2]); assert.ok(Math.abs(line('everyday') - oldLines[3]) <= 50); assert.equal(line('reserve'), oldLines[4]); }
  };
  await compare(start);
  assert.equal(projection(start), start.series.current.length < start.series.days ? start.series.current.at(-1) + start.summary.restOut + (start.outlook.rows[0].everyday ?? 0) : null);
  for (const month of start.months.slice(0, -1).reverse()) {
    await old.getByRole('button', { name: 'Vorheriger Monat' }).first().click(); await page.getByRole('button', { name: 'Vorheriger Monat' }).click();
    await page.waitForURL(url => url.searchParams.get('monat') === month); await settled(page);
    const long = new Date(month + '-15').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    await page.locator('.fin-monthnav h2', { hasText: long }).waitFor(); await old.locator('.fin2-monthnav h2', { hasText: long }).waitFor();
    const data = await finance(month); await compare(data);
    assert.equal(projection(data), null);
  }
  await checkLayout(page);

  // Umsätze: gleiche Kurzzeilen und Beträge wie in der alten Tabelle.
  await old.goto(server.origin + '/alt#seite=finance/overview'); await old.reload(); await old.locator('#finance .ko-budget__free').waitFor();
  // Die alte Ansicht zeichnet sich beim Laden mehrmals neu, ein früher Klick geht dabei verloren.
  for (let n = 0; n < 10 && !await old.locator('#finance .fin-tx tbody tr').count(); n++) { await old.locator('#finance [data-fin-tab=tx]').first().click(); await old.waitForTimeout(300); }
  const oldNames = await old.locator('#finance .fin-tx tbody tr').evaluateAll(rows => rows.map(row => [row.querySelector('strong').textContent, row.querySelector('small')?.textContent ?? '', row.querySelector('td:last-child').textContent]));
  assert.equal(oldNames.length, start.transactions.length);
  start.transactions.forEach((t, index) => { const [name, line, amount] = oldNames[index]; assert.equal(t.name, name); assert.equal(t.short || tidy(t), line); assert.equal(t.amount, cents(amount)); });
  await old.locator('#finance [data-fin-tab=plan]').first().click();
  const outlook = selector => target => target.locator(selector).evaluateAll(rows => rows.map(row => row.lastElementChild.firstChild.textContent));
  await old.locator('#finance .fin-outlook tbody tr').first().waitFor();
  const oldOutlook = await outlook('#finance .fin-outlook tbody tr')(old);
  await page.goto(server.origin + '/neu/finance/plan'); await page.locator('table').waitFor();
  assert.deepEqual((await page.locator('table tbody tr td:last-child b').allInnerTexts()).map(cents), oldOutlook.map(cents));
  await old.context().close();

  // Überblick: offene Rechnungen einrechnen, Diagramm mit Tasten, Kategorie öffnen.
  await page.goto(server.origin + '/neu/finance/overview'); await settled(page);
  await page.getByText('Offene Rechnungen einrechnen').click(); await page.waitForURL(/offen=1/);
  const withOpen = budget(start, true); assert.equal(withOpen.free, start.outlook.rows[0].free + start.openInvoices.amount); assert.equal(sumLines(withOpen), withOpen.free);
  assert.equal(cents(await page.locator('.fin-free').innerText()), withOpen.free);
  const slider = page.getByRole('slider'); await slider.focus(); await page.keyboard.press('Home');
  assert.ok((await slider.getAttribute('aria-valuetext')).startsWith('bis zum 1.:')); await page.keyboard.press('ArrowRight'); assert.equal(await slider.getAttribute('aria-valuenow'), '2');
  await page.getByRole('button', { name: 'Von Haiku einordnen lassen' }).click(); await said(page, 'Haiku ist gerade nicht erreichbar');
  const top = start.summary.categories[0]; await page.locator('.fin-cats a').first().click(); await page.waitForURL(url => url.pathname.endsWith('finance/tx') && url.searchParams.get('kategorie') === top.id);
  await page.locator('.fin-tx').waitFor(); assert.equal(await page.locator('.fin-tx tbody tr').count(), top.count);
  assert.equal(cents(await page.locator('.fin-total b').innerText()), -top.amount);

  // Umsätze: Suche, Art, zurücksetzen, Kategorie ändern gilt für den ganzen Händler.
  await page.getByLabel('Kategorie', { exact: true }).selectOption('');
  await page.getByLabel('Umsätze durchsuchen').fill('lidl'); await page.waitForURL(/q=lidl/);
  const lidl = filterTransactions(start.transactions, { q: 'lidl', kind: 'out', category: '' }); assert.ok(lidl.length > 1);
  assert.equal(await page.locator('.fin-tx tbody tr').count(), lidl.length); assert.equal(cents(await page.locator('.fin-total b').innerText()), sumOf(lidl));
  await page.getByLabel('Kategorie für Lidl').first().selectOption('shopping'); await said(page, 'Lidl zählt jetzt zu');
  assert.ok((await finance()).transactions.filter(t => t.name === 'Lidl').every(t => t.category === 'shopping'));
  await page.getByLabel('Umsätze durchsuchen').fill('gibt es nicht'); await page.getByText('Keine Umsätze für diese Auswahl.').waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: 'Filter zurücksetzen' }).click(); await page.waitForURL(url => !url.search); assert.equal(await page.locator('.fin-tx tbody tr').count(), start.transactions.length);
  await page.getByRole('button', { name: 'Eingänge' }).click(); await page.waitForURL(/art=in/); assert.equal(await page.locator('.fin-tx tbody tr').count(), start.transactions.filter(t => t.kind === 'ein').length);
  await page.locator('.fin-open').first().click(); await page.getByRole('dialog').getByRole('link', { name: 'Im Bankkonto öffnen' }).waitFor(); await page.getByRole('button', { name: 'Fertig' }).click();

  // Rückfrage beantworten: verschwindet sofort und wirkt auf dem Server.
  await page.goto(server.origin + '/neu/finance/overview'); await settled(page);
  const asked = start.questions[0]; assert.equal(asked.kind, 'fehlt'); assert.equal(await page.locator('.ko-question').count(), 1);
  await page.locator('.ko-question', { hasText: asked.title }).getByRole('button', { name: 'Gekündigt' }).click(); await said(page, 'Danke, gemerkt.');
  await page.locator('.ko-question', { hasText: asked.title }).waitFor({ state: 'detached' });
  let data = await finance(); assert.equal(data.items.find(item => item.id === asked.item).status, 'ended'); assert.equal(data.questions.length, start.questions.length - 1);

  // Abos: umbenennen, zum Termin kündigen, zurücknehmen, kein Abo, wieder aufnehmen.
  await page.goto(server.origin + '/neu/finance/fixed'); await settled(page); await checkLayout(page);
  assert.equal(cents(await page.locator('.fin-total b').first().innerText()), data.items.filter(item => item.direction === 'out' && item.status === 'active').reduce((sum, item) => sum + item.perMonth, 0));
  const item = name => page.locator('.fin-list .row', { hasText: name }).first(), dialog = page.getByRole('dialog').last();
  const strom = await itemOf('Beispielstrom'); await item('Beispielstrom').click(); await page.waitForURL(/posten=/); await shot(page, 'rechner-posten');
  await dialog.getByLabel('Name').fill('Ökostrom'); await dialog.getByRole('button', { name: 'Speichern' }).click(); await said(page, 'Gespeichert.'); await item('Ökostrom').waitFor();
  assert.deepEqual([(await itemOf('Ökostrom')).id, (await itemOf('Ökostrom')).amount], [strom.id, strom.amount]);
  const later = addMonths(start.today, 2) + '-15';
  await item('Ökostrom').click(); await dialog.getByRole('button', { name: 'Gekündigt' }).click(); await dialog.getByLabel('Gekündigt zum').fill(later); await shot(page, 'rechner-kuendigen');
  await dialog.getByRole('button', { name: 'Als gekündigt markieren' }).click(); await said(page, 'läuft am');
  let changed = await itemOf('Ökostrom'); assert.deepEqual([changed.ended, changed.status], [later, 'active']);
  await item('Ökostrom').click(); await dialog.getByRole('button', { name: 'Läuft doch weiter' }).click(); await said(page, 'läuft weiter'); assert.equal((await itemOf('Ökostrom')).ended, null);
  await item('Audible').click(); await dialog.getByRole('button', { name: 'Das ist kein Abo' }).click(); await said(page, 'keine feste Zahlung'); await item('Audible').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /^Beendet/ }).click(); await page.waitForURL(/zeige=off/); await item('Audible').click(); await dialog.getByRole('button', { name: 'Läuft wieder' }).click(); await said(page, 'läuft wieder');
  assert.equal((await itemOf('Audible')).status, 'active');
  await page.getByRole('button', { name: /^Zu klären/ }).click(); await page.waitForURL(/zeige=ask/); const open1 = (await finance()).items.find(entry => entry.status === 'lapsed');
  await page.locator('.fin-list li', { hasText: open1.name }).getByRole('button', { name: 'Einmalig' }).click(); await said(page, 'zählt als einmalig'); assert.equal((await finance()).items.find(entry => entry.id === open1.id).status, 'onetime');

  // Eigener Posten: anlegen, ändern, löschen.
  await page.getByRole('button', { name: 'Posten hinzufügen' }).click(); await dialog.getByLabel('Name').fill('Vereinsbeitrag'); await dialog.getByLabel('Betrag').fill('120'); await dialog.getByLabel('Rhythmus').selectOption('yearly'); await dialog.getByLabel('Nächste Zahlung am').fill(later);
  await shot(page, 'rechner-neuer-posten'); await dialog.getByRole('button', { name: 'Hinzufügen' }).click(); await said(page, 'ist eingetragen');
  changed = await itemOf('Vereinsbeitrag'); assert.deepEqual([changed.amount, changed.perMonth, changed.manual, changed.next], [12000, 1000, true, later]);
  await page.goto(server.origin + '/neu/finance/fixed?posten=' + changed.id); await dialog.getByLabel('Betrag').fill('130,50'); await dialog.getByRole('button', { name: 'Speichern' }).click(); await said(page, 'Gespeichert.'); assert.equal((await itemOf('Vereinsbeitrag')).amount, 13050);
  await item('Vereinsbeitrag').click(); await dialog.getByRole('button', { name: 'Löschen' }).click(); await page.getByRole('dialog', { name: 'Vereinsbeitrag löschen?' }).getByRole('button', { name: 'Löschen' }).click(); await said(page, 'ist gelöscht'); assert.equal(await itemOf('Vereinsbeitrag'), undefined);

  // Handy: Planung anlegen, ändern, gekauft, wieder öffnen, löschen; Überblick rechnet die Rücklage mit.
  const small = await phone('finance/plan'), sheet = small.getByRole('dialog').last(), due = addMonths(start.today, 3); await settled(small); await checkLayout(small);
  await small.getByRole('button', { name: 'Anschaffung planen' }).click(); await sheet.getByLabel('Wofür').fill('TÜV fürs Auto'); await sheet.getByLabel('Geschätzter Betrag').fill('650'); await sheet.getByLabel('Schon zurückgelegt').fill('50');
  const preview = ratePreview(65000, 5000, due, start.today); assert.ok((await sheet.locator('.fin-rate').innerText()).startsWith('200,00')); assert.equal(preview.rate, 20000);
  await shot(small, 'handy-planen'); await sheet.getByRole('button', { name: 'Speichern' }).click(); await said(small, 'ist eingeplant');
  let made = (await finance()).plans[0]; assert.deepEqual([made.amount, made.saved, made.due, made.rate], [65000, 5000, due, preview.rate]);
  const before = made.covered; await small.getByRole('button', { name: 'Ändern' }).click(); await sheet.getByLabel('Geschätzter Betrag').fill('700'); await sheet.getByRole('button', { name: 'Speichern' }).click(); await said(small, 'Gespeichert.');
  made = (await finance()).plans[0]; assert.equal(made.amount, 70000); assert.equal(made.saved, before, 'Zurückgelegtes bleibt beim Ändern erhalten');
  await small.locator('.fin-outlook summary').nth(1).click(); await shot(small, 'handy-planung');
  data = await finance(); const planned = budget(data, true); assert.ok(data.outlook.rows[0].reserve > 0); assert.equal(sumLines(planned), planned.free);
  // Anschaffung schon in diesem Monat: Die Zeilen müssen auch dann genau die Summe ergeben.
  await api('/api/local/finance/plans', { name: 'Objektiv', amount: '3500', due: start.today.slice(0, 7), saved: '100' }); data = await finance();
  const tight = budget(data, false); assert.ok(data.outlook.rows[0].purchases > 0); assert.equal(sumLines(tight), tight.free); assert.ok(tight.free < 0 && tight.cause);
  await small.goto(server.origin + '/neu/finance/overview'); await settled(small); await small.locator('.fin-free.fin-neg').waitFor(); assert.equal(cents(await small.locator('.fin-free').innerText()), tight.free); await shot(small, 'handy-minus');
  await small.goto(server.origin + '/neu/finance/plan'); const row = name => small.locator('.fin-plan', { hasText: name }); await row('Objektiv').getByRole('button', { name: 'Gekauft' }).click(); await said(small, 'ist gekauft');
  await row('Objektiv').getByRole('button', { name: 'Wieder öffnen' }).click(); await said(small, 'ist wieder offen'); await row('Objektiv').getByRole('button', { name: 'Gekauft' }).click(); await row('Objektiv').getByRole('button', { name: 'Entfernen' }).click();
  await small.getByRole('dialog', { name: 'Objektiv entfernen?' }).getByRole('button', { name: 'Entfernen' }).click(); await row('Objektiv').waitFor({ state: 'detached' });
  await row('TÜV').getByRole('button', { name: 'Ändern' }).click(); await sheet.getByRole('button', { name: 'Anschaffung löschen' }).click(); await small.getByRole('dialog', { name: 'TÜV fürs Auto löschen?' }).getByRole('button', { name: 'Löschen' }).click(); await said(small, 'TÜV fürs Auto ist gelöscht'); assert.equal((await finance()).plans.length, 0);

  // Handy: Reiter, Umsatz antippen, Kategorie ändern, Posten kündigen.
  await small.getByRole('navigation', { name: 'Finanzen' }).getByRole('link', { name: 'Umsätze' }).click(); await small.locator('.fin-day').first().waitFor(); await checkLayout(small);
  await small.locator('button.row', { hasText: 'Rewe' }).first().click(); await sheet.locator('select').waitFor(); await shot(small, 'handy-umsatz'); await sheet.getByLabel('Kategorie').selectOption('essen'); await said(small, 'Rewe zählt jetzt zu'); await sheet.waitFor({ state: 'detached' });
  assert.ok((await finance()).transactions.filter(t => t.name === 'Rewe').every(t => t.category === 'essen'));
  await small.getByRole('navigation', { name: 'Finanzen' }).getByRole('link', { name: /^Abos/ }).click(); await small.locator('.fin-list .row', { hasText: 'Adobe' }).first().click(); await shot(small, 'handy-posten');
  await sheet.getByRole('button', { name: 'Gekündigt' }).click(); await shot(small, 'handy-kuendigen'); await sheet.getByRole('button', { name: 'Als gekündigt markieren' }).click(); await said(small, 'als gekündigt markiert'); assert.equal((await itemOf('Adobe')).status, 'ended');
  await small.getByRole('navigation', { name: 'Finanzen' }).getByRole('link', { name: 'Überblick' }).click(); await settled(small); await checkLayout(small);

  // Leere und fehlerhafte Antwort.
  await small.route('**/api/local/finance*', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Probe"}' })); await small.reload(); await small.getByRole('button', { name: 'Erneut versuchen' }).waitFor(); await checkLayout(small);
  await small.unroute('**/api/local/finance*'); await small.getByRole('button', { name: 'Erneut versuchen' }).click(); await settled(small);
}, { allowed: [/500/] });

await neuTest('Finanzen ohne Kontoumsätze', async ({ open, phone }) => {
  for (const show of [open, phone]) for (const name of ['overview', 'fixed', 'plan', 'tx']) {
    const page = await show('finance/' + name); await page.getByRole('link', { name: 'Zum Bankkonto' }).waitFor(); await page.locator('.fin-body').waitFor(); await checkLayout(page); await page.context().close();
  }
}, { sample: false });
