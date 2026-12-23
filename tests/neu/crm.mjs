// CRM der neuen Oberfläche: Beträge wie in der alten Ansicht, Leads, Kundenakte, Verträge, am Rechner und am Handy.
import assert from 'node:assert/strict';
import { customers, internationalPhone, initials, isDue, leadGroups, overdueDays, replies, totals } from '../../web/src/screens/crm/crm.ts';
import { contractId, seedCrm } from '../fixtures/crm-sample.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Regeln ohne Browser
for (const [phone, result] of [['0151 0000000', '491510000000'], ['+49 (0)69 0000000', '49690000000'], ['0049 69 0000000', '49690000000'], ['+43 1 000000', '431000000'], ['keine', null], ['123', null]]) assert.equal(internationalPhone(phone), result, phone);
for (const [name, letters] of [['Gundula Muster', 'GM'], ['Anna & Ben Probe', 'AB'], ['Anna und Ben', 'AB'], ['', '?']]) assert.equal(initials(name), letters);
assert.deepEqual(replies({ name: 'Lina Muster', email: 'a@example.com', phone: '0151 0000000', source: 'phone' }).map(reply => reply.channel), ['phone', 'email', 'whatsapp']);
const row = { id: '1', projectId: 'p', number: 'R1', kind: 'standard', status: 'open', amount: 1000, remaining: 400, paidAmount: 600, directPaid: 600, dueDate: '2026-03-28', historical: false };
assert.equal(overdueDays(row, '2026-03-30'), 2); assert.equal(overdueDays(row, '2026-03-28'), 0); assert.equal(overdueDays({ ...row, status: 'cancelled' }, '2026-03-30'), 0);
assert.deepEqual(totals([row, { ...row, status: 'cancelled' }, { ...row, number: null, status: 'draft' }, { ...row, kind: 'cancellation', amount: -1000, remaining: 0 }]), { billed: 1000, open: 400, paid: 600 });
assert.equal(isDue({ stage: 'archived', nextDate: '2026-01-01' }, '2026-02-01'), false);
assert.deepEqual(leadGroups([{ stage: 'new' }, { stage: 'booked' }, { stage: 'contacted', nextDate: '2026-01-01' }], '2026-02-01').map(group => group.title), ['Wiedervorlage fällig', 'Neu', 'Laufend']);

const plain = text => text.replace(/\s+/g, ' ').trim();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const euro = cent => plain(new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cent / 100));

await neuTest('CRM: Leads, Kundenakte, Verträge', async ({ server, api, open, phone }) => {
  const seeded = await seedCrm(server), crm = () => api('/api/local/crm'), project = async id => (await crm()).projects.find(item => item.id === id);

  // Beträge je Kunde: alte Ansicht und neue Regeln stimmen auf den Cent überein.
  const old = await open(''); await old.goto(server.origin + '/alt#seite=crm/customers'); await old.locator('.ko-contact').first().waitFor();
  const before = Object.fromEntries(await old.locator('.ko-contact').evaluateAll(cards => cards.map(card => [card.querySelector('.ko-contact__name').textContent, [...card.querySelectorAll('.ko-contact__stats strong')].map(value => value.textContent.replace(/\s+/g, ' ').trim())])));
  const after = Object.fromEntries(customers(await crm(), today()).map(customer => [customer.name, [euro(customer.billed), euro(customer.open), String(customer.projects.length)]]));
  assert.deepEqual(after, before); assert.ok(Object.keys(after).length >= 9); await old.close();

  // Lead anlegen: doppeltes Absenden legt nur einen an, Eingaben gehen nicht still verloren.
  const page = await open('crm/leads'); await page.getByRole('heading', { name: 'Neu 3' }).waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: 'Neuer Lead' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Nora Neu'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await page.getByRole('textbox', { name: 'E-Mail' }).fill('nora@example.com'); await page.getByLabel('Quelle').selectOption('phone'); await page.getByLabel('Anfrage').fill('Erste Zeile\nzweite Zeile');
  await page.getByRole('button', { name: 'Lead speichern' }).evaluate(button => { button.click(); button.click(); });
  await page.getByText('Lead gespeichert.').waitFor(); await page.getByRole('link', { name: /Nora Neu/ }).first().waitFor();
  const noras = (await crm()).projects.filter(item => item.name === 'Nora Neu'); assert.equal(noras.length, 1); assert.equal(noras[0].source, 'phone');

  // Suche und Filter stehen in der Adresse und bleiben beim Zurückgehen erhalten.
  await page.getByLabel('Leads suchen').fill('ben'); await page.getByRole('link', { name: /Nora Neu/ }).first().waitFor({ state: 'detached' });
  assert.match(page.url(), /q=ben/); await page.getByRole('link', { name: /Ben Probe/ }).click();
  await page.getByRole('heading', { name: 'Ben Probe', level: 1 }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Anrufen' }).getAttribute('href'), 'tel:+49690000000');
  await page.getByText('Möchte lieber draußen').waitFor(); await page.getByRole('link', { name: 'Alle Leads' }).click();
  assert.equal(await page.getByLabel('Leads suchen').inputValue(), 'ben');
  await page.getByRole('button', { name: 'Suche leeren' }).click(); await page.getByRole('button', { name: /^Abgeschlossen/ }).click();
  await page.getByRole('link', { name: /Ida Fertig/ }).waitFor(); assert.match(page.url(), /status=completed/);

  // Akte: Status, Wiedervorlage, Notiz, Schutz vor Verlust, Erledigt.
  await page.goto(server.origin + '/neu/crm/leads?id=' + seeded.ben.id);
  await page.getByLabel('Nächster Schritt', { exact: true }).last().fill('Preise schicken'); await page.getByRole('link', { name: 'Alle Leads' }).click();
  await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await page.getByLabel('Status', { exact: true }).selectOption('booked'); await page.getByRole('button', { name: 'Speichern', exact: true }).click(); await page.getByText('Vorgang gespeichert.').waitFor();
  let ben = await project(seeded.ben.id); assert.equal(ben.stage, 'booked'); assert.equal(ben.nextStep, 'Preise schicken'); assert.ok(ben.nextDate);
  await page.getByLabel('Neue Notiz').fill('Hat zugesagt.'); await page.getByRole('button', { name: 'Notiz speichern' }).click(); await page.getByText('Notiz gespeichert.').waitFor();
  assert.equal(await page.getByLabel('Neue Notiz').inputValue(), '');
  // Ein anderes Fenster setzt den Status: Nur das hier geänderte Feld wird gespeichert.
  await api('/api/local/crm/project', { projectId: ben.id, stage: 'contacted', nextDate: ben.nextDate, nextStep: ben.nextStep });
  await page.getByLabel('Nächster Schritt', { exact: true }).last().fill('Angebot schicken'); await page.getByRole('button', { name: 'Speichern', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.ko-select, select')?.value === 'contacted' || [...document.querySelectorAll('select')].some(field => field.value === 'contacted'));
  assert.deepEqual([(await project(ben.id)).stage, (await project(ben.id)).nextStep], ['contacted', 'Angebot schicken']);
  await api('/api/local/crm/project', { projectId: ben.id, stage: 'booked', nextDate: ben.nextDate, nextStep: 'Preise schicken' }); await page.reload(); await page.getByText('Preise schicken').first().waitFor();
  // Schlägt „Erledigt“ fehl, legt der zweite Versuch die Notiz nicht noch einmal an.
  await page.route('**/crm/project', route => route.fulfill({ status: 503, json: { error: 'Gerade nicht möglich.' } }));
  await page.getByRole('button', { name: 'Erledigt', exact: true }).click(); await page.getByText('Gerade nicht möglich.').waitFor(); await page.unroute('**/crm/project');
  await page.getByRole('button', { name: 'Erledigt', exact: true }).click(); await page.getByText('Erledigt. Die Wiedervorlage ist weg.').waitFor(); await page.getByText('Erledigt: Preise schicken').waitFor(); assert.equal(await page.getByText('Erledigt: Preise schicken').count(), 1);
  ben = await project(seeded.ben.id); assert.equal(ben.nextStep, ''); assert.equal(ben.nextDate, ''); assert.equal(ben.stage, 'booked');
  await page.getByRole('button', { name: 'Anlegen' }).click(); await checkLayout(page); await page.getByRole('menuitem', { name: 'Anzahlung' }).click();
  await page.waitForURL(url => url.pathname === '/neu/invoices/new' && url.searchParams.get('customer') === seeded.ben.id && url.searchParams.get('kind') === 'advance');

  // Bestehende Rechnung zuordnen.
  await page.goto(server.origin + '/neu/crm/customers?id=' + seeded.ben.id); await page.getByRole('button', { name: 'Anlegen' }).click(); await page.getByRole('menuitem', { name: 'Bestehende zuordnen' }).click();
  const nele = (await crm()).invoices.find(invoice => invoice.amount === 1990000 || invoice.amount === 19900 && !invoice.number);
  await page.getByLabel('Rechnung', { exact: true }).selectOption(nele.id); await page.getByRole('button', { name: 'Zuordnen', exact: true }).click(); await page.getByText('Rechnung zugeordnet.').waitFor();
  assert.equal((await crm()).invoices.find(invoice => invoice.id === nele.id).projectId, seeded.ben.id);

  // Überfälliger Kunde: Filter, Erinnerung öffnet den Versand.
  await page.goto(server.origin + '/neu/crm/customers'); await page.getByRole('button', { name: /^Überfällig/ }).click(); await checkLayout(page);
  await page.getByRole('link', { name: /Mara Mustermann/ }).click(); await page.getByRole('button', { name: 'Erinnerung senden' }).click(); await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('dialog[open]') && !history.state?.layer);

  // Bezahlte Anzahlung: Schlussrechnung entsteht genau einmal und öffnet sich im Editor.
  await page.goto(server.origin + '/neu/crm/customers?id=contract-' + contractId('a'));
  await page.getByRole('button', { name: 'Schlussrechnung anlegen' }).evaluate(button => { button.click(); button.click(); }); await page.waitForURL(/\/neu\/invoices\/[^/]+\/edit$/);
  const finals = (await api('/api/invoices')).filter(invoice => invoice.kind === 'final'); assert.equal(finals.length, 1); assert.equal(finals[0].total, 40000);

  // Verträge: Filter, Zuordnung zur Anfrage, PDF, Widerruf.
  await page.goto(server.origin + '/neu/crm/contracts'); await page.getByRole('button', { name: /Tom Muster/ }).waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: /^Zuordnen/ }).click(); await page.getByRole('button', { name: /Tom Muster/ }).click(); await page.waitForURL(/id=c{32}/); await checkLayout(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Zuordnen' }).click(); await page.getByText('Vertrag zugeordnet.').waitFor();
  let state = await crm(); const tom = state.projects.find(item => item.id === state.contracts.find(contract => contract.id === contractId('c')).projectId); assert.equal(tom.source, 'whatsapp'); assert.equal(tom.stage, 'booked');
  const href = await page.getByRole('link', { name: 'PDF öffnen' }).getAttribute('href'); assert.equal((await fetch(server.origin + href)).headers.get('content-type'), 'application/pdf');
  await page.goto(server.origin + '/neu/crm/contracts?id=' + contractId('d')); await page.getByText('Der Rechnungsentwurf liegt im Papierkorb.').waitFor(); assert.equal(await page.getByRole('button', { name: 'Kopie senden' }).count(), 0);

  // Vertragskopie: ohne Postfach ein Hinweis, mit Postfach Vorschau und genau ein Versand (Versand hier nachgestellt).
  await page.goto(server.origin + '/neu/crm/contracts?id=' + contractId('b')); await page.getByRole('button', { name: 'Kopie senden' }).click(); await page.getByText('Zum Versenden fehlt noch').waitFor();
  const sent = []; let answer = { state: 'sent' };
  await page.route('**/api/local/invoice-profiles', route => route.fulfill({ json: { profiles: [{ id: 'fixture', from: 'studio@example.com', invoiceDesign: 'matchmaker-v1', passwordConfigured: true }, { id: 'x', from: 'andere@example.com', passwordConfigured: true }] } }));
  await page.route('**/api/local/crm/contracts/*/preview', route => { const mail = route.request().postDataJSON(); return route.fulfill({ json: { token: 'probe', bcc: 'info@example.com', from: 'studio@example.com', attachment: 'Vertrag.pdf', ...mail } }); });
  await page.route('**/api/local/crm/send', async route => { sent.push(route.request().postDataJSON()); await new Promise(resolve => setTimeout(resolve, 200)); await route.fulfill({ json: answer }); });
  const copy = async () => {
    await page.reload(); await page.getByRole('button', { name: 'Kopie senden' }).click(); await page.getByLabel('Absender').locator('option', { hasText: 'studio@example.com' }).waitFor({ state: 'attached' }); assert.equal(await page.getByLabel('Absender').locator('option').count(), 1); assert.equal(await page.getByLabel('Empfänger').inputValue(), 'ole@example.com');
    await page.getByRole('button', { name: 'Vorschau öffnen' }).click(); await page.getByRole('button', { name: 'Jetzt senden' }).evaluate(button => { button.click(); button.click(); });
  };
  await copy(); await page.getByText('Vertragskopie ist verschickt.').waitFor(); assert.deepEqual(sent, [{ token: 'probe', confirm: true }]);
  await page.goto(server.origin + '/neu/crm/contracts?id=' + contractId('b')); answer = { state: 'unknown' }; await copy(); await page.getByText('Versand nicht bestätigt').waitFor(); assert.equal(await page.getByRole('button', { name: 'Jetzt senden' }).count(), 0);

  // Abgleich mit der Website: Stand, Fehler und Knopf (läuft in der Testumgebung nicht, deshalb nachgestellt).
  state = await crm(); let syncs = 0;
  await page.route('**/api/local/crm', route => route.fulfill({ json: { ...state, sync: { enabled: true, leadsEnabled: true, running: false, error: 'Website derzeit nicht erreichbar.', lastSync: new Date().toISOString() } } }));
  await page.route('**/api/local/crm/sync', route => { syncs++; return route.fulfill({ json: { ok: true, imported: 0 } }); });
  await page.goto(server.origin + '/neu/crm/leads'); await page.getByText('Website derzeit nicht erreichbar.').waitFor(); await page.getByText('Website abgeglichen heute um').waitFor();
  await page.getByRole('button', { name: 'Jetzt abgleichen' }).click(); await page.getByText('Alles ist aktuell').waitFor(); assert.equal(syncs, 1);

  // Handy: antippbar antworten, danach auf Wunsch „In Kontakt“; nichts ragt über den Rand.
  const small = await phone('crm/leads'); const reply = small.getByRole('link', { name: 'Paula Beispiel antworten: E-Mail' }); await reply.waitFor(); await checkLayout(small);
  assert.match(await reply.getAttribute('href'), /^mailto:paula@example\.com\?subject=Deine%20Anfrage/);
  await small.evaluate(() => addEventListener('click', event => { if (event.target.closest('a[href^="mailto:"]')) event.preventDefault(); }));
  await reply.tap(); await small.getByRole('button', { name: 'Ja, beantwortet' }).tap(); await small.getByText('Status ist jetzt „In Kontakt“.').waitFor();
  assert.equal((await crm()).projects.find(item => item.name === 'Paula Beispiel').stage, 'contacted');
  await small.goto(server.origin + '/neu/crm/leads?id=' + seeded.lina.id); await small.getByText('2 Vorgänge').waitFor(); await checkLayout(small);
  assert.equal(await small.getByRole('link', { name: 'WhatsApp', exact: true }).getAttribute('href').then(value => value.startsWith('https://wa.me/491510000000?')), true);
  await small.getByRole('button', { name: 'CRM' }).count(); await small.getByRole('link', { name: 'Alle Leads' }).tap(); await small.getByRole('link', { name: 'Kunden', exact: true }).tap(); await small.getByRole('link', { name: /Mara Mustermann/ }).waitFor(); await checkLayout(small);
  await small.getByRole('link', { name: 'Verträge', exact: true }).tap(); await small.getByRole('button', { name: /Ole Muster/ }).tap(); await small.getByRole('dialog').waitFor(); await checkLayout(small);
  await small.goto(server.origin + '/neu/crm/customers?id=gibt-es-nicht'); await small.getByText('Diese Akte gibt es nicht mehr.').waitFor();
}, { allowed: [/status of 503/] });
