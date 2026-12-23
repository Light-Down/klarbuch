// Belege: prüfen, buchen, ablegen, nachreichen, benennen, Dokumente, Gmail und Scan. KI und Postfach sind Attrappen.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { groupDrafts, shortVendor, statusOf, twins, whatOf } from '../../web/src/screens/receipts/logic.ts';
import { day, drawReceipt, makePdf, read, startAi, upload } from '../fixtures/belege-ki.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Regeln der alten Ansicht: dieselben Quellzeilen ausführen und vergleichen.
const old = fs.readFileSync(new URL('../../receipt-ai.js', import.meta.url), 'utf8').split('\n'), line = start => { const found = old.find(text => text.trim().startsWith(start)); assert.ok(found, start); return found; };
const before = new Function([line('const shortVendor='), line('const vkey='), line('function twins('), 'return {shortVendor,twins};'].join('\n'))();
for (const name of ['', null, 'Beispielcloud Ireland Limited', 'Papier Muster GmbH', 'Muster AG', 'Bunny (bunny.example)', 'Datenhaus, Inc.', 'Laden S.a.r.l.', 'GmbH', ' Kiosk Europe SE ', 'Atelier']) assert.equal(shortVendor(name), before.shortVendor(name), String(name));
const draft = (id, vendor, gross, extra = {}) => ({ id, status: 'ready', draft: { vendor, date: '2026-12-01', gross, share: 100, type: 'expense', description: vendor + ' Kabel' }, extraction: { gross, currency: 'EUR' }, booking: { amount: gross }, missing: [], duplicates: [], fx: [], waiting: false, fileName: id + '.pdf', ...extra });
const list = [draft('a', 'Muster GmbH', 4100), draft('b', 'Muster', 4100), draft('c', 'Muster', 4101), draft('d', 'Anders', 4100), draft('e', 'Muster', 4100, { status: 'error' }), draft('f', 'Muster', 0, { missing: ['Betrag in Euro'], extraction: { gross: 1200, currency: 'USD' } }), draft('g', 'Warte', 500, { waiting: true })];
assert.deepEqual([...twins(list)].map(([id, first]) => [id, first.id]), [...before.twins(list)].map(([id, first]) => [id, first.id]));
const groups = groupDrafts(list); assert.deepEqual([groups.look, groups.ready, groups.waiting].map(part => part.map(item => item.id).join('')), ['bef', 'acd', 'g']);
assert.equal(statusOf(list[1], list[0]).text, 'Doppelt?'); assert.equal(statusOf(list[5]).text, 'Betrag fehlt'); assert.equal(whatOf(list[0]), 'Kabel');

const ai = await startAi(), year = day(0).slice(0, 4);
try {
  await neuTest('Belege: prüfen, buchen, nachreichen, benennen, Gmail, Scan', async ({ api, open, phone }) => {
    const entries = () => api('/api/entries'), state = () => api('/api/local/receipt-ai'), find = async text => (await entries()).find(entry => entry.description === text);
    const page = await open('receipts'), shot = (name, sum) => drawReceipt(page, name, sum);
    await page.getByText('Alles erledigt').waitFor(); await checkLayout(page);

    // Hochladen über den Knopf: erscheint von selbst, sobald gelesen.
    ai.answers.push(read('Kabelhaus GmbH', 41, { description: 'Thunderbolt-Kabel' }));
    await page.locator('.upload-zone input[type=file]').setInputFiles({ name: 'kabel.jpg', mimeType: 'image/jpeg', buffer: await shot('Kabelhaus', '41,00') });
    await page.getByRole('button', { name: 'Kabelhaus buchen' }).waitFor();
    const cable = (await state()).drafts[0].id;
    await upload(api, ai, 'cloud.pdf', makePdf('Beispielcloud 12.00 USD'), read('Beispielcloud Limited', 12, { currency: 'USD', description: 'Hosting' }));
    await upload(api, ai, 'quittung.jpg', await shot('Kabelhaus', '41,00'), read('Kabelhaus', 41, { document_type: 'Quittung', description: 'Thunderbolt-Kabel' }));
    await upload(api, ai, 'papier.jpg', await shot('Papierladen', '8,90'), read('Papierladen', 8.9, { description: 'Druckerpapier' }));
    await upload(api, ai, 'stativ.jpg', await shot('Fotobedarf', '129,00'), read('Fotobedarf Muster AG', 129, { description: 'Stativ', business_share: 50 }));
    const broken = await upload(api, ai, 'kaputt.jpg', await shot('Kaputt', '0'), null);
    await page.reload(); await page.getByText('Bitte ansehen').waitFor(); await checkLayout(page);

    // Direkt aus der Liste buchen, der halbe Anteil zählt.
    await page.getByRole('button', { name: 'Fotobedarf Muster buchen' }).click(); await page.getByText('Beleg gebucht').waitFor();
    assert.equal((await find('Stativ')).amount, 6450); assert.ok((await find('Stativ')).file_name);

    // Einzelansicht: Bild sichtbar, Felder speichern sich selbst, Buchen übernimmt auch eben Getipptes.
    await page.getByRole('button', { name: /^K Kabelhaus.*Thunderbolt-Kabel/ }).or(page.locator('.ready-row .row', { hasText: 'Kabelhaus' })).last().click();
    await page.waitForURL('**/receipts/' + cable); await page.locator('.file-image img').waitFor(); await checkLayout(page);
    await page.getByLabel('Beschreibung').fill('Kabel fürs Studio');
    await page.waitForResponse(answer => answer.url().endsWith('/update') && answer.ok());
    assert.equal((await state()).drafts.find(item => item.id === cable).draft.description, 'Kabel fürs Studio');
    await page.getByRole('button', { name: '50 %' }).click(); await page.getByText('Gebucht werden 20,50').waitFor();
    // Der Server hat den Entwurf inzwischen selbst geändert: Die eigene Eingabe kommt trotzdem an.
    const now = (await state()).drafts.find(item => item.id === cable); await api('/api/local/receipt-ai/' + cable + '/update', { version: now.version, draft: { ...now.draft, note: 'vom Server' } });
    await page.getByLabel('Betrag (brutto)').fill('40,10'); await page.getByRole('button', { name: /^Buchen/ }).click();
    await page.getByText('Beleg gebucht').last().waitFor(); await page.waitForURL(url => !url.pathname.endsWith(cable));
    const booked = await find('Kabel fürs Studio'); assert.equal(booked.amount, 2005); assert.match(booked.note, /vom Server/); assert.match(booked.note, /davon 50 %/);

    // Fremde Währung: ohne Euro-Betrag nicht buchbar. Danach privat ablegen und zurückholen.
    await page.goto(page.url().replace(/receipts.*/, 'receipts')); await page.locator('.row', { hasText: 'Beispielcloud' }).click();
    await page.locator('iframe.file-pdf').waitFor(); await page.getByText('Fehlt noch: Betrag').waitFor(); assert.ok(await page.getByRole('button', { name: 'Buchen', exact: true }).isDisabled());
    await page.getByRole('button', { name: 'Privat', exact: true }).click(); await page.getByRole('button', { name: 'Privat ablegen' }).click(); await page.getByText('Privat abgelegt, nicht gebucht').first().waitFor();
    assert.equal((await state()).private.length, 1);
    await page.goto(page.url().replace(/receipts.*/, 'receipts')); await page.locator('summary', { hasText: 'Privat abgelegt' }).click(); await checkLayout(page); await page.getByRole('button', { name: 'Zurückholen' }).click();
    await page.locator('.row', { hasText: 'Beispielcloud' }).locator('text=Betrag fehlt').waitFor(); assert.equal((await state()).private.length, 0);

    // Nicht gelesen: noch einmal versuchen, dann verwerfen mit Rückfrage.
    ai.answers.push(read('Büroladen', 5, { description: 'Klebeband' }));
    await page.goto(page.url().replace(/receipts.*/, 'receipts/' + broken)); await page.getByRole('button', { name: 'Nochmal versuchen' }).click(); await page.getByLabel('Beschreibung').waitFor(); assert.equal(await page.getByLabel('Beschreibung').inputValue(), 'Klebeband');
    await page.getByRole('button', { name: 'Verwerfen' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Verwerfen' }).click(); await page.getByText('Beleg verworfen').waitFor(); assert.ok(!(await state()).drafts.some(item => item.id === broken));
    await page.goto(page.url().replace(/receipts.*/, 'receipts/' + broken)); await page.getByText('Diesen Beleg gibt es hier nicht mehr').waitFor();

    // Alle übrigen auf einmal. Die Quittung zum selben Kauf bucht niemand doppelt.
    await upload(api, ai, 'mappe.jpg', await shot('Büroladen', '3,00'), read('Schreibwaren Beispiel', 3, { description: 'Mappe' }));
    await page.goto(page.url().replace(/receipts.*/, 'receipts')); const all = page.getByRole('button', { name: /^Alle \d buchen/ }); await all.waitFor(); await all.click(); await page.getByText(/Belege gebucht/).waitFor();
    assert.equal((await find('Mappe')).amount, 300); assert.equal((await find('Druckerpapier')).amount, 890);

    // Sammlung am Rechner: suchen, umbenennen, Adresse merkt sich den Filter.
    await page.goto(page.url().replace(/receipts.*/, 'receipts?tab=library')); await page.getByRole('searchbox').fill('Papierladen'); await page.waitForURL('**q=Papierladen'); await page.locator('.receipt-tiles button').first().click();
    await page.locator('.file-image img').waitFor(); await checkLayout(page); await page.getByRole('button', { name: 'Umbenennen' }).click(); await page.getByLabel('Name', { exact: true }).fill('Papierladen am Markt'); await page.getByRole('button', { name: 'Speichern' }).click(); await page.getByText('Name gespeichert').waitFor();
    assert.ok((await api('/api/local/receipts/library?year=' + year)).receipts.some(item => item.title === 'Papierladen am Markt' && item.origin === 'hand'));

    // Handy: fehlenden Beleg nachreichen. Betrag und Angaben der Buchung bleiben.
    const small = await phone('receipts?tab=missing'), row = small.locator('main .row', { hasText: 'Studiomiete' }), alt = await find('Studiomiete Beispielstudio');
    await row.click(); await checkLayout(small); const [chooser] = await Promise.all([small.waitForEvent('filechooser'), small.getByText('Foto aufnehmen').click()]);
    await chooser.setFiles({ name: 'miete.png', mimeType: 'image/png', buffer: await drawReceipt(page, 'Studio', '120,00', { type: 'png', width: 2600 }) }); await small.getByRole('button', { name: 'Beleg anhängen' }).click(); await small.getByText('Beleg angehängt').waitFor(); await row.waitFor({ state: 'detached' });
    const after = await find('Studiomiete Beispielstudio'); assert.match(after.file_name, /^Scan_.*\.pdf$/); for (const key of ['amount', 'date', 'category', 'classification', 'turnover', 'type']) assert.equal(after[key], alt[key], key);

    // Dokument mit Art hochladen.
    await small.getByRole('button', { name: 'Dokumente' }).click(); await small.getByRole('button', { name: 'Dokument hochladen' }).click(); await small.getByLabel('Art').selectOption('Kontoauszug'); await small.locator('dialog input[type=file]').setInputFiles({ name: 'auszug.pdf', mimeType: 'application/pdf', buffer: makePdf('Auszug') }); await checkLayout(small);
    await small.getByRole('button', { name: 'Speichern' }).click(); await small.locator('.receipt-tiles button', { hasText: 'auszug' }).waitFor(); await checkLayout(small);

    // Einzelansicht am Handy.
    await small.goto(small.url().replace(/receipts.*/, 'receipts')); await small.locator('.row', { hasText: 'Beispielcloud' }).click(); await small.getByLabel('Beschreibung').waitFor(); await checkLayout(small);

    // Scan von einem anderen Bildschirm: Kamera sofort, Kommentar, Ergebnis, nächster Beleg läuft im Hintergrund weiter.
    await small.goto(small.url().replace(/receipts.*/, '')); const camera = async button => { const [c] = await Promise.all([small.waitForEvent('filechooser'), small.getByRole('button', { name: button }).click()]); return c; };
    await (await camera('Beleg scannen')).setFiles({ name: 'foto.png', mimeType: 'image/png', buffer: await drawReceipt(page, 'Druckerei', '75,00', { type: 'png', width: 2600 }) });
    await small.getByLabel('Kommentar').fill('Abzüge für eine Kundin'); await checkLayout(small);
    ai.slow(400); ai.answers.push(read('Druckerei Beispiel', 75, { description: 'Fotoabzüge' })); await small.getByRole('button', { name: 'Eintragen lassen' }).click(); await small.getByText('Beleg wird gelesen').waitFor(); await small.getByText('Vorgemerkt').waitFor(); await checkLayout(small);
    const scanned = (await state()).drafts.find(item => item.origin?.comment === 'Abzüge für eine Kundin'); assert.ok(scanned.waiting); assert.match(scanned.fileName, /^Scan_.*\.pdf$/);
    await (await camera('Nächsten scannen')).setFiles({ name: 'zwei.jpg', mimeType: 'image/jpeg', buffer: await shot('Kiosk', '4,00') }); ai.answers.push(read('Kiosk Muster', 4, { confidence: 'niedrig', hints: 'Betrag schlecht lesbar.' }));
    await small.getByRole('button', { name: 'Eintragen lassen' }).click(); await small.getByText('Beleg wird gelesen').waitFor(); await small.locator('.dialog-foot').getByRole('button', { name: 'Schließen' }).click(); await small.getByText(/Bitte kurz ansehen: Kiosk Muster/).waitFor();
    // Hochladen scheitert: Bild und Kommentar bleiben, der zweite Versuch klappt und führt zum Beleg.
    await small.route('**/receipt-ai/upload', route => route.abort(), { times: 1 }); await (await camera('Beleg scannen')).setFiles({ name: 'drei.jpg', mimeType: 'image/jpeg', buffer: await shot('Laden', '6,00') }); await small.getByLabel('Kommentar').fill('bleibt'); await small.getByRole('button', { name: 'Eintragen lassen' }).click();
    await small.getByText('Der Beleg ist noch da').waitFor(); assert.equal(await small.getByLabel('Kommentar').inputValue(), 'bleibt'); ai.answers.push(read('Laden Muster', 6, { confidence: 'niedrig' })); await small.getByRole('button', { name: 'Eintragen lassen' }).click();
    await small.getByRole('button', { name: 'Beleg ansehen' }).click(); await small.waitForURL('**/receipts/*'); await small.getByRole('heading', { name: 'Laden Muster' }).waitFor();
    // Kamera abgebrochen: Auswahl statt nichts.
    await camera('Beleg scannen'); await small.evaluate(() => document.querySelector('input[type=file][hidden]').dispatchEvent(new Event('cancel', { bubbles: true }))); await small.getByText('Bild oder PDF wählen').waitFor(); await checkLayout(small);

    // Gmail: Antworten im Browser nachgestellt, es geht nichts an ein Postfach.
    const mail = { user: '', folder: 'Klarbuch', enabled: false, passwordStored: false, lastRun: null, lastError: null, lastResult: null, inbox: false, inboxResult: null, running: false, everyMinutes: 360 }, sent = [];
    const box = await open('receipts'); await box.route('**/api/local/mail-receipts**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      if (path.endsWith('/settings')) { const { password, ...rest } = request.postDataJSON(); sent.push(request.postDataJSON()); Object.assign(mail, rest, password ? { passwordStored: true } : {}); }
      if (path.endsWith('/run')) Object.assign(mail, { lastRun: new Date().toISOString(), lastResult: { mails: 3, imported: 1, skipped: 1, skippedList: [{ from: 'news@example.com', subject: 'Neuigkeiten', reason: 'Werbung' }] } });
      await route.fulfill({ json: mail });
    });
    await box.reload(); await box.getByRole('button', { name: 'Gmail einrichten' }).click(); await box.getByLabel('Gmail-Adresse').fill('erika@example.com'); await box.getByLabel('App-Passwort').fill('abcd'); await box.getByRole('button', { name: 'Speichern und abholen' }).click();
    await box.getByText('3 neue E-Mails, 1 Beleg, 1 aussortiert').waitFor(); assert.deepEqual(sent[0], { user: 'erika@example.com', folder: 'Klarbuch', enabled: true, password: 'abcd' });
    await box.getByRole('switch', { name: 'Auch den ganzen Posteingang durchsuchen' }).click(); await box.getByText('und in den Posteingang').waitFor(); assert.deepEqual(sent[1], { inbox: true });
    await box.getByText('Aussortiert, weil kein Beleg').click(); await box.getByText('Neuigkeiten').waitFor(); await checkLayout(box);
  }, { env: ai.env, allowed: [/ERR_FAILED/, /status of 409/] });

  // Ohne KI-Schlüssel: Hinweis mit Weg dorthin, der Rest der Seite geht trotzdem.
  await neuTest('Belege ohne KI-Schlüssel', async ({ phone }) => {
    const page = await phone('receipts'); await page.getByRole('link', { name: 'Zu den KI-Einstellungen' }).waitFor(); await page.getByText('Belege aus Gmail').waitFor(); await checkLayout(page);
    await page.getByRole('button', { name: 'Sammlung' }).click(); await page.locator('.receipt-tiles button').first().waitFor(); await checkLayout(page);
  }, { env: { ANTHROPIC_API_KEY: '' } });
} finally { await ai.stop(); }
