// Ablauf von Angeboten und Galerien im CRM, Arbeitstage nach Gerät und die Homeoffice-Tage zum Bestätigen.
import assert from 'node:assert/strict';
import { berlinDate, sha } from '../server/store/storage.ts';
import { parseDayList } from '../server/tax/home-office.ts';
import { klarbuch, request } from './fixtures/klarbuch.mjs';
import { contract, outbox, website } from './fixtures/vertraege.mjs';

// Listen aus Claude oder ChatGPT in den üblichen Schreibweisen.
const list = ['| Datum | Tätigkeit |', '| --- | --- |', '| 2026-10-03 | Fotos bearbeitet |', '- **04.10.2026**: Angebote', '1. Mo, 5.10.2026 – Website', '2026-10-06', '2026-02-30; gibt es nicht', '2099-01-01; Zukunft', '2025-12-01; zu früh', ''].join('\n');
const parsed = parseDayList(list, '2026-12-25');
assert.deepEqual(parsed.days, [
  { day: '2026-10-03', text: 'Fotos bearbeitet' }, { day: '2026-10-04', text: 'Angebote' }, { day: '2026-10-05', text: 'Website' }, { day: '2026-10-06', text: 'Laut Liste gearbeitet' },
]);
assert.deepEqual(parsed.skipped, ['| Datum | Tätigkeit |', '2026-02-30; gibt es nicht', '2099-01-01; Zukunft', '2025-12-01; zu früh']);

const site = website({ config: { leadsEnabled: true, activitiesEnabled: true, testReferences: ['MM-20260905-CCCCCCCC-V1'] } }), post = outbox(), email = 'client@example.invalid', hash = sha(email);
const { api, close, db, origin, services, settings } = klarbuch({
  name: 'home-office', origin: 'http://127.0.0.1:8787', contractSyncOptions: { ...site.options, allowTestFixture: true }, deliveryOptions: post.options,
});
settings.set('delivery/profile/fixture', { id: 'fixture', name: 'Matchmaker Frankfurt', from: 'fixture@matchmaker-frankfurt.de', color: '#216352', logo: '', text: 'Anbei die Rechnung.', invoiceDesign: 'matchmaker-v1' });
const id = letter => letter.repeat(32), event = (type, at, device = 'pc') => ({ type, at, device });
const activity = (seq, kind, letter, events, values) => ({ seq, kind, id: id(letter), contractId: null, reference: null, emailHash: null, shootingDate: null, test: false, events, ...values });
const sync = async () => { const result = await api('/api/local/crm/sync', {}); assert.equal(result.ok, true, result.error); return api('/api/local/crm'); };
const home = async () => Object.fromEntries((await api('/api/local/home-office?year=2026')).days.map(({ day, ...rest }) => [day, rest]));
const decide = (day, state) => api('/api/local/home-office/day', { day, state }), plan = () => api('/api/local/income-tax?year=2026');
try {
  // Angebot an eine bekannte Anfrage, Angebot ohne Anfrage, Testangebot.
  site.leads.push({ seq: 1, id: '1'.repeat(64), name: 'Fixture Client', email, phone: '', package: '', message: '', createdAt: '2026-08-31T10:00:00Z' });
  const offer = [event('inquiry', '2026-08-31T10:00:00Z', null), event('approved', '2026-09-01T22:30:00Z'), event('sent', '2026-09-01T22:31:00Z', 'phone')];
  site.activities.push(
    activity(1, 'offer', 'a', offer, { emailHash: hash, reference: 'MM-20260901-AAAAAAAA-V1', shootingDate: '2026-09-20' }),
    activity(2, 'offer', 'b', [event('sent', '2026-09-03T10:00:00Z', 'phone')], { emailHash: sha('andere@example.invalid'), reference: 'MM-20260903-BBBBBBBB-V1', name: 'Darf nicht', email: 'andere@example.invalid' }),
    activity(3, 'offer', 'c', [event('sent', '2026-09-04T10:00:00Z')], { test: true }),
    activity(4, 'offer', '9', [event('sent', '2026-09-05T10:00:00Z')], { reference: 'MM-20260905-CCCCCCCC-V1' }),
  );
  let crm = await sync();
  const lead = crm.projects.find(p => p.source === 'website'), other = crm.projects.find(p => p.source === 'offer');
  assert.equal(crm.projects.length, 2);
  assert.deepEqual(crm.events.filter(e => e.projectId === lead.id).map(e => [e.text, e.device]), [['Angebot freigegeben', 'pc'], ['Angebot per E-Mail verschickt', 'phone']]);
  assert.equal(other.name, 'Angebot MM-20260903-BBBBBBBB-V1');
  assert.equal(JSON.stringify(settings.list('crm/')).includes('andere@example.invalid'), false);
  assert.deepEqual(crm.shootings, []);
  // Berliner Tag statt UTC; eine Freigabe ohne Antwort ist eine offene Frage; der Wunschtermin eines offenen Angebots ist kein Arbeitstag.
  let days = await home();
  assert.deepEqual(Object.keys(days), ['2026-09-02', '2026-09-03']);
  assert.deepEqual([days['2026-09-02'].hint, days['2026-09-03'].hint], ['ask', 'ask']);

  // Name und E-Mail auf der Website gelöscht: Der Ablauf bleibt am selben Vorgang.
  await api('/api/local/crm/notes', { projectId: other.id, text: 'Angerufen' });
  await api('/api/local/crm/project', { projectId: other.id, stage: 'contacted' });
  site.activities.push(activity(5, 'offer', 'a', offer, { shootingDate: '2026-09-20' }), activity(6, 'offer', 'b', [event('sent', '2026-09-03T10:00:00Z', 'phone')]));
  crm = await sync();
  assert.equal(crm.events.filter(e => e.projectId === lead.id).length, 2);
  assert.equal(crm.projects.find(p => p.id === other.id).contactId, 'record-' + other.id);
  assert.equal(JSON.stringify(settings.list('crm/activity/')).includes(hash), false);

  // Unterschrieben: Vertrag führt das Angebot samt Notiz fort, Galerie und Shooting-Tag gehören dazu.
  const signed = contract('d', { acceptedAt: Date.parse('2026-09-05T10:00:00Z') / 1000, package: { appointment_date: '2026-09-10' } });
  site.contracts.push(signed);
  site.activities.push(
    activity(7, 'offer', 'b', [event('sent', '2026-09-03T10:00:00Z', 'phone')], { contractId: signed.id, reference: signed.reference }),
    activity(8, 'gallery', 'e', [event('gallery_created', '2026-09-12T10:00:00Z'), event('photos_exported', '2026-09-13T10:00:00Z'), event('photos_uploaded', '2026-09-14T10:00:00Z', null), event('neue_art', '2026-09-15T10:00:00Z')], { contractId: signed.id }),
  );
  crm = await sync();
  const booked = crm.projects.find(p => p.id === other.id);
  assert.equal(crm.projects.length, 2);
  assert.deepEqual([booked.name, booked.stage, crm.contracts[0].projectId, crm.notes[0].projectId], [signed.customer.name, 'booked', other.id, other.id]);
  assert.deepEqual(crm.shootings, [{ projectId: other.id, day: '2026-09-10', contract: true }]);
  assert.deepEqual(crm.events.filter(e => e.projectId === other.id).map(e => e.type).sort(), ['gallery_created', 'photos_exported', 'photos_uploaded', 'sent']);
  days = await home();
  assert.deepEqual(Object.keys(days), ['2026-09-02', '2026-09-03', '2026-09-10', '2026-09-12', '2026-09-13', '2026-09-14']);
  assert.equal(days['2026-09-14'].hint, 'suggest');
  assert.equal(days['2026-09-10'].reasons[0].text, 'Shooting mit Backup danach: ' + signed.customer.name);

  // Freigabe am Handy: zu Hause schlägt den Tag vor, unterwegs nicht. Die Antwort gilt auch für den Versand danach.
  const approval = (seq, letter, day, place) => activity(seq, 'offer', letter, [{ ...event('approved', day + 'T10:00:00Z', 'phone'), place }, event('sent', day + 'T10:01:00Z', 'phone')]);
  site.activities.push(approval(9, 'f', '2026-09-21', 'home'), approval(10, '1', '2026-09-22', 'away'));
  await sync();
  days = await home();
  assert.deepEqual([days['2026-09-21'].hint, days['2026-09-22'].hint], ['suggest', 'none']);
  assert.deepEqual(days['2026-09-22'].reasons.map(r => r.place), ['away', 'away']);

  // Rechnung zum Vertrag storniert, keine neue da: kein Shooting-Tag mehr.
  const { invoiceId } = crm.contracts[0], status = value => db.prepare('UPDATE invoices SET status=? WHERE id=?').run(value, invoiceId);
  status('cancelled');
  assert.deepEqual((await api('/api/local/crm')).shootings, []);
  status('draft');

  // Ohne gespeicherte Steuerplanung wartet der bestätigte Tag und wird beim ersten Speichern übernommen.
  await decide('2026-09-10', 'yes');
  assert.equal(settings.get('income-tax/2026'), null);
  let { input } = await plan();
  assert.deepEqual([input.homeOfficeDates, input.homeOfficeDays], [['2026-09-10'], 1]);
  await api('/api/local/income-tax?year=2026', input);
  // Mit Planung: eintragen, ablehnen, wieder öffnen. Zweimal dasselbe ändert nichts.
  await decide('2026-09-12', 'yes');
  await decide('2026-09-12', 'yes');
  await decide('2026-09-13', 'no');
  ({ input } = await plan());
  assert.deepEqual([input.homeOfficeDates, input.homeOfficeDays, input.version], [['2026-09-10', '2026-09-12'], 2, 2]);
  await decide('2026-09-10', 'open');
  days = await home();
  assert.deepEqual(['2026-09-10', '2026-09-12', '2026-09-13'].map(day => days[day].state), ['open', 'yes', 'no']);
  await assert.rejects(decide('2027-12-31', 'yes'));
  // Anzahl ohne einzelne Tage: Gezählt wird wie in der Steuerplanung, ein bestätigter Tag bekommt nur sein Datum.
  await api('/api/local/income-tax?year=2026', { ...(await plan()).input, homeOfficeDays: 5 });
  await decide('2026-09-10', 'yes');
  assert.equal((await api('/api/local/home-office?year=2026')).counted, 5);

  // Eingelesene Liste: nur Vorschlag, zweimal einlesen verdoppelt nichts.
  for (let i = 0; i < 2; i++) assert.equal((await api('/api/local/home-office/list', { text: '2026-09-03; Fotos bearbeitet' })).days, 1);
  days = await home();
  assert.deepEqual([days['2026-09-03'].state, days['2026-09-03'].hint, days['2026-09-03'].reasons.length], ['open', 'suggest', 2]);

  // Gerät: Nur bewusste Änderungen zählen, ohne Angabe nichts, je Tag und Art nur der erste Zeitpunkt.
  const work = (path, device) => services.recordWork(request(origin + path, {}, { headers: device ? { 'X-Klarbuch-Geraet': device } : {} })), key = 'worklog/' + berlinDate();
  work('/api/entries'); work('/api/local/refresh', 'pc'); work('/api/local/receipt-ai/settings', 'pc'); work('/api/local/invoice-preview', 'pc');
  assert.equal(settings.get(key), null);
  work('/api/local/crm/notes', 'phone');
  const first = settings.get(key);
  work('/api/local/crm/notes', 'phone');
  assert.deepEqual(settings.get(key), first);
  const { days: now } = await api('/api/local/home-office?year=' + berlinDate().slice(0, 4)), current = () => now.find(item => item.day === berlinDate());
  assert.deepEqual([current().hint, current().reasons], ['none', [{ text: 'Kunden im CRM bearbeitet', device: 'phone', place: null }]]);
  // Ein Fehler beim Vermerken lässt die Änderung selbst nicht scheitern.
  db.exec("CREATE TRIGGER gesperrt BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'gesperrt'); END");
  work('/api/local/bank/book', 'pc');
  db.exec('DROP TRIGGER gesperrt');
  work('/api/entries/1', 'pc');
  assert.deepEqual(Object.keys(settings.get(key)), ['phone', 'pc']);
  console.log('PASS: Ablauf im CRM und Homeoffice-Tage');
} finally { close(); }
