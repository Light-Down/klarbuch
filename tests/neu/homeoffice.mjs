// Homeoffice-Tage durchgehen: bestätigen, ablehnen, Liste einlesen. Dazu Verlauf in der Kundenakte und das Gerät.
import assert from 'node:assert/strict';
import { date, today } from '../../web/src/lib/format.ts';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

await neuTest('Homeoffice-Tage', async ({ api, open, phone }) => {
  const year = today().slice(0, 4), lead = await api('/api/local/crm/leads', { name: 'Mia Muster', email: 'mia@example.com', phone: '', package: '', message: '', source: 'phone' });
  const day = year + '-01-01', states = async () => Object.fromEntries((await api('/api/local/home-office?year=' + year)).days.map(item => [item.day, item.state]));

  // Notiz am Handy: nur ein Handy-Tag. Danach am Rechner: ein Vorschlag.
  const mobile = await phone('crm/customers?id=' + lead.id, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
  await mobile.getByLabel('Neue Notiz').fill('Am Handy notiert'); await mobile.getByRole('button', { name: 'Notiz speichern' }).click(); await mobile.getByText('Notiz gespeichert.').waitFor();
  await mobile.goto(mobile.url().replace(/crm.*/, 'homeoffice?zeige=phone')); await mobile.getByText('Kunden im CRM bearbeitet (am Handy)').waitFor(); await checkLayout(mobile);
  const page = await open('crm/customers?id=' + lead.id);
  await page.getByLabel('Neue Notiz').fill('Am Rechner notiert'); await page.getByRole('button', { name: 'Notiz speichern' }).click(); await page.getByText('Notiz gespeichert.').waitFor();

  // Liste einlesen: unlesbare Zeilen bleiben zum Verbessern stehen, eingelesene sind nur Vorschläge.
  await page.goto(page.url().replace(/crm.*/, 'homeoffice')); await page.getByText('Kunden im CRM bearbeitet (am Rechner)').waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: 'Liste einlesen' }).click();
  await page.getByLabel('Liste', { exact: true }).fill(date(day) + ' – Fotos bearbeitet\nohne Datum'); await page.getByRole('button', { name: 'Einlesen', exact: true }).click();
  await page.getByText('1 Zeile hat keinen gültigen Tag').waitFor(); assert.equal(await page.getByLabel('Liste', { exact: true }).inputValue(), 'ohne Datum');
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  assert.equal((await states())[day], 'open');

  // Bestätigen zählt in der Steuerplanung, zurücknehmen auch.
  const row = page.locator('.home-days > li', { hasText: 'Fotos bearbeitet' });
  await row.getByRole('button', { name: 'Zu Hause gearbeitet' }).click(); await row.waitFor({ state: 'detached' });
  assert.deepEqual((await api('/api/local/income-tax?year=' + year)).input.homeOfficeDates, [day]);
  await page.getByRole('button', { name: 'Eingetragen 1' }).click(); await row.getByRole('button', { name: 'Wieder austragen' }).click(); await row.waitFor({ state: 'detached' });
  assert.equal((await states())[day], 'open');
  await page.getByRole('button', { name: /^Offen/ }).click(); await row.getByRole('button', { name: 'Nicht' }).click(); await row.waitFor({ state: 'detached' });
  assert.equal((await states())[day], 'no');
});
