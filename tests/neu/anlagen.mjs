// Anlagen: vorhandene Ausgabe zuordnen, neu erfassen, korrigieren, archivieren.
import assert from 'node:assert/strict';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

const press = (place, name) => place.getByRole('button', { name }).click();

await neuTest('Anlagen', async ({ api, open, phone }) => {
  for (const [show, name] of [
    [open, 'Rechner'],
    [phone, 'Handy'],
  ]) {
    const page = await show('report');
    await page
      .getByRole('link', { name: /^Anlagen/ })
      .last()
      .click();
    await page.getByRole('heading', { name: 'Anlagen', exact: true }).waitFor();
    await page.getByText('Noch keine Anlagen erfasst').waitFor();
    await checkLayout(page);
    const entries = (await api('/api/entries')).length;

    // Die Kamera ist schon als Anschaffung gebucht: zuordnen, ohne eine zweite Buchung anzulegen.
    await press(page, /als Anlage erfassen/);
    const cost = page.getByLabel('Anschaffungskosten inkl. USt');
    assert.equal(await cost.inputValue(), '1299,00');
    assert.ok(await cost.isDisabled());
    assert.ok(await page.getByLabel('Kaufdatum').isDisabled());
    await page.getByLabel('Betrieblicher Anteil in %').fill('0');
    await page.getByText('Bitte 1 bis 100 eingeben.').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Anlage speichern' }).isDisabled());
    await page.getByLabel('Betrieblicher Anteil in %').fill('80');
    await checkLayout(page);
    await press(page, 'Anlage speichern');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    let [asset] = await api('/api/assets');
    assert.equal(asset.cost, 129900);
    assert.equal(asset.business_percent, 80);
    assert.equal(asset.method, 'pending');
    assert.equal((await api('/api/entries')).length, entries);
    await page.getByText('Noch prüfen', { exact: true }).waitFor();
    assert.equal(await page.getByText('Anschaffungen ohne Anlage').count(), 0);
    await checkLayout(page);

    // Neue Anschaffung mit eigener Buchung.
    await page.getByRole('button', { name: 'Neue Anlage', exact: true }).click();
    await page.getByLabel('Bezeichnung').fill('Objektiv ' + name);
    await cost.fill('450,99');
    await press(page, 'Anlage speichern');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal((await api('/api/entries')).length, entries + 1);
    await page.getByText('2 Anlagen').waitFor();
    await page.getByText('1.749,99').waitFor();

    // Korrigieren braucht einen Grund.
    await page.getByRole('button', { name: asset.name + ' korrigieren' }).click();
    await page.getByLabel('Behandlung').selectOption('linear');
    assert.ok(await page.getByRole('button', { name: 'Anlage speichern' }).isDisabled());
    await page.getByLabel('Grund der Korrektur').fill('Steuerlich geprüft');
    await checkLayout(page);
    await press(page, 'Anlage speichern');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    asset = (await api('/api/assets')).find(item => item.id === asset.id);
    assert.equal(asset.method, 'linear');
    assert.equal(asset.version, 2);
    await page.getByText('Linear · 7 Jahre').waitFor();

    // Archivieren mit Grund. Die Buchungen bleiben.
    for (const left of [1, 0]) {
      await page
        .getByRole('button', { name: /archivieren$/ })
        .first()
        .click();
      await checkLayout(page);
      await page.getByLabel('Grund', { exact: true }).fill('Test');
      await press(page.getByRole('dialog'), 'Archivieren');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal((await api('/api/assets')).length, left);
    }
    assert.equal((await api('/api/entries')).length, entries + 1);
    // Aufräumen für den zweiten Durchgang: nur die Kamera soll als Anschaffung ohne Anlage übrig sein.
    const extra = (await api('/api/entries')).find(item => item.description === 'Anschaffung · Objektiv ' + name);
    await api('/api/entries/' + encodeURIComponent(extra.id), { reason: 'Test' }, 'DELETE');
    await page.context().close();
  }
});
