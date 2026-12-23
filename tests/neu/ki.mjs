// KI-Bildschirm und „Frag Klarbuch“: Rückfragen beantworten, Regeln, Verbrauch, Einstellungen, Gespräch mit Sprungzielen.
// Claude wird nie gerufen: Die Antworten von /api/local/ask kommen aus dem Test.
import assert from 'node:assert/strict';
import { count, modelName, parseShare, shareOf, usd } from '../../web/src/screens/ki/numbers.ts';
import { parseAnswer, withoutHints } from '../../web/src/screens/ki/ask/parse.ts';
import { noteId, sampleAnswer, seedKi, txId } from '../fixtures/ki-daten.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

assert.equal(shareOf(-3999, 20), 800); assert.equal(shareOf(-1, 50), Math.round(1 * 50 / 100)); assert.equal(shareOf(9000, 100), 9000);
for (const [text, value] of [['20', 20], [' 100 ', 100], ['1', 1], ['0', null], ['101', null], ['2,5', null], ['', null]]) assert.equal(parseShare(text), value, text);
assert.equal(usd(.0043), '0,43 Cent'); assert.equal(usd(1.5), '1,50 $'); assert.equal(count(1234), '1.234'); assert.equal(count(1_400_000), '1,4 Mio.'); assert.equal(modelName('claude-haiku-5-5'), 'Haiku 5.5');

const parsed = parseAnswer(sampleAnswer('RE-2026-0003'));
assert.deepEqual(parsed.blocks.map(block => block.kind), ['big', 'text', 'list']);
assert.equal(parsed.blocks[0].text, '589,00 €'); assert.equal(parsed.source, 'rechnungen'); assert.deepEqual(parsed.follow, ['Wer zahlt meistens spät?', 'Was ist im Januar fällig?']);
assert.deepEqual(parsed.blocks[2].items, [{ name: 'Rechnung RE-2026-0003', value: '229,00 €' }, { name: '**Jonas Beispiel**', value: '360,00 €' }]);
assert.equal(withoutHints(sampleAnswer('X')).includes('Quelle'), false);
assert.deepEqual(parseAnswer('**Quelle:** Jahresübersicht.\n**Weiter: „A?“ | B?**'), { blocks: [], source: 'jahresübersicht', follow: ['A?', 'B?'] });
assert.deepEqual(parseAnswer('Alles bezahlt.\nGut so.\n\nQuelle: Mond'), { blocks: [{ kind: 'text', text: 'Alles bezahlt. Gut so.' }], source: null, follow: [] });

await neuTest('KI: Rückfragen, Regeln, Verbrauch, Einstellungen, Frag Klarbuch', async ({ server, api, open, phone }) => {
  seedKi(server);
  const notes = () => api('/api/local/bank/notes'), find = async n => (await notes()).notes.find(note => note.id === noteId(n));
  const toast = (page, text) => page.locator('.toast', { hasText: text }).waitFor();
  const number = (await api('/api/invoices')).find(invoice => invoice.number);

  // Rückfragen am Handy: anteilig buchen
  const small = await phone('ki'), item = (page, text) => page.locator('.ki-note', { hasText: text });
  await item(small, 'Funknetz').waitFor(); await checkLayout(small);
  assert.equal(await small.locator('.ki-note').count(), 4);
  await item(small, 'Funknetz').getByRole('button', { name: 'Geschäftlich buchen' }).tap();
  const dialog = small.locator('dialog[open]'), submit = dialog.locator('button[type=submit]');
  assert.equal(await dialog.getByLabel('Beschreibung').inputValue(), 'Funknetz Beispiel (Handy)');
  assert.equal(await dialog.getByLabel('Kategorie').inputValue(), 'Büro & Telefon');
  assert.match(await submit.textContent(), /^8,00\s€ buchen$/);
  await dialog.getByRole('button', { name: '50 %' }).tap(); assert.match(await submit.textContent(), /^20,00\s€ buchen$/);
  await dialog.getByLabel('Geschäftlicher Anteil').fill('0'); await dialog.getByRole('alert').waitFor(); await submit.tap(); assert.equal((await find(1)).txStatus, 'open');
  await dialog.getByLabel('Geschäftlicher Anteil').fill('20'); await checkLayout(small); await submit.tap();
  await toast(small, 'Gebucht.'); await item(small, 'Funknetz').waitFor({ state: 'detached' });
  assert.deepEqual([(await find(1)).status, (await find(1)).txStatus], ['done', 'booked']);
  const entry = (await api('/api/entries')).find(row => row.description === 'Funknetz Beispiel (Handy)'); assert.equal(entry.amount, 800); assert.equal(entry.category, 'Büro & Telefon');

  // Privat, Einnahme (ohne Anteil), Frage ohne Umsatz erledigen und wieder öffnen
  const page = await open('ki'); await item(page, 'Technikhaus').getByRole('button', { name: 'Privat' }).click(); await toast(page, 'Als privat aussortiert'); assert.equal((await find(2)).txStatus, 'ignored');
  await item(page, 'Lena Muster').getByRole('button', { name: 'Als Einnahme buchen' }).click(); assert.equal(await page.locator('dialog[open]').getByLabel('Geschäftlicher Anteil').count(), 0);
  await page.locator('dialog[open] button[type=submit]').click(); await toast(page, 'Als Einnahme gebucht.');
  assert.equal((await api('/api/entries')).find(row => row.description === 'Anzahlung Lena Muster').amount, 9000);
  await item(page, 'Beispielbank').getByRole('button', { name: 'Erledigt' }).click(); await page.getByText('Keine offenen Fragen').waitFor(); assert.equal((await notes()).open, 0);
  await page.getByRole('button', { name: 'Alles', exact: true }).click(); assert.match(page.url(), /zeigen=alles/);
  assert.equal(await page.locator('.ki-note').count(), 50); await page.getByRole('button', { name: /Mehr anzeigen/ }).click(); assert.equal(await page.locator('.ki-note').count(), (await notes()).notes.length);
  await page.reload(); await item(page, 'Beispielbank').getByRole('button', { name: 'Wieder offen' }).click(); await toast(page, 'Frage ist wieder offen'); assert.equal((await notes()).open, 1);
  assert.equal(await item(page, 'Funknetz').getByRole('link', { name: 'Zum Umsatz' }).getAttribute('href'), '/neu/bank?id=' + txId(1)); await checkLayout(page);

  // Regeln
  await page.getByRole('button', { name: /^Regeln/ }).click(); const rule = text => page.locator('.ki-rule', { hasText: text });
  await rule('Wolkendienst').getByRole('button', { name: 'Regel anlegen' }).click(); await toast(page, 'Ein offener Umsatz hat jetzt diesen Vorschlag');
  await rule('Sportverein').getByRole('button', { name: 'Nicht mehr fragen' }).click(); await page.getByText('Gerade kein Vorschlag').waitFor();
  const rules = () => api('/api/local/assist/bank-rules').then(answer => answer.rules.length); assert.equal(await rules(), 1);
  await rule('Wolkendienst').getByRole('button', { name: /löschen/ }).click(); await page.locator('dialog[open]').getByRole('button', { name: 'Abbrechen' }).click(); assert.equal(await rules(), 1);
  await rule('Wolkendienst').getByRole('button', { name: /löschen/ }).click(); await page.locator('dialog[open]').getByRole('button', { name: 'Löschen', exact: true }).click(); await toast(page, 'Regel gelöscht'); assert.equal(await rules(), 0);

  // Verbrauch
  await page.getByRole('button', { name: 'Verbrauch' }).click(); await page.getByText('Belege einlesen').waitFor();
  const usage = await api('/api/local/ai/usage'); assert.equal(await page.locator('.ko-kpi--hero .ko-kpi__value').textContent(), usd(usage.month.usd)); assert.equal(await page.locator('.ko-usage__bars span').count(), 14);

  // Einstellungen: Schlüssel wird gespeichert, aber nirgends mehr gezeigt
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  const claude = page.locator('.ko-card', { has: page.getByRole('heading', { name: 'Claude', exact: true }) }), secret = 'sk-ant-' + 'beispiel'.repeat(4);
  await claude.getByRole('button', { name: 'Speichern' }).click(); await claude.getByText('Bitte den Schlüssel eintragen.').waitFor();
  await claude.getByLabel('API-Schlüssel').fill(secret); await claude.getByLabel(/Modell/).selectOption('claude-haiku-5-5'); await claude.getByRole('button', { name: 'Speichern' }).click();
  await claude.getByText('Schlüssel gespeichert').waitFor(); assert.equal(await claude.getByLabel('API-Schlüssel').inputValue(), ''); assert.ok(!(await page.content()).includes(secret));
  assert.equal((await api('/api/local/receipt-ai/settings')).model, 'claude-haiku-5-5');
  await page.getByRole('switch').click(); await toast(page, 'Automatisches Buchen ist aus.'); assert.equal((await notes()).autoBook, false);
  const stage = page.locator('.ko-card', { hasText: 'Günstige Vorstufe' });
  await stage.getByLabel('Sicher ab').fill('30'); assert.equal(await stage.getByRole('button', { name: 'Speichern' }).isDisabled(), true);
  await stage.getByLabel('Sicher ab').fill('90'); await stage.getByLabel('Modus').selectOption('vergleich'); await stage.getByRole('button', { name: 'Speichern' }).click(); await stage.getByText('Vergleich läuft').waitFor();
  const saved = await api('/api/local/ai/vorstufe'); assert.deepEqual([saved.mode, saved.threshold, saved.hasKey], ['vergleich', 90, false]);
  for (const tab of ['regeln', 'verbrauch', 'einstellungen']) { await small.goto(server.origin + '/neu/ki?tab=' + tab); await small.locator('.ko-card').first().waitFor(); await checkLayout(small); }
  // Ein getippter Schlüssel geht auch beim Wechsel des Reiters nicht ohne Rückfrage verloren
  await small.getByLabel('API-Schlüssel', { exact: true }).fill('sk-ant-probe'); await small.getByRole('button', { name: /^Regeln/ }).tap(); await small.getByRole('button', { name: 'Weiter bearbeiten' }).tap(); assert.equal(await small.getByLabel('API-Schlüssel', { exact: true }).inputValue(), 'sk-ant-probe');
  await small.getByRole('button', { name: /^Regeln/ }).tap(); await small.getByRole('button', { name: 'Verwerfen' }).tap(); await small.waitForURL('**/neu/ki?tab=regeln');

  assert.ok(await small.locator('.segment-scroll').first().evaluate(box => box.querySelector('[aria-pressed=true]').getBoundingClientRect().right <= box.getBoundingClientRect().right + 1), 'gewählter Reiter ist ganz zu sehen');

  // Frag Klarbuch am Rechner: Kürzel, Verlauf, Quelle, Rechnungsnummer, Folgefrage, neues Gespräch
  const asked = []; let reply = { answer: sampleAnswer(number.number) }, status = 200, hold = null;
  const mock = async route => { asked.push(route.request().postDataJSON()); if (hold) await hold; await route.fulfill({ status, json: reply }).catch(() => {}); };
  await page.route('**/api/local/ask', mock); await page.goto(server.origin + '/neu/'); await page.locator('h1').first().waitFor();
  await page.keyboard.press('/'); const panel = page.locator('dialog.ask'); await panel.waitFor();
  await page.keyboard.type('Wer schuldet mir Geld?'); await page.keyboard.press('Enter'); await panel.locator('.ko-msg__big').waitFor(); await checkLayout(page);
  assert.deepEqual(asked[0], { question: 'Wer schuldet mir Geld?', history: [] });
  await panel.getByRole('button', { name: 'Wer zahlt meistens spät?' }).click(); await panel.locator('.ko-msg__big').nth(1).waitFor();
  assert.equal(asked[1].question, 'Wer zahlt meistens spät?'); assert.equal(asked[1].history[0].q, 'Wer schuldet mir Geld?'); assert.ok(!asked[1].history[0].a.includes('Quelle:')); assert.equal(await panel.locator('.ko-followups').count(), 1);
  assert.equal(await panel.getByRole('link', { name: 'In Rechnungen ansehen' }).last().getAttribute('href'), '/neu/invoices');
  await panel.getByRole('link', { name: number.number }).last().click(); await page.waitForURL('**/neu/invoices/' + number.id); assert.equal(await panel.isVisible(), true, 'am Rechner bleibt das Fenster offen');
  await page.keyboard.press('Escape'); await panel.waitFor({ state: 'detached' });
  await page.locator('.topbar').getByRole('button', { name: 'Frag Klarbuch' }).click(); assert.equal(await panel.locator('.ask-turn').count(), 2, 'Gespräch bleibt erhalten');
  let release; hold = new Promise(resolve => { release = resolve; });
  await panel.getByLabel('Deine Frage').fill('Wird abgebrochen'); await panel.getByRole('button', { name: 'Senden' }).click(); await panel.getByText('Liest deine Daten').waitFor();
  await panel.getByRole('button', { name: 'Neues Gespräch' }).click(); await panel.getByText('Was möchtest du wissen?').waitFor(); release(); hold = null; assert.equal(await panel.locator('.ask-turn').count(), 0);
  await page.mouse.click(200, 400); await panel.waitFor({ state: 'detached' });

  // Am Handy: über „Mehr“, Antwort nach dem Schließen, Quelle schließt das Blatt, Fehler mit neuem Versuch
  await small.route('**/api/local/ask', mock); await small.goto(server.origin + '/neu/ki');
  await small.locator('.bottom-bar').getByRole('button', { name: 'Mehr' }).tap(); await small.locator('dialog.sheet').getByRole('button', { name: 'Frag Klarbuch' }).tap();
  const sheet = small.locator('dialog.ask'); await sheet.waitFor(); await checkLayout(small);
  hold = new Promise(resolve => { release = resolve; }); await sheet.getByRole('button', { name: 'Wer hat noch nicht bezahlt?' }).tap(); await sheet.getByRole('button', { name: 'Schließen' }).tap(); release(); hold = null; await toast(small, 'hat geantwortet');
  await small.locator('.topbar').getByRole('button', { name: 'Frag Klarbuch' }).tap(); await checkLayout(small);
  await sheet.getByRole('link', { name: number.number }).tap(); await small.waitForURL('**/neu/invoices/' + number.id); await sheet.waitFor({ state: 'detached' });
  await small.locator('.topbar').getByRole('button', { name: 'Frag Klarbuch' }).tap();
  status = 503; reply = { error: 'Claude ist gerade ausgelastet. Bitte gleich nochmal versuchen.' };
  await sheet.getByLabel('Deine Frage').fill('Und jetzt?'); await sheet.getByRole('button', { name: 'Senden' }).tap(); await sheet.getByText('Claude ist gerade ausgelastet').waitFor();
  status = 400; reply = { error: 'Bitte zuerst den Claude-Schlüssel unter Belege → KI-Einstellungen hinterlegen.' }; await sheet.getByRole('button', { name: 'Nochmal fragen' }).tap();
  await sheet.getByRole('link', { name: 'Schlüssel eintragen' }).tap(); await small.waitForURL('**/neu/ki?tab=einstellungen'); await small.getByRole('heading', { name: 'Claude', exact: true }).waitFor();

  // Warnung in der Kopfleiste: Auch dann passt am Handy alles nebeneinander.
  const warned = await phone('ki'); await warned.route('**/api/local/status', async route => { const answer = await route.fetch(); await route.fulfill({ json: { ...await answer.json(), backupError: 'Testfehler' } }); });
  await warned.reload(); await warned.locator('.save-state-bad').waitFor(); await warned.locator('.ki-note').first().waitFor(); await checkLayout(warned);

  // Scheitert die Nebenquelle, bleibt der Bildschirm benutzbar.
  const broken = await open('start'); await broken.route('**/api/local/assist/bank-rules', route => route.fulfill({ status: 500, json: { error: 'Testfehler' } })); await broken.goto(server.origin + '/neu/ki'); await broken.locator('.ki-note').first().waitFor();
  await broken.getByRole('button', { name: /^Regeln/ }).click(); await broken.getByRole('button', { name: 'Erneut versuchen' }).waitFor();
}, { allowed: [/status of (400|500|503)/] });
