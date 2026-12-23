// Bankkonto in der neuen Oberfläche: Entscheidungen wie in der alten Ansicht, prüfen am Handy, Suche, Erledigt, Bankverbindung.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { actionName, businessPart, isChanged, isSure, kindsFor, matches, missing, rankInvoices, suggested, withKind } from '../../web/src/screens/bank/decision.ts';
import { root } from '../fixtures/beispiel-server.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Dieselben Umsätze durch die alte Ansicht (Quelltext aus bank.js) und die neue Datei.
const source = fs.readFileSync(path.join(root, 'bank.js'), 'utf8'), from = source.indexOf('  function decisionFor(t) {'), to = source.indexOf('  function setup() {');
assert.ok(from > 0 && to > from, 'alte Regeln in bank.js gefunden');
const old = new Function('decisions', source.slice(from, to) + 'return { decisionFor, changed, sure, ready };');
const base = { id: 'x', date: '2026-12-01', party: 'Beispiel GmbH', iban: '', text: 'Kundennr. 1', status: 'open', version: 1, decision: null, result: null };
for (const amount of [-1250, 30000]) for (const extra of [{}, { title: 'Beispiel' }, { title: 'Beispiel', what: 'Abo' }]) for (const suggestion of [null, { kind: 'private', confidence: 'hoch' }, { kind: 'skip', confidence: 'mittel' }, { kind: 'expense', category: 'Technik', share: 20, confidence: 'hoch' }, { kind: 'expense', category: 'Technik', confidence: 'hoch', note: 'Bitte prüfen' }, { kind: 'invoice', invoiceId: 'r1', confidence: 'hoch' }, { kind: 'invoice', confidence: 'niedrig' }]) {
  const tx = { ...base, ...extra, amount, suggestion }, before = old(new Map()), name = JSON.stringify(tx);
  assert.deepEqual(suggested(tx), before.decisionFor(tx), name); assert.equal(isSure(tx), before.sure(tx), name);
  assert.equal(missing(suggested(tx)) === null, before.ready(suggested(tx)), name);
  // Unberührte Vorschläge ohne Rechnung oder Kategorie nannte die alte Ansicht „Von dir geändert“. Das war ein Versehen.
  if (suggestion && (suggestion.kind !== 'invoice' || suggestion.invoiceId)) assert.equal(isChanged(tx, suggested(tx)), before.changed(tx), name);
  for (const kind of kindsFor(tx)) { const map = new Map([['x', { ...suggested(tx), kind }]]); if (suggestion && kind !== suggestion.kind) assert.equal(isChanged(tx, map.get('x')), old(map).changed(tx), name + kind); }
}
const expense = { ...base, amount: -1999, suggestion: null }, categories = { expense: ['Sonstiges', 'Technik'], income: ['Dienstleistungen'] };
assert.equal(withKind({ ...suggested(expense), category: 'Dienstleistungen' }, 'expense', categories).category, 'Sonstiges');
assert.equal(withKind({ ...suggested(expense), category: 'Technik' }, 'expense', categories).category, 'Technik');
assert.equal(actionName({ ...suggested(expense), share: 0 }), 'Aussortieren'); assert.equal(businessPart(expense, 20), 400); assert.equal(missing({ ...suggested(expense), description: ' ' }) !== null, true);
assert.ok(matches(expense, 'beispiel 19,99') && matches(expense, '01.12.') && !matches(expense, 'beispiel 20,00'));
assert.deepEqual(rankInvoices([{ id: 'a', number: 'RE-1', remaining: 100 }, { id: 'b', number: 'RE-2', remaining: 900 }, { id: 'c', number: 'RE-3', remaining: 500 }], { ...base, amount: 500, suggestion: null }).map(x => x.id), ['c', 'b', 'a']);

const pdf = { name: 'beleg.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

await neuTest('Bankkonto: prüfen, buchen, zurückholen, suchen', async ({ api, open, phone }) => {
  await api('/api/local/bank/suggest', {});
  const state = () => api('/api/local/bank'), byId = async id => (await api('/api/local/bank/umsatz/' + id)).transaction, first = await state();
  const waiting = first.transactions.filter(tx => tx.status === 'open'), cards = waiting.filter(tx => !isSure(tx));
  const page = await phone('bank'), card = tx => page.locator(`.bank-card[data-id="${tx.id}"]`), dialog = page.locator('dialog[open]');
  await card(cards[0]).waitFor(); await checkLayout(page);

  // Direkt buchen, dann den Beleg über die Meldung anhängen.
  await card(cards[0]).getByRole('button', { name: 'Buchen', exact: true }).tap();
  await page.getByRole('button', { name: 'Beleg anhängen' }).tap();
  await dialog.getByRole('link', { name: 'Buchung öffnen' }).waitFor(); await checkLayout(page);
  await dialog.locator('input[type=file]:not([hidden])').setInputFiles(pdf);
  await dialog.getByRole('link', { name: 'Beleg ansehen' }).waitFor();
  const booked = await api('/api/local/bank/umsatz/' + cards[0].id);
  assert.equal(booked.transaction.status, 'booked'); assert.equal(booked.entry.file_name, 'beleg.png'); assert.equal(booked.entry.amount, Math.abs(cards[0].amount)); assert.equal(booked.entry.category, 'Sonstiges');
  assert.equal(new URL(await dialog.getByRole('link', { name: 'Buchung öffnen' }).evaluate(a => a.href)).searchParams.get('id'), booked.entryId);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).tap(); await dialog.waitFor({ state: 'detached' });
  assert.equal(await card(cards[0]).count(), 0);

  // Privat und wieder zurück.
  await card(cards[1]).getByRole('button', { name: 'Privat', exact: true }).tap();
  await page.getByRole('button', { name: 'Rückgängig' }).waitFor(); assert.equal((await byId(cards[1].id)).status, 'ignored');
  await page.getByRole('button', { name: 'Rückgängig' }).tap(); await card(cards[1]).waitFor(); assert.equal((await byId(cards[1].id)).status, 'open');

  // Zwei Karten kurz hintereinander: beide kommen an.
  await card(cards[1]).getByRole('button', { name: 'Privat', exact: true }).tap(); await card(cards[2]).getByRole('button', { name: 'Privat', exact: true }).tap();
  await card(cards[1]).waitFor({ state: 'detached' }); await card(cards[2]).waitFor({ state: 'detached' });
  assert.deepEqual([(await byId(cards[1].id)).status, (await byId(cards[2].id)).status], ['ignored', 'ignored']);

  // Ändern: Kategorie, Anteil, Beschreibung. Der Entwurf bleibt beim Schließen erhalten.
  await card(cards[3]).getByRole('button', { name: 'Ändern' }).tap();
  await dialog.getByLabel('Kategorie').selectOption('Fahrtkosten'); await dialog.getByLabel('Beschreibung').fill('Netzteil'); await dialog.getByRole('button', { name: '20 %', exact: true }).tap();
  await dialog.getByText(/^Gebucht werden/).waitFor(); await checkLayout(page);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).tap(); await dialog.waitFor({ state: 'detached' });
  assert.match(await card(cards[3]).innerText(), /Fahrtkosten, 20 % geschäftlich.*Von dir geändert/s);
  // Auch nach einem Blick auf die Belege.
  await page.getByRole('link', { name: /^Belege/ }).first().tap(); await page.waitForURL(/receipts/); await page.goBack(); await card(cards[3]).waitFor();
  assert.match(await card(cards[3]).innerText(), /Fahrtkosten, 20 % geschäftlich.*Von dir geändert/s);
  await card(cards[3]).getByRole('button', { name: 'Ändern' }).tap(); await dialog.getByRole('button', { name: 'Buchen', exact: true }).tap(); await dialog.waitFor({ state: 'detached' });
  const changed = await api('/api/local/bank/umsatz/' + cards[3].id);
  assert.equal(changed.entry.amount, businessPart(cards[3], 20)); assert.equal(changed.entry.category, 'Fahrtkosten'); assert.equal(changed.entry.description, 'Netzteil');

  // Eingang einer Rechnung zuordnen, als Teilzahlung.
  const income = waiting.find(tx => tx.amount === 30000), target = first.invoices.find(x => x.remaining > 30000), small = first.invoices.find(x => x.remaining < 30000);
  await page.goto(new URL('/neu/bank?id=' + income.id, page.url()).href);
  await dialog.getByRole('button', { name: 'Rechnung', exact: true }).tap();
  assert.equal(await dialog.getByRole('button', { name: 'Buchen', exact: true }).isDisabled(), true);
  assert.equal(await dialog.getByRole('radio', { name: small.number }).isDisabled(), true);
  await dialog.getByRole('radio', { name: target.number }).check(); await dialog.getByText('Danach sind noch 60,00 € offen.').waitFor(); await checkLayout(page);
  await dialog.getByRole('button', { name: 'Buchen', exact: true }).tap(); await dialog.waitFor({ state: 'detached' });
  assert.equal((await byId(income.id)).result.invoiceId, target.id); assert.equal((await state()).invoices.find(x => x.id === target.id).remaining, target.remaining - 30000);
  await page.getByRole('button', { name: 'Ansehen' }).tap(); await dialog.getByRole('link', { name: 'Rechnung öffnen' }).waitFor(); await dialog.getByRole('button', { name: 'Schließen', exact: true }).tap();

  // Nacheinander: überspringen, aussortieren, aus dem Ablauf heraus zurückholen.
  const left = cards.slice(4);
  await page.getByRole('button', { name: 'Nacheinander prüfen' }).tap(); await dialog.getByText('1 von ' + left.length).waitFor();
  await dialog.getByRole('button', { name: 'Später' }).tap(); await dialog.getByText('2 von ' + left.length).waitFor();
  await dialog.getByRole('button', { name: 'Privat', exact: true }).tap(); await dialog.getByRole('button', { name: 'Aussortieren' }).tap();
  await dialog.getByText('3 von ' + left.length).waitFor(); await checkLayout(page); assert.equal((await byId(left[1].id)).status, 'ignored');
  await dialog.getByRole('button', { name: 'Rückgängig' }).tap(); await dialog.getByRole('button', { name: 'Rückgängig' }).waitFor({ state: 'detached' }); assert.equal((await byId(left[1].id)).status, 'open');
  await dialog.getByRole('button', { name: 'Buchen', exact: true }).tap(); await dialog.getByText('4 von ' + left.length).waitFor(); await dialog.getByText('Beleg anhängen').waitFor(); assert.equal((await byId(left[2].id)).status, 'booked');
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).tap(); await dialog.waitFor({ state: 'detached' });

  // Inzwischen woanders erledigt: verständliche Meldung statt doppelter Buchung.
  await api('/api/local/bank/book', { items: [{ id: left[0].id, decision: { kind: 'private' } }] });
  await card(left[0]).getByRole('button', { name: 'Buchen', exact: true }).tap(); await page.getByText('Dieser Umsatz ist schon erledigt.').waitFor(); await card(left[0]).waitFor({ state: 'detached' });

  // Eindeutige Vorschläge auf einmal, mit Rückfrage.
  const easy = waiting.filter(tx => isSure(tx) && tx.id !== income.id);
  await page.getByRole('button', { name: `Alle ${easy.length} übernehmen` }).tap(); await dialog.getByRole('button', { name: 'Abbrechen' }).tap(); assert.equal((await byId(easy[0].id)).status, 'open');
  await page.getByRole('button', { name: `Alle ${easy.length} übernehmen` }).tap(); await checkLayout(page); await dialog.getByRole('button', { name: 'Übernehmen', exact: true }).tap();
  await page.getByRole('heading', { name: /Vorschlag passt/ }).waitFor({ state: 'detached' });
  for (const tx of easy) assert.notEqual((await byId(tx.id)).status, 'open');

  // Suche und Filter gibt es erst ab sechs offenen Umsätzen. Wie viele Beispiele übrig sind, hängt vom Datum ab: mit Aussortiertem auffüllen.
  const missing = 8 - (await state()).transactions.filter(tx => tx.status === 'open').length;
  if (missing > 0) for (const tx of (await api('/api/local/bank/erledigt?art=privat&limit=20')).transactions.slice(0, missing)) await api('/api/local/bank/' + tx.id + '/reopen', {});

  // Rechner: Suche und Filter stehen in der Adresse, Erledigtes lädt stückweise, Aussortiertes lässt sich zurückholen.
  const desk = await open('bank'), box = desk.locator('dialog[open]'); await desk.locator('.bank-card').first().waitFor(); await checkLayout(desk);
  const rest = (await state()).transactions.filter(tx => tx.status === 'open' && !isSure(tx)); // Eindeutige stehen als Zeilen darunter
  await desk.getByRole('searchbox').fill(rest[0].title); await desk.waitForURL(/q=/); await desk.waitForFunction(n => document.querySelectorAll('.bank-card').length === n, rest.filter(tx => matches(tx, rest[0].title)).length);
  await desk.getByRole('searchbox').fill('gibtesnicht'); await desk.getByText('Nichts gefunden.').waitFor(); await desk.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await desk.getByRole('button', { name: 'Eingänge' }).click(); await desk.waitForURL(/art=eingaenge/); assert.equal(await desk.locator('.bank-card').count(), rest.filter(tx => tx.amount > 0).length);
  const total = (await api('/api/local/bank/erledigt')).total; assert.ok(total > 50);
  await desk.getByRole('button', { name: 'Erledigt', exact: true }).click(); await desk.getByText('50 von ' + total).waitFor(); await desk.getByRole('button', { name: 'Mehr anzeigen' }).click(); await desk.waitForFunction(() => document.querySelectorAll('.bank-rows .row').length > 50);
  await desk.getByRole('button', { name: 'Gebucht', exact: true }).click(); await desk.getByText('Netzteil').or(desk.getByText('Zahlung zu')).first().waitFor();
  await desk.getByRole('searchbox').fill('Netzteil'); await desk.getByText('1 Umsatz', { exact: true }).waitFor(); await desk.locator('.bank-rows .row').click(); await box.getByText('Netzteil').waitFor(); await box.getByRole('button', { name: 'Schließen', exact: true }).click();
  await desk.getByRole('searchbox').fill(''); await desk.getByRole('button', { name: 'Privat', exact: true }).click(); await desk.locator('.bank-rows .row').first().click();
  const back = new URL(desk.url()).searchParams.get('id'); await box.getByRole('button', { name: 'Zurückholen' }).click(); await box.waitFor({ state: 'detached' }); assert.equal((await byId(back)).status, 'open');
  // Alles mit der Tastatur: Karte öffnen, buchen mit Enter.
  await desk.getByRole('button', { name: /Zu prüfen/ }).click(); const tab = desk.locator('.bank-head').first(); await tab.waitFor(); await tab.focus(); await desk.keyboard.press('Enter'); await box.waitFor(); await desk.keyboard.press('Escape'); await box.waitFor({ state: 'detached' });
  // Unbekannter Umsatz.
  await desk.goto(new URL('/neu/bank?id=' + '0'.repeat(32), desk.url()).href); await desk.getByText('Diesen Umsatz gibt es nicht mehr.').waitFor();
}, { allowed: [/404/] });

await neuTest('Bankkonto: verbinden, abrufen, erneuern, trennen', async ({ api, open, phone, server }) => {
  const real = await api('/api/local/bank'), connected = { ...real, environment: 'main', bankOff: false, appId: 'beispiel', keyStored: true, connected: true, aiReady: true, schedule: ['07:00', '12:00'], nextFetch: '12:00', lastFetch: new Date().toISOString(), session: { validUntil: new Date(Date.now() + 90 * 864e5).toISOString(), aspsp: { name: 'Beispielbank' }, accounts: [{ iban: 'DE89 … 3000', name: 'Geschäftskonto' }] } };
  const empty = { ...connected, connected: false, keyStored: false, session: null, appId: '', transactions: [] };
  // Die Bank wird nie wirklich gefragt: Alles, was nach außen ginge, beantwortet der Browser-Test selbst.
  const start = async (opener, now) => {
    const calls = [], page = await opener('ki'), show = { now };
    await page.route(/\/api\/local\/bank(\/(settings|connect|return|fetch|disconnect|suggest|aspsps))?$/, route => {
      const name = new URL(route.request().url()).pathname.split('/')[4]; if (!name) return route.fulfill({ json: show.now });
      calls.push([name, route.request().postDataJSON()]);
      const [answer, next] = { settings: [{ ok: true }, { ...show.now, keyStored: true }], connect: [{ url: server.origin + '/neu/?bank=weiter' }], return: [{ accounts: 1 }, { ...connected }], fetch: [{ fetched: 2, autoBooked: 1, questions: 0 }], disconnect: [{ ok: true }, { ...empty, keyStored: true }], suggest: [{ ok: true }], aspsps: [[{ name: 'Beispielbank' }]] }[name];
      if (next) show.now = next; return route.fulfill({ json: answer });
    });
    await page.goto(server.origin + '/neu/bank'); return { page, calls, show };
  };
  const { page, calls, show } = await start(phone, { ...empty, lastError: 'Die Bank antwortet nicht.' });
  await page.getByText('Die Bank antwortet nicht.').waitFor(); await checkLayout(page);
  await page.getByLabel('Application ID').fill('beispiel-app'); await page.locator('input[type=file]:not([hidden])').setInputFiles({ name: 'zu-gross.pem', mimeType: 'text/plain', buffer: Buffer.alloc(20000) });
  await page.getByRole('button', { name: 'Speichern' }).tap(); await page.getByText('Das ist keine Schlüsseldatei.').waitFor(); assert.equal(calls.length, 0);
  await page.locator('input[type=file]:not([hidden])').setInputFiles({ name: 'schluessel.pem', mimeType: 'text/plain', buffer: Buffer.from('BEISPIEL') }); await page.getByRole('button', { name: 'Speichern' }).tap();
  await page.getByRole('button', { name: 'Mit Bank verbinden' }).waitFor(); assert.deepEqual(calls.shift(), ['settings', { appId: 'beispiel-app', privateKey: 'BEISPIEL' }]);
  await page.getByLabel('Bank', { exact: true }).fill('Beispielbank'); await page.getByLabel('Zugang').selectOption('business'); await page.getByLabel('Umsätze ab').fill('2026-11-01'); await checkLayout(page);
  await page.getByRole('button', { name: 'Mit Bank verbinden' }).tap(); await page.waitForURL(/bank=weiter/);
  assert.deepEqual(calls.find(([name]) => name === 'connect')[1], { aspsp: { name: 'Beispielbank', country: 'DE' }, psuType: 'business', since: '2026-11-01' });
  // Nicht zurückgekommen: Adresse von Hand.
  show.now = { ...empty, keyStored: true, pending: true }; await page.goto(server.origin + '/neu/bank'); await page.getByLabel('Nicht zurückgekommen?').fill('https://example.com/?state=a&code=b'); await page.getByRole('button', { name: 'Übernehmen' }).tap();
  await page.getByText('Verbunden: 1 Konto.').waitFor(); assert.deepEqual(calls.at(-1), ['return', { url: 'https://example.com/?state=a&code=b' }]);
  await page.getByRole('button', { name: 'Aktualisieren' }).tap(); await page.getByText('2 neue Umsätze, davon 1 automatisch erledigt.').waitFor(); await checkLayout(page);

  const desk = await start(open, { ...connected, pending: true, session: { ...connected.session, validUntil: new Date(Date.now() + 5 * 864e5).toISOString() }, aiReady: false }), box = desk.page.locator('dialog[open]');
  await desk.page.getByText('Die Freigabe der Bank läuft in 5 Tagen ab.').waitFor(); await desk.page.getByRole('link', { name: 'Schlüssel eintragen' }).waitFor();
  await desk.page.getByRole('button', { name: 'Freigabe erneuern' }).click(); await box.getByLabel('Nicht zurückgekommen?').waitFor(); await box.getByText('Freigabe erneuern oder Bank wechseln').click(); assert.equal(await box.getByLabel('Bank', { exact: true }).inputValue(), 'Beispielbank');
  await box.getByRole('button', { name: 'Vorschläge neu erstellen' }).click(); await desk.page.getByText('Vorschläge wurden neu erstellt.').waitFor();
  await box.getByRole('button', { name: 'Bank trennen' }).click(); await desk.page.getByRole('button', { name: 'Abbrechen' }).click(); assert.ok(!desk.calls.some(([name]) => name === 'disconnect'));
  await box.getByRole('button', { name: 'Bank trennen' }).click(); await desk.page.getByText('Gebuchte Umsätze bleiben erhalten.', { exact: false }).waitFor(); await desk.page.locator('dialog[open]').last().getByRole('button', { name: 'Bank trennen' }).click();
  await desk.page.getByText('Bankkonto verbinden').waitFor(); assert.ok(desk.calls.some(([name]) => name === 'disconnect'));
  // Läuft ein Abruf, fragt die Seite nach, bis er fertig ist. In einer gespiegelten Umgebung gibt es kein Trennen.
  const mirror = await start(open, { ...connected, fetching: true, mirrored: { at: null } }); await mirror.page.getByText('Umsätze werden abgerufen.', { exact: false }).waitFor(); mirror.show.now = { ...mirror.show.now, fetching: false };
  await mirror.page.getByRole('button', { name: 'Übernehmen', exact: true }).waitFor(); await mirror.page.getByRole('button', { name: 'Verwalten' }).click(); await mirror.page.getByText('dort wird auch die Verbindung verwaltet', { exact: false }).waitFor(); assert.equal(await mirror.page.getByRole('button', { name: 'Bank trennen' }).count(), 0);
});
