// Kundenbereich im Server: Anfragen und Verträge von der Website, Vorgänge, Notizen, Vertragskopie, Zahlungsbestätigung.
import assert from 'node:assert/strict';
import { berlinDate, sha } from '../server/store/storage.ts';
import { klarbuch } from './fixtures/klarbuch.mjs';
import { contract as signed, outbox, pdf, website } from './fixtures/vertraege.mjs';

const date = berlinDate(), post = outbox(), { mails } = post, from = 'fixture@matchmaker-frankfurt.de', smtp = { host: 'smtp.example.invalid', port: 465, user: 'fixture' };
const lead = {
  seq: 1, id: '1'.repeat(64), name: 'Fixture Client', email: 'client@example.invalid', phone: '123', package: 'Essential Match',
  message: 'Erstes Shooting', createdAt: '2026-10-01T10:00:00Z',
};
const contract = signed('a', {
  acceptedAt: Date.parse('2026-10-02T10:00:00Z') / 1000, package: { name: lead.package, price_cents: 40000, appointment_date: date, deposit_required: false },
  customer: { name: lead.name, street: 'Testweg 2', postal_code: '60311', city: 'Frankfurt', country: 'Deutschland', email: lead.email },
});
const site = website({ config: { leadsEnabled: true } });
site.leads.push(lead);
site.contracts.push(contract);
post.vault.values.set('fixture', JSON.stringify({ password: 'fixture', context: sha(JSON.stringify([from, smtp.host, smtp.port, smtp.user])) }));
const { api, close, settings } = klarbuch({
  name: 'crm', origin: 'http://127.0.0.1:8787', contractSyncOptions: { ...site.options, allowTestFixture: true }, deliveryOptions: post.options,
});
settings.set('delivery/profile/fixture', { id: 'fixture', name: 'Matchmaker Frankfurt', from, color: '#216352', invoiceDesign: 'matchmaker-v1', logo: '', text: 'Anbei die Rechnung.', smtp });
settings.set('sender', { sender: 'Fixture Sender', address: 'Testweg 1', taxId: 'TEST', iban: 'TEST', email: from });
const crm = (route = '', body) => api('/api/local/crm' + route, body), isPdf = bytes => assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
const pay = (invoice, amount, idempotencyKey) => api('/api/invoices/' + invoice.id + '/pay', { date, amount, idempotencyKey });
try {
  // Ohne Netz kommt nichts an, danach alles genau einmal.
  site.offline = true;
  assert.equal((await crm('/sync', {})).ok, false);
  assert.equal((await crm()).projects.length, 0);
  site.offline = false;
  await crm('/sync', {});
  await crm('/sync', {});
  let state = await crm();
  const [project] = state.projects, [first] = state.invoices;
  assert.equal(state.projects.length, 1);
  assert.equal(project.stage, 'booked');
  assert.equal(state.contracts[0].projectId, project.id);
  assert.equal(first.projectId, project.id);
  assert.equal(first.number, null);
  assert.deepEqual(await crm('/contracts/' + contract.id + '/pdf'), pdf);

  // Zweite Anfrage derselben Person: eigener Vorgang, gleicher Kontakt.
  site.leads.push({ ...lead, seq: 2, id: '2'.repeat(64), message: 'Zweites Shooting', createdAt: '2026-10-03T10:00:00Z' });
  await crm('/sync', {});
  state = await crm();
  assert.equal(state.projects.length, 2);
  assert.equal(new Set(state.projects.map(item => item.contactId)).size, 1);
  const second = state.projects.find(item => item.message === 'Zweites Shooting');
  assert.equal(second.stage, 'new');
  await crm('/project', { projectId: second.id, stage: 'contacted', nextDate: date, nextStep: 'Antworten' });
  await crm('/notes', { projectId: second.id, text: 'Termin klären' });
  state = await crm();
  assert.equal(state.notes[0].text, 'Termin klären');
  assert.equal(state.projects.find(item => item.id === second.id).nextStep, 'Antworten');

  // Vertragskopie: Vorschau verschickt nichts, dieselbe Vorschau geht nur einmal raus.
  const mail = { profileId: 'fixture', to: lead.email, subject: 'Vertragskopie', text: 'Hier ist deine Kopie.' };
  const { token } = await crm('/contracts/' + contract.id + '/preview', mail);
  assert.equal(mails.length, 0);
  assert.equal((await crm('/send', { token, confirm: true })).state, 'sent');
  await crm('/send', { token, confirm: true });
  assert.equal(mails.length, 1);
  assert.ok(mails[0].raw.toString().includes('Vertrag-' + contract.reference + '.pdf'));

  // Rechnung und Zahlungsbestätigung: erst nach vollständiger Zahlung, nicht mehr nach einer Erstattung.
  const { sourceContractId, sourceContractNumber, ...base } = JSON.parse((await api('/api/invoices')).find(item => item.id === first.id).data);
  const create = (kind, values) => api('/api/invoices', { kind, data: { ...base, crmProjectId: second.id, ...values } });
  const draft = await create('final');
  assert.equal((await crm()).invoices.find(item => item.id === draft.id).projectId, second.id);
  const local = '/api/local/invoices/' + first.id, unpaid = /vollständiger Zahlung/, issued = await api('/api/invoices/' + first.id + '/issue', {});
  const preview = documentKind => api(local + '/delivery/preview', { ...mail, mode: 'pdf-email', documentKind });
  await assert.rejects(api(local + '/payment-confirmation'), unpaid);
  await pay(first, 25000, 'fixture-partial');
  await assert.rejects(preview('receipt'), unpaid);
  await pay(first, 15000, 'fixture-remainder');
  isPdf(await api(local + '/payment-confirmation'));
  const both = await preview('invoice-receipt');
  assert.equal(both.attachment, issued.number + '.pdf, Zahlungsbestaetigung-' + issued.number + '.pdf');
  assert.equal((await api(local + '/delivery/send', { token: both.token, confirm: true })).state, 'sent');
  assert.equal(mails[1].raw.toString().match(/Content-Type: application\/pdf/g).length, 2);
  const confirmed = await preview('receipt');
  await api('/api/invoices/' + first.id + '/refund', { date, amount: 1000, idempotencyKey: 'fixture-refund' });
  await assert.rejects(api(local + '/delivery/send', { token: confirmed.token, confirm: true }), unpaid);
  assert.equal(mails.length, 2);

  // Schlussrechnung mit Anzahlung: beide Zahlungen zählen.
  const advance = await create('advance', { items: [{ description: 'Anzahlung', price: 12000, quantity: 1, unit: 'Paket' }] });
  await api('/api/invoices/' + advance.id + '/issue', {});
  await pay(advance, 12000, 'fixture-advance');
  const final = await api('/api/invoices', { kind: 'final', data: { ...JSON.parse(draft.data), advanceIds: [advance.id] } });
  await api('/api/invoices/' + final.id + '/issue', {});
  await pay(final, 28000, 'fixture-final-advance');
  isPdf(await api('/api/local/invoices/' + final.id + '/payment-confirmation'));
  assert.equal((await crm()).invoices.find(item => item.id === final.id).paidAmount, 40000);

  contract.withdrawn = true;
  await crm('/sync', {});
  assert.equal((await crm()).contracts[0].withdrawn, true);
  await assert.rejects(crm('/contracts/' + contract.id + '/preview', mail), /widerrufen/);
  console.log('PASS crm');
} finally {
  close();
}
