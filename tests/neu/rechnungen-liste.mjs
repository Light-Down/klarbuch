// Rechnungen in der neuen Oberfläche: Liste, Einzelansicht, Ausstellen, Zahlungen, Storno, Papierkorb, Schlussrechnung und
// Nachtrag, am Rechner und am Handy. Jedes Ergebnis wird über die API geprüft, die Summen gegen die alte Ansicht.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

registerHooks({ resolve(name, context, next) { try { return next(name, context); } catch (error) { if (name.startsWith('.')) return next(name + '.ts', context); throw error; } } });
const { buildItems, can, giroCode, nextStep, paymentEffect, search, todos, totals } = await import('../../web/src/screens/invoices/logic.ts');
const { qrCode } = await import('../../web/src/screens/invoices/qr.ts');

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()), year = today.slice(0, 4);
const ago = n => { const day = new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10); return day < year + '-01-01' ? year + '-01-01' : day; };

// ---------- Regeln ohne Browser ----------
{
  const row = (id, extra = {}, data = {}) => ({ id, number: 'RE-' + id, kind: 'standard', status: 'open', total: 10000, parent_id: null, paid_date: null, created: '', version: 1, payments: [], paid_amount: 0, direct_paid: 0, remaining: 10000, ...extra, data: JSON.stringify({ customer: 'Kunde ' + id, date: '2026-05-01', serviceDate: '2026-05-01', dueDate: '2026-05-15', items: [], ...data }) });
  const items = buildItems([
    row('1'), row('2', { status: 'partial', paid_amount: 3333, direct_paid: 3333, remaining: 6667 }, { dueDate: '2026-06-30' }),
    row('3', { kind: 'advance', status: 'paid', paid_amount: 10000, direct_paid: 10000, remaining: 0 }),
    row('4', { kind: 'advance', status: 'paid', paid_amount: 10000, direct_paid: 10000, remaining: 0 }),
    row('5', { kind: 'final', total: 30000, paid_amount: 10000, remaining: 20000 }, { advanceIds: ['4'], dueDate: '2026-07-01' }),
    row('6', { status: 'cancelled', paid_amount: 2500, direct_paid: 2500, remaining: 7500 }), row('7', { kind: 'cancellation', status: 'issued', total: -10000, parent_id: '6', remaining: 0, paid_amount: 2500, direct_paid: 2500 }),
    row('8', { number: null, status: 'draft' }), row('9', { status: 'paid', paid_amount: 10000, direct_paid: 10000, remaining: 0 }, { historical: { reference: 'x', evidence: 'y' } })
  ], '2026-06-01'), at = id => items.find(item => item.row.id === id);
  assert.deepEqual(items.map(item => item.state), ['overdue', 'partial', 'paid', 'paid', 'open', 'cancelled', 'cancelled', 'draft', 'paid']);
  assert.deepEqual(totals(items), { open: 36667, openCount: 3, overdue: 10000, overdueCount: 1, received: 35833, billed: 80000, percent: 45 });
  assert.deepEqual(todos(items).map(({ type, item }) => type + item.row.id), ['late1', 'draft8', 'final3']);
  assert.equal(at('4').sub, 'Schlussrechnung RE-5'); assert.equal(at('5').sub, '100,00\u00a0€ erhalten · Mit Anzahlung RE-4 verrechnet');
  assert.deepEqual(['1', '3', '5', '6', '7', '8', '9'].map(id => nextStep(at(id), true).step), ['pay', 'final', 'pay', 'refund', null, 'issue', null]);
  assert.equal(nextStep(at('2'), false).step, 'send', 'ausgestellt, aber noch nicht verschickt');
  assert.deepEqual(Object.entries(can(at('9'))).filter(([, yes]) => yes), [], 'Nachgetragene Rechnungen bleiben unangetastet'); assert.equal(can(at('6')).refund, true); assert.equal(can(at('6')).pay, false);
  assert.deepEqual(search(items, 'open', 're-2').map(item => item.row.id), ['2']);
  assert.deepEqual(paymentEffect(at('2').row, 'pay', 6667), { text: 'Damit ist die Rechnung vollständig bezahlt.', wrong: false });
  assert.equal(paymentEffect(at('2').row, 'pay', 6668).wrong, true); assert.equal(paymentEffect(at('2').row, 'refund', 3334).wrong, true); assert.equal(paymentEffect(at('2').row, 'pay', null), null);
}
{
  const text = giroCode({ name: 'Erika Beispiel', iban: 'DE89 3704 0044 0532 0130 00', cent: 36005, reference: 'RE-2026-0002' });
  assert.equal(text, 'BCD\n002\n1\nSCT\n\nErika Beispiel\nDE89370400440532013000\nEUR360.05\n\n\nRE-2026-0002');
  assert.equal(giroCode({ name: 'Erika', iban: '', cent: 100, reference: '' }), null);
  // Größe und Suchmuster; mit einem echten Lesegerät wurden alle Größen beim Bauen gegengeprüft.
  const grid = qrCode(text); assert.equal(grid.length, 37); assert.deepEqual(grid[0].slice(0, 8), [true, true, true, true, true, true, true, false]);
  const hash = grid.map(line => line.map(Number).join('')).join('\n'); assert.equal(hash, qrCode(text).map(line => line.map(Number).join('')).join('\n')); assert.throws(() => qrCode('x'.repeat(400)), /zu lang/);
}

const data = (customer, day, price, extra = {}) => ({ sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '000/000/00000', iban: 'DE89370400440532013000', email: 'erika@example.com', customer, customerAddress: 'Beispielallee 2\n12345 Musterstadt', customerEmail: 'kunde@example.com', date: day, serviceDate: day, dueDate: today, note: '', items: [{ description: 'Hochzeitsreportage', quantity: 1, unit: 'Pauschale', price }], advanceIds: [], ...extra });

await neuTest('Rechnungen: Liste, Einzelansicht, Zahlungen, Storno, Nachtrag', async ({ server, api, open, phone }) => {
  const issue = async (kind, content) => { const draft = await api('/api/invoices', { kind, data: content }); return api('/api/invoices/' + draft.id + '/issue', {}); };
  const advance = await issue('advance', data('Clara Beispiel', ago(20), 30000));
  await api('/api/invoices/' + advance.id + '/pay', { date: ago(18), amount: 30000, idempotencyKey: 'test-anzahlung-1' });
  const settled = await issue('advance', data('Lena Muster', ago(20), 15055));
  await api('/api/invoices/' + settled.id + '/pay', { date: ago(18), amount: 15055, idempotencyKey: 'test-anzahlung-2' });
  await issue('final', data('Lena Muster', ago(3), 60110, { advanceIds: [settled.id] }));
  const all = () => api('/api/invoices'), find = async name => (await all()).filter(row => JSON.parse(row.data).customer === name);
  const money = text => Math.round(Number(text.replace(/[^\d,-]/g, '').replace(',', '.')) * 100);

  // ---------- Summen: neu gleich alt ----------
  const page = await open('invoices'), old = await open('gibt-es-nicht');
  await old.goto(server.origin + '/#seite=invoices'); await old.locator('.iv2-kpis .ko-kpi').first().waitFor();
  await page.locator('.inv-table').waitFor();
  const values = async (target, selector) => { const texts = await target.locator(selector).allTextContents(); return texts.map(money); };
  const newSums = await values(page, '.kpi-row .ko-kpi__value');
  assert.deepEqual(newSums, await values(old, '.iv2-kpis .ko-kpi__value'), 'Offen, Überfällig und Erhalten wie in der alten Ansicht'); assert.ok(newSums.every(cent => cent > 0));
  assert.deepEqual((await page.locator('.inv-tools .ko-count').allTextContents()), await old.locator('.iv2-seg .ko-count').allTextContents(), 'Filter zählen gleich');
  assert.deepEqual((await page.locator('.inv-table tbody td:first-child').allTextContents()).sort(), (await old.locator('.iv2-table tbody td:first-child').allTextContents()).sort());
  await old.context().close(); await checkLayout(page);

  // ---------- Filter und Suche stehen in der Adresse ----------
  await page.getByRole('button', { name: /^Bezahlt/ }).click(); assert.match(page.url(), /zustand=paid/);
  await page.getByRole('searchbox').fill('thea'); assert.equal(await page.locator('.inv-table tbody tr').count(), 1); await page.reload(); await page.locator('.inv-table tbody tr').first().waitFor(); assert.equal(await page.locator('.inv-table tbody tr').count(), 1);
  await page.getByRole('searchbox').fill('gibt es nicht'); await page.getByRole('button', { name: 'Filter zurücksetzen' }).click(); assert.equal(await page.locator('.inv-table tbody tr').count(), (await all()).length);

  // ---------- Doppelter Druck bucht eine Zahlung nur einmal ----------
  let row = page.locator('.inv-table tr', { hasText: 'Jonas Beispiel' }); await row.getByRole('button', { name: 'Zahlung erfassen' }).click();
  let dialog = page.getByRole('dialog', { name: 'Zahlung erfassen' }); await dialog.getByText('Damit ist die Rechnung vollständig bezahlt.').waitFor();
  assert.equal(await dialog.getByLabel('Betrag', { exact: true }).inputValue(), '360,00');
  await dialog.getByLabel('Betrag', { exact: true }).fill('400'); await dialog.getByText('40,00 € mehr als offen').waitFor(); assert.equal(await dialog.getByRole('button', { name: 'Zahlung speichern' }).isDisabled(), true);
  await dialog.getByLabel('Betrag', { exact: true }).fill('100,10'); await dialog.getByText('Danach sind noch 259,90 € offen').waitFor(); await checkLayout(page);
  await dialog.getByRole('button', { name: 'Zahlung speichern' }).evaluate(button => { button.click(); button.click(); });
  await page.getByText('Zahlung als Einnahme gespeichert.').waitFor();
  let [jonas] = await find('Jonas Beispiel'); assert.equal(jonas.payments.length, 2); assert.equal(jonas.remaining, 25990); assert.equal(jonas.status, 'partial');
  const bookings = async number => (await api('/api/entries')).filter(entry => !entry.archived && entry.description.includes(number));
  assert.deepEqual((await bookings(jonas.number)).map(entry => entry.amount).sort(), [10010, 12000]);

  // ---------- Antwort geht verloren: derselbe Druck noch einmal bucht nicht doppelt ----------
  row = page.locator('.inv-table tr', { hasText: 'Jonas Beispiel' }); await row.getByRole('button', { name: 'Zahlung erfassen' }).click();
  let lost = 0; await page.route('**/pay', async route => { if (lost++) return route.continue(); await route.fetch(); await route.abort(); });
  await dialog.getByRole('button', { name: 'Zahlung speichern' }).click(); await dialog.getByRole('alert').waitFor(); assert.match(await dialog.getByRole('alert').textContent(), /nicht erreichbar/);
  await dialog.getByRole('button', { name: 'Zahlung speichern' }).click(); await dialog.waitFor({ state: 'detached' }); await page.unroute('**/pay');
  [jonas] = await find('Jonas Beispiel'); assert.equal(jonas.payments.length, 3); assert.equal(jonas.status, 'paid'); assert.equal(jonas.remaining, 0);

  // ---------- Einzelansicht: falsche Zahlung stornieren, dann Rückzahlung ----------
  await page.locator('.inv-table').getByRole('link', { name: 'Jonas Beispiel' }).click(); await page.getByRole('heading', { name: 'Jonas Beispiel' }).waitFor(); await checkLayout(page);
  await page.getByRole('button', { name: 'Falsch erfasst? Stornieren' }).last().click(); dialog = page.getByRole('dialog', { name: 'Fehlerhafte Zahlung stornieren' });
  assert.equal(await dialog.getByRole('button', { name: 'Erfassung stornieren' }).isDisabled(), true); await dialog.getByLabel('Grund').fill('Falsche Rechnung gewählt'); await dialog.getByRole('button', { name: 'Erfassung stornieren' }).click(); await dialog.waitFor({ state: 'detached' });
  [jonas] = await find('Jonas Beispiel'); assert.equal(jonas.payments.length, 2); assert.equal((await bookings(jonas.number)).length, 2, 'die Buchung ist mit storniert');
  await page.getByRole('button', { name: 'Rückzahlung erfassen' }).click(); dialog = page.getByRole('dialog', { name: 'Tatsächliche Rückzahlung erfassen' }); await dialog.getByLabel('Zurückgezahlter Betrag').fill('20'); await dialog.getByRole('button', { name: 'Rückzahlung speichern' }).click(); await page.getByText('Rückzahlung dokumentiert.').waitFor();
  const paidBefore = jonas.direct_paid; [jonas] = await find('Jonas Beispiel'); assert.equal(jonas.direct_paid, paidBefore - 2000); assert.equal((await bookings(jonas.number)).find(entry => entry.type === 'expense').amount, 2000);

  // ---------- Stornieren, Ersatzentwurf ----------
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click(); await checkLayout(page); await page.getByRole('menuitem', { name: 'Stornieren oder korrigieren' }).click();
  dialog = page.getByRole('dialog', { name: 'Rechnung stornieren' }); await dialog.getByLabel('Grund').fill('Falsche Anschrift'); await dialog.getByRole('button', { name: 'Rechnung stornieren' }).click(); await dialog.waitFor({ state: 'detached' });
  await page.getByText('Noch beim Kunden auszugleichen').first().waitFor();
  const both = await find('Jonas Beispiel'), cancellation = both.find(entry => entry.kind === 'cancellation'); jonas = both.find(entry => entry.kind === 'standard');
  assert.equal(jonas.status, 'cancelled'); assert.equal(cancellation.total, -48000); assert.equal(JSON.parse(cancellation.data).correctionReason, 'Falsche Anschrift');
  await page.getByRole('link', { name: cancellation.number }).click(); await page.getByText('Sie hebt die Rechnung ' + jonas.number + ' auf.').waitFor(); await checkLayout(page); await page.goBack();
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click(); await page.getByRole('menuitem', { name: 'Ersatzentwurf erstellen' }).click(); await page.waitForURL(/\/edit$/);
  const replacement = (await find('Jonas Beispiel')).find(entry => !entry.number); assert.equal(replacement.parent_id, jonas.id); assert.ok(page.url().includes(replacement.id));

  // ---------- Schlussrechnung aus einer Anzahlung ohne Auftragsgrundlage: Übergabe an den Editor ----------
  await page.goto(server.origin + '/neu/invoices/' + advance.id); await page.getByText('Die Schlussrechnung fehlt noch.').waitFor(); await page.getByRole('button', { name: 'Schlussrechnung vorbereiten' }).click();
  await page.waitForURL(url => url.pathname.endsWith('/invoices/new') && url.searchParams.get('kind') === 'final' && url.searchParams.get('advance') === advance.id);

  // ---------- Handy: Entwurf löschen, wiederherstellen, ausstellen, Rückfrage abbrechen ----------
  const small = await phone('invoices'); await small.locator('.inv-rows').waitFor(); await checkLayout(small); assert.equal(await small.locator('.inv-table').count(), 0);
  await small.locator('.inv-rows a', { hasText: 'Nele Beispiel' }).click(); await small.getByRole('heading', { name: 'Nele Beispiel' }).waitFor(); await small.getByText('Noch ein Entwurf').waitFor(); await checkLayout(small);
  await small.getByRole('button', { name: 'Weitere Aktionen' }).click(); await checkLayout(small); await small.getByRole('menuitem', { name: 'Entwurf löschen' }).click(); await small.getByRole('button', { name: 'Entwurf löschen' }).click(); await small.locator('.inv-rows').waitFor();
  assert.ok(JSON.parse((await find('Nele Beispiel'))[0].data).draftDeletedAt); assert.equal(await small.locator('.inv-rows', { hasText: 'Nele Beispiel' }).count(), 0);
  await small.locator('.page-head').getByRole('button', { name: 'Weitere Aktionen' }).click(); await small.getByRole('menuitem', { name: 'Gelöschte Entwürfe' }).click(); await checkLayout(small); await small.getByRole('button', { name: 'Wiederherstellen' }).click(); await small.getByText('Der Papierkorb ist leer').waitFor(); await small.getByRole('button', { name: 'Schließen', exact: true }).last().click();
  await small.locator('.inv-rows a', { hasText: 'Nele Beispiel' }).click(); await small.getByRole('button', { name: 'Ausstellen' }).click(); await small.getByText('Es wird noch keine Einnahme gebucht und nichts verschickt.').waitFor(); await checkLayout(small);
  await small.getByRole('button', { name: 'Abbrechen' }).click(); assert.equal((await find('Nele Beispiel'))[0].number, null);
  await small.getByRole('button', { name: 'Ausstellen' }).click(); await small.getByRole('dialog').getByRole('button', { name: 'Ausstellen' }).evaluate(button => { button.click(); button.click(); });
  await small.getByText('Noch nicht verschickt').waitFor(); const [nele] = await find('Nele Beispiel'); assert.match(nele.number, /^RE-/); assert.equal(nele.status, 'open'); assert.equal((await bookings(nele.number)).length, 0);

  // ---------- Dokumente, QR-Code, Zahlungslink ----------
  const pdf = await fetch(server.origin + '/invoice/' + nele.id), electronic = await fetch(server.origin + '/api/local/invoices/' + nele.id + '/e-invoice');
  assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.ok(Buffer.from(await electronic.arrayBuffer()).includes('factur-x.xml'), 'E-Rechnung mit eingebetteten Daten');
  assert.equal(await small.getByRole('link', { name: 'E-Rechnung (ZUGFeRD)' }).getAttribute('href'), '/api/local/invoices/' + nele.id + '/e-invoice');
  await small.getByRole('button', { name: 'Zahlungslink und QR-Code' }).click(); await small.getByRole('img', { name: 'QR-Code für die Überweisung' }).waitFor(); await checkLayout(small);
  await small.getByRole('button', { name: 'Zahlungslink', exact: true }).click(); await small.getByRole('link', { name: 'Stripe einrichten' }).waitFor(); await small.getByRole('button', { name: 'Schließen', exact: true }).last().click();
  // Stripe selbst ist hier nur vorgespielt; der echte Weg wird in tests/invoice-delivery.mjs geprüft.
  let link = null, created = 0; await small.route('**/payment-link', route => { if (route.request().method() === 'POST') { created++; link = { url: 'https://buy.stripe.com/test_beispiel', amount: 19900 }; return route.fulfill({ json: link }); } return route.fulfill({ json: { configured: true, link } }); });
  await small.waitForFunction(() => !document.querySelector('dialog[open]') && !history.state?.layer); await small.reload(); await small.getByRole('button', { name: 'Zahlungslink und QR-Code' }).click(); await small.getByRole('button', { name: 'Zahlungslink', exact: true }).click();
  await small.getByRole('button', { name: 'Zahlungslink erstellen' }).evaluate(button => { button.click(); button.click(); }); await small.getByRole('img', { name: 'QR-Code mit dem Zahlungslink' }).waitFor(); assert.equal(created, 1); await checkLayout(small); await small.context().close();

  // ---------- Alte Rechnung nachtragen ----------
  await page.goto(server.origin + '/neu/invoices'); await page.locator('.page-head').getByRole('button', { name: 'Weitere Aktionen' }).click(); await page.getByRole('menuitem', { name: 'Alte Rechnung nachtragen' }).click();
  dialog = page.getByRole('dialog', { name: 'Bezahlte Rechnung nachtragen' }); const income = (await api('/api/entries')).find(entry => entry.description === 'Mini-Shooting');
  for (const [name, value] of [['Ursprüngliche Rechnungsnummer', 'ALT-7'], ['Ursprüngliches Rechnungsdatum', income.date], ['Tatsächliches Leistungsdatum', income.date], ['Kunde / Unternehmen', 'Ida Muster'], ['Empfängeranschrift', 'Altweg 3\n12345 Musterstadt'], ['Ursprüngliche Leistung', 'Mini-Shooting'], ['Verwendungszweck der Überweisung', 'ALT-7'], ['Grundlage / Zahlungsnachweis', 'Kontoauszug']]) await dialog.getByRole('textbox', { name }).or(dialog.locator('input[type=date]').and(dialog.getByLabel(name))).first().fill(value);
  await dialog.getByLabel('Zahlung in Klarbuch').selectOption(income.id); assert.equal(await dialog.getByLabel('Vollständig bezahlter Rechnungsbetrag').inputValue(), '150,00'); assert.equal(await dialog.getByLabel('Tatsächliches Zahlungsdatum').inputValue(), income.date);
  await dialog.getByRole('button', { name: 'PDF-Vorschau prüfen' }).click(); await dialog.getByText('umsatzsteuerfrei war.').last().waitFor(); await checkLayout(page);
  await dialog.getByLabel(/gemäß § 19/).check(); await dialog.getByRole('button', { name: 'PDF-Vorschau prüfen' }).click(); await dialog.getByTitle('Rekonstruktions-PDF Vorschau').waitFor(); assert.equal((await find('Ida Muster')).length, 0, 'die Vorschau speichert nichts');
  await dialog.getByRole('button', { name: 'Nachtragung speichern' }).click(); await page.getByText('Gekennzeichnete Rekonstruktion.').waitFor();
  const [ida] = await find('Ida Muster'); assert.equal(ida.total, 15000); assert.equal(ida.payments[0].entry_id, income.id); assert.equal((await api('/api/entries')).filter(entry => entry.amount === 15000 && entry.type === 'income').length, 1, 'keine zweite Einnahme');

  // ---------- Verständliche Fehler ----------
  await page.goto(server.origin + '/neu/invoices/gibt-es-nicht'); await page.getByText('Rechnung nicht gefunden').waitFor();
  await page.route('**/api/invoices', route => route.fulfill({ status: 500, json: { error: 'Datenbank nicht erreichbar.' } })); await page.goto(server.origin + '/neu/invoices'); await page.getByRole('button', { name: 'Erneut versuchen' }).waitFor(); await page.unroute('**/api/invoices'); await page.getByRole('button', { name: 'Erneut versuchen' }).click(); await page.locator('.inv-table').waitFor();
// Die Vorschau der Rekonstruktion läuft absichtlich ohne Skripte.
}, { allowed: [/about:srcdoc/, /ERR_FAILED/, /status of 500/] });
