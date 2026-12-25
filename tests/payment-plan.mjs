// Zahlungsplan und Termine: Aufteilen auf den Cent, Teilrechnungen ganz oder gar nicht, Hinweise erst am Tag selbst,
// nachgetragene Anzahlung mit späterer Schlussrechnung.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { addMonths, moveTo, planParts, splitTotal } from '../server/invoices/plan.ts';
import { invoiceTodos, bills } from '../web/src/screens/overview/figures.ts';
import { active, buildItems, can, nextStep, planOf, todos, upcoming } from '../web/src/screens/invoices/logic.ts';
import { formData, invoiceData, klarbuch } from './fixtures/klarbuch.mjs';
import { day, invoicing, item, sender } from './fixtures/rechnungen.mjs';

// ---------- Rechnen ----------
assert.deepEqual(splitTotal(50000, 3), [16700, 16700, 16600]);
assert.deepEqual(splitTotal(100, 3), [34, 33, 33]);
assert.deepEqual(splitTotal(49999, 2), [25000, 24999]);
for (let total = 12; total < 200000; total += 997) for (const count of [2, 3, 4, 6, 12]) {
  const parts = splitTotal(total, count);
  assert.equal(parts.reduce((sum, part) => sum + part, 0), total);
  assert.ok(Math.min(...parts) > 0 && Math.max(...parts) - Math.min(...parts) <= 100);
}
assert.deepEqual([0, 1, 2, 11, 13].map(n => addMonths('2027-01-31', n)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-12-31', '2028-02-29']);
assert.deepEqual(moveTo({ date: '2027-01-01', dueDate: '2027-01-15' }, '2027-03-28'), { date: '2027-03-28', dueDate: '2027-04-11' }, 'auch über die Zeitumstellung');
const longest = planParts({ date: day, dueDate: day, items: [item('x'.repeat(300), 50000)] }, 3, 'plan');
assert.ok(longest.every(part => part.items[0].description.length <= 300));

const book = klarbuch({ name: 'plan' }), { store } = book, { api, local, draft, issue, pay } = invoicing(() => book);
const parsed = row => JSON.parse(row.data), next = Number(day.slice(0, 4)) + 1, first = next + '-01-01', wedding = next + '-05-22';
const rows = () => api('invoices'), seen = async at => {
  const all = await rows(), items = active(buildItems(all, at));
  return { todo: todos(items).map(todo => todo.item.row.id), later: upcoming(items).map(entry => entry.row.id), overview: invoiceTodos(bills(all, at), at).rest.length };
};
try {
  await api('sender', sender);
  // ---------- Zahlungsplan ----------
  const order = invoiceData({ customer: 'Firma Muster', date: first, serviceDate: first, dueDate: first.slice(0, 8) + '15', items: [item('Betreuung', 50000)] }), id = randomUUID();
  const parts = await api('invoices/plan', { id, count: 3, data: order });
  assert.deepEqual(parts.map(row => [row.total, row.kind, row.number, parsed(row).date, parsed(row).dueDate]), [
    [16700, 'standard', null, next + '-01-01', next + '-01-15'], [16700, 'standard', null, next + '-02-01', next + '-02-15'], [16600, 'standard', null, next + '-03-01', next + '-03-15'],
  ]);
  assert.match(parsed(parts[1]).items[0].description, /^Teilrechnung 2 von 3 \(insgesamt 500,00\s€\): Betreuung$/);
  assert.equal(store.read().audit_events.filter(event => event.action === 'create_draft').length, 3);
  await assert.rejects(() => api('invoices/plan', { id, count: 3, data: order }), /schon gespeichert/);
  for (const [change, message] of [[{ count: 1 }, /2 bis 12/], [{ count: 2.5 }, /2 bis 12/], [{ data: { ...order, items: [item('Klein', 2)] } }, /zu klein/], [{ data: { ...order, date: next + '-11-01', dueDate: next + '-11-15' } }, /Folgejahres/]])
    await assert.rejects(() => api('invoices/plan', { id: randomUUID(), count: 3, data: order, ...change }), message);
  assert.equal((await rows()).length, 3, 'ein abgelehnter Plan hinterlässt nichts');
  const crm = await local('crm');
  assert.equal(new Set(crm.invoices.map(invoice => invoice.projectId)).size, 1, 'alle Teile in einem Vorgang');

  // Vor dem Tag ruhig, am Tag genau eine Aufgabe.
  const ids = parts.map(row => row.id);
  assert.deepEqual(await seen(day), { todo: [], later: ids, overview: 0 });
  assert.deepEqual(await seen(next + '-02-01'), { todo: ids.slice(0, 2), later: ids.slice(2), overview: 1 });
  const planned = buildItems(await rows(), day)[0];
  assert.deepEqual([planned.state, planned.group, can(planned).issue, can(planned).draft, nextStep(planned).step], ['planned', 'draft', false, true, null]);
  await assert.rejects(() => api(`invoices/${ids[0]}/issue`, {}), /künftigem Datum/);

  // Bearbeiten behält den Plan. Zu spät ausgestellt gilt das heutige Datum mit voller Frist.
  const late = parsed(parts[0]), saved = await api('invoices', { id: ids[0], kind: 'standard', data: { ...late, date: addMonths(day, -1), dueDate: moveTo(late, addMonths(day, -1)).dueDate } });
  assert.equal(parsed(saved).plan.index, 1);
  const issued = await api(`invoices/${ids[0]}/issue`, {});
  assert.deepEqual([parsed(issued).date, parsed(issued).dueDate], [day, moveTo(late, day).dueDate]);
  await pay(ids[0], 16700);
  const all = buildItems(await rows(), day), plan = planOf(all, all.find(entry => entry.row.id === ids[1]));
  assert.deepEqual([plan.parts.map(part => part.row.id), plan.total, plan.paid], [ids, 50000, 16700]);
  // Storniert und ersetzt zählt nur der Ersatz.
  await api(`invoices/${ids[0]}/refund`, { date: day, amount: 16700, idempotencyKey: randomUUID() });
  await api(`invoices/${ids[0]}/cancel`, { date: day, reason: 'Anschrift falsch' });
  const replacement = await api(`invoices/${ids[0]}/replacement`, {}), again = buildItems(await rows(), day);
  assert.deepEqual(planOf(again, again.find(entry => entry.row.id === ids[1])).parts.map(part => part.row.id), [replacement.id, ids[1], ids[2]]);
  for (const row of [replacement, ...parts.slice(1)]) await local(`invoices/${row.id}/delete-draft`, { version: row.version });

  // ---------- Anzahlung aus Klarbuch: Schlussrechnung erst am Termin ----------
  const basis = { items: [item('Hochzeitsreportage', 100000)], mode: 'euro', value: 25000 };
  const content = invoiceData({ customer: 'Mia Muster', serviceDate: wedding, items: [item('Anzahlung', 25000)], advanceBasis: basis });
  const deposit = await issue(content, 'advance');
  await pay(deposit.id, 25000);
  assert.deepEqual(await seen(day), { todo: [], later: [deposit.id], overview: 0 });
  assert.deepEqual(await seen(wedding), { todo: [deposit.id], later: [], overview: 1 });
  const early = await local(`invoices/${deposit.id}/final-draft`, {});
  assert.deepEqual([parsed(early.draft).date, parsed(early.draft).dueDate], [wedding, next + '-06-05'], 'früh vorbereitet, für den Termin geplant');
  assert.deepEqual(await seen(day), { todo: [], later: [early.draft.id], overview: 0 });

  // ---------- Anzahlung von außerhalb nachtragen ----------
  await api('entries', formData({ date: day, description: 'Anzahlung Überweisung', type: 'income', amount: '300', category: 'Dienstleistungen', classification: 'operating', turnover: '1' }));
  const entry = store.read().entries.find(row => row.amount === 30000);
  const old = { ...invoiceData({ customer: 'Ida Muster', serviceDate: wedding, items: [item('Anzahlung: Hochzeit', 30000)] }), address: 'Alte Straße 9\n60311 Frankfurt', advanceBasis: { items: [item('Hochzeit', 120000)], mode: 'euro', value: 30000 } };
  const take = changes => local('historical-invoices', { kind: 'advance', data: old, number: 'ALT-1', paymentDate: day, reference: 'ALT-1', evidence: 'Kontoauszug', entryId: entry.id, kleinunternehmer: true, confirmed: true, idempotencyKey: randomUUID(), ...changes });
  await assert.rejects(() => take({ kind: 'standard' }), /Leistungsdatum/, 'nur eine Anzahlung darf einen künftigen Termin haben');
  await assert.rejects(() => take({ data: { ...old, advanceBasis: undefined } }), /ganzen Auftrags/);
  await assert.rejects(() => take({ data: { ...old, advanceBasis: { ...old.advanceBasis, value: 20000 } } }), /Anzahlungsbetrag/);
  const before = store.read().entries.length, taken = await take({});
  assert.deepEqual([taken.kind, taken.status, taken.payments[0].entry_id, store.read().entries.length], ['advance', 'paid', entry.id, before], 'keine zweite Einnahme');
  assert.ok((await seen(day)).later.includes(taken.id));
  assert.ok((await seen(wedding)).todo.includes(taken.id));
  const [mine] = buildItems([taken], wedding);
  assert.deepEqual([nextStep(mine).step, can(mine).send, can(mine).cancel], ['final', false, false]);
  const { draft: final } = await local(`invoices/${taken.id}/final-draft`, {});
  assert.deepEqual([final.total, final.remaining, parsed(final).historical, parsed(final).address], [120000, 90000, undefined, sender.address], 'Rest nach Abzug, mit heutiger Anschrift');
  const done = await api('invoices', { id: final.id, version: final.version, kind: 'final', data: { ...parsed(final), date: day, dueDate: day } });
  assert.equal((await api(`invoices/${done.id}/issue`, {})).remaining, 90000);
  await assert.rejects(() => draft({ ...parsed(final), sourceAdvanceId: undefined, advanceIds: [taken.id] }, 'final'), /schon in einer anderen/);
  console.log('PASS: Zahlungsplan, Termine und nachgetragene Anzahlung.');
} finally { book.close(); }
