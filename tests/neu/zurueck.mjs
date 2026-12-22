// Zurück-Taste und kurze Wege am Handy: Dialoge, Blatt „Mehr“, Frag Klarbuch und Einzelansichten schließen, bevor die
// Seite verlassen wird. Außerdem: Meldungen mit Knopf bleiben antippbar, wenn ein Dialog offen ist.
import assert from 'node:assert/strict';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

await neuTest('Zurück-Taste, Blatt „Mehr“ und Wege mit zwei Tipps', async ({ phone, open }) => {
  const page = await phone('receipts'), bar = page.getByRole('navigation', { name: 'Hauptbereiche' }), where = () => page.evaluate(() => location.pathname.slice(5) + location.search);
  const dialog = name => page.getByRole('dialog', { name }), quiet = () => page.waitForTimeout(80), at = async path => { await page.waitForFunction(path => location.pathname.slice(5) + location.search === path, path); await quiet(); };
  const back = async () => { await page.evaluate(() => history.back()); await quiet(); };
  await page.getByRole('heading', { name: 'Belege', level: 1 }).waitFor();
  await bar.getByRole('link', { name: 'Rechnungen' }).tap(); await at('invoices');

  // Blatt „Mehr“: Zurück schließt es, die Seite bleibt.
  await bar.getByRole('button', { name: 'Mehr' }).tap(); await dialog('Mehr').waitFor(); await checkLayout(page);
  await back(); await dialog('Mehr').waitFor({ state: 'detached' }); assert.equal(await where(), 'invoices');
  // Alle Bildschirme stehen in der Leiste oder im Blatt.
  await bar.getByRole('button', { name: 'Mehr' }).tap();
  const names = [...await bar.getByRole('link').allInnerTexts(), ...await dialog('Mehr').getByRole('link').allInnerTexts()].join('|');
  for (const name of ['Übersicht', 'Rechnungen', 'Buchungen', 'Belege', 'Jahresübersicht', 'Monatsbericht', 'Steuern', 'Bankkonto', 'KI', 'Leads', 'Kunden', 'Verträge', 'Überblick', 'Abos', 'Planung', 'Umsätze', 'Einstellungen', 'Historie', 'Anlagen', 'Anleitung', 'Neue Rechnung']) assert.ok(names.includes(name), name + ' fehlt');

  // Zwei Tipps bis „Neue Buchung“. Ohne Eingaben schließt Zurück sofort, danach geht es zur Seite davor.
  await dialog('Mehr').getByRole('link', { name: 'Neue Buchung' }).tap(); await dialog(/Ausgabe|Buchung/).waitFor(); await quiet();
  await back(); await page.locator('dialog[open]').waitFor({ state: 'detached' }); await at('entries');
  await back(); await at('invoices'); await back(); await at('receipts');

  // Mit Eingaben wird gefragt. Zurück in der Frage heißt: weiter bearbeiten.
  await bar.getByRole('button', { name: 'Mehr' }).tap(); await dialog('Mehr').getByRole('link', { name: 'Neue Buchung' }).tap();
  await page.getByLabel('Beschreibung').fill('Speicherkarten');
  await back(); await dialog('Eingaben verwerfen?').waitFor(); await back(); await dialog('Eingaben verwerfen?').waitFor({ state: 'detached' });
  assert.equal(await page.getByLabel('Beschreibung').inputValue(), 'Speicherkarten');
  await back(); await dialog('Eingaben verwerfen?').getByRole('button', { name: 'Verwerfen' }).tap(); await page.locator('dialog[open]').waitFor({ state: 'detached' }); await at('entries');
  await back(); await at('receipts');

  // Einzelansicht einer Buchung liegt in der Adresse: öffnen, mit dem Kreuz schließen, Zurück führt nicht wieder hinein.
  await page.goto(new URL('/neu/entries?jahr=alle', page.url()).href); await page.locator('.entry-row').first().tap(); await page.locator('dialog[open]').waitFor(); assert.match(await where(), /id=/);
  await page.getByRole('button', { name: 'Schließen' }).tap(); await at('entries?jahr=alle');
  await page.locator('.entry-row').first().tap(); await page.locator('dialog[open]').waitFor(); await quiet(); await back(); await at('entries?jahr=alle'); assert.equal(await page.locator('dialog[open]').count(), 0);
  // Neu laden bei offenem Dialog: Er ist wieder da und lässt sich genauso schließen.
  await page.locator('.entry-row').first().tap(); await page.locator('dialog[open]').waitFor(); await quiet(); await page.reload(); await page.locator('dialog[open]').waitFor(); await quiet();
  await back(); await at('entries?jahr=alle');

  // Kundenakte und Rechnung: Zurück führt zur Liste.
  await page.goto(new URL('/neu/crm/customers', page.url()).href); await page.locator('.crm-list .row').first().tap(); await page.waitForURL(/id=/); await quiet(); await back(); await at('crm/customers');
  await page.goto(new URL('/neu/invoices?jahr=alle', page.url()).href); await page.locator('.inv-rows a').first().tap(); await page.waitForURL(/invoices\/.+/); await quiet(); await back(); await at('invoices?jahr=alle');

  // Frag Klarbuch aus dem Blatt „Mehr“, Beleg scannen aus der Leiste.
  await bar.getByRole('button', { name: 'Mehr' }).tap(); await dialog('Mehr').getByRole('button', { name: 'Frag Klarbuch' }).tap(); await dialog('Frag Klarbuch').waitFor(); await quiet();
  await back(); await dialog('Frag Klarbuch').waitFor({ state: 'detached' }); await at('invoices?jahr=alle');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bar.getByRole('button', { name: 'Beleg scannen' }).tap()]); assert.ok(chooser);
  await bar.getByRole('button', { name: 'Mehr' }).tap(); await Promise.all([page.waitForEvent('filechooser'), dialog('Mehr').getByRole('button', { name: 'Beleg scannen' }).tap()]);
  await dialog('Mehr').waitFor({ state: 'detached' });

  // Neue Rechnung mit Eingaben: Zurück fragt erst, „Verwerfen“ führt zur Seite davor.
  await bar.getByRole('button', { name: 'Mehr' }).tap(); await dialog('Mehr').getByRole('link', { name: 'Neue Rechnung' }).tap(); await at('invoices/new');
  await page.getByLabel('Empfänger oder Unternehmen').fill('Erika Beispiel');
  await back(); await dialog('Eingaben verwerfen?').getByRole('button', { name: 'Weiter bearbeiten' }).tap(); await at('invoices/new');
  await back(); await dialog('Eingaben verwerfen?').getByRole('button', { name: 'Verwerfen' }).tap(); await at('invoices?jahr=alle');

  // Am Rechner gehört die Zurück-Taste bei offenem „Frag Klarbuch“ der Seite, Dialoge schließen auch dort.
  const desk = await open('entries?jahr=alle'); await desk.locator('.entry-row').first().click(); await desk.locator('dialog[open]').waitFor(); await desk.waitForTimeout(80);
  await desk.evaluate(() => history.back()); await desk.locator('dialog[open]').waitFor({ state: 'detached' }); assert.equal(new URL(desk.url()).search, '?jahr=alle');
});
