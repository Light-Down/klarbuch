// Postfächer in den Einstellungen: am Handy anlegen (mit falschem und richtigem Passwort), Marke zuordnen, Rechnung darüber verschicken, löschen.
import assert from 'node:assert/strict';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';
import { startSmtp } from '../fixtures/smtp-attrappe.mjs';

const smtp = await startSmtp(), shots = process.env.KLARBUCH_SHOTS;
try {
  await neuTest('Einstellungen: Postfächer', async ({ api, open, phone }) => {
    const shot = async (page, name) => { if (shots) await page.screenshot({ path: shots + '/' + name + '.png', fullPage: true }); };
    const toast = (page, text) => page.getByText(text).first().waitFor();
    // Marke mit passender Adresse, aber noch ohne Server.
    const { profile } = await api('/api/local/invoice-profiles', { name: 'Studio Media', from: 'info@example.com', color: '#1f4fd8', logo: '', text: 'Hallo' });

    const page = await phone('settings'); await page.getByRole('link', { name: /Postfächer/ }).click(); await page.getByText('Noch kein Postfach angelegt').waitFor(); await checkLayout(page);
    await page.getByRole('link', { name: 'Postfach anlegen' }).click(); await checkLayout(page);
    await page.getByLabel('E-Mail-Adresse').fill('info@example.com'); await page.getByLabel('SMTP-Server').fill('localhost'); await page.getByLabel('Verschlüsselung').selectOption('465');
    await page.getByLabel('Passwort oder App-Passwort').fill('falsch-im-test'); await shot(page, 'postfach-anlegen');

    smtp.behaviour.denyLogin = true; await page.getByRole('button', { name: 'Speichern und prüfen' }).click();
    await page.locator('.callout-bad', { hasText: 'Der Mailserver hat Login oder Passwort abgelehnt.' }).waitFor(); await checkLayout(page); await shot(page, 'postfach-abgelehnt');
    assert.ok(!(await page.content()).includes('falsch-im-test')); assert.equal(await page.getByLabel('Passwort oder App-Passwort').inputValue(), '');

    smtp.behaviour.denyLogin = false; await page.getByLabel('Passwort oder App-Passwort').fill('richtig-im-test'); await page.getByRole('button', { name: 'Speichern und prüfen' }).click();
    await toast(page, /SMTP-Anmeldung erfolgreich/); await page.getByText('Postfach geprüft').waitFor(); await page.getByText('Darüber sendet: Studio Media').waitFor(); await checkLayout(page); await shot(page, 'postfach-geprueft');
    assert.equal(await page.getByRole('button', { name: 'Postfach löschen' }).count(), 0, 'benutztes Postfach lässt sich nicht löschen'); assert.equal(smtp.mails.length, 0, 'Prüfen verschickt nichts');

    // Zweite Marke am Rechner auf dasselbe Postfach stellen.
    const desk = await open('settings?bereich=marken&marke=neu'); await desk.getByLabel('Name der Marke').fill('Studio Foto');
    await desk.getByLabel('Senden über').selectOption({ label: 'info@example.com' }); assert.equal(await desk.getByLabel('Absenderadresse').inputValue(), 'info@example.com'); assert.equal(await desk.getByLabel('SMTP-Server').count(), 0); await shot(desk, 'marke-postfach');
    await desk.getByRole('button', { name: 'Marke speichern' }).click(); await toast(desk, 'Marke gespeichert'); await desk.waitForURL(url => !url.search.includes('marke=neu'));
    const { profiles } = await api('/api/local/invoice-profiles'), foto = profiles.find(item => item.name === 'Studio Foto'); assert.equal(foto.passwordConfigured, true); assert.equal(foto.mailboxId, profiles.find(item => item.id === profile.id).mailboxId);
    await desk.goto(desk.url().replace(/\?.*/, '?bereich=postfaecher')); await desk.getByText('Studio Foto, Studio Media').or(desk.getByText('Studio Media, Studio Foto')).waitFor(); await checkLayout(desk); await shot(desk, 'postfaecher-liste');

    // Rechnung geht wirklich über dieses Postfach raus.
    const invoice = (await api('/api/invoices')).find(item => item.number && item.kind !== 'cancellation' && item.status !== 'cancelled');
    const preview = await api('/api/local/invoices/' + invoice.id + '/delivery/preview', { profileId: foto.id, to: 'kunde@example.org' }); assert.equal(preview.from, 'info@example.com');
    const sent = await api('/api/local/invoices/' + invoice.id + '/delivery/send', { token: preview.token, confirm: true }); assert.equal(sent.state, 'sent'); assert.match(smtp.mails[0], /From: Studio Foto <info@example\.com>/);

    // Zurück zum eigenen Zugang, danach löschen.
    for (const item of (await api('/api/local/invoice-profiles')).profiles.filter(item => item.mailboxId)) await api('/api/local/invoice-profiles', { ...item, mailboxId: '', smtp: { host: '', port: 587, user: '' } });
    await desk.reload(); await desk.getByRole('link', { name: /info@example\.com/ }).click(); await desk.getByRole('button', { name: 'Postfach löschen' }).click(); await desk.getByRole('button', { name: 'Löschen', exact: true }).click();
    await toast(desk, 'Postfach gelöscht'); assert.deepEqual((await api('/api/local/mailboxes')).mailboxes, []);
  }, { env: smtp.env, allowed: [/502/] });
} finally { await smtp.stop(); }
