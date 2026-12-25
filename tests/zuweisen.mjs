// Belege zuweisen: mehrere Rechnungen eines Anbieters auf einmal, zu Buchungen, die es schon gibt. Ohne Netz, mit
// nachgebauter KI-Antwort und erfundenen Belegen. Regeln: server/receipts/batch.ts.
import assert from 'node:assert/strict';
import { fileNameFor, titleOf } from '../server/receipts/batch.ts';
import { addDays } from '../server/bank/shared.ts';
import { berlinDate } from '../server/store/storage.ts';
import { entryForm, formData, klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const today = berlinDate(), base = '/api/local/receipt-ai', calls = [], answers = new Map();
const extractorFactory = () => async input => { calls.push(input); return { result: answers.get(input.fileName), model: 'claude-haiku-5-5', usage: {} }; };
const { api, send, services, db, close } = klarbuch({
  name: 'zuweisen', financeOptions: { apiKey: async () => null }, receiptAiOptions: { vault: memoryVault({ anthropic: 'sk-ant-test' }), extractorFactory },
});
services.structure('2026');
const bill = values => ({
  is_receipt: true, direction: 'expense', document_type: 'Rechnung', vendor: 'Beispielfunk', invoice_number: '', invoice_date: '2026-05-08', currency: 'EUR', gross_total: 10,
  net_total: 0, vat_total: 0, vat_rate: 19, description: 'Beispielfunk Mobilfunk', category: 'Büro & Telefon', business_share: 20, share_reason: '', confidence: 'hoch', paid_from_balance: false, payment_notice: false, hints: '', ...values,
});
let n = 0;
async function upload(name, answer, { batch = true, bytes } = {}) {
  answers.set(name, answer);
  const file = new File([bytes ?? '%PDF-1.4 ' + ++n], name, { type: 'application/pdf' });
  return (await api(base + '/upload', formData(batch ? { batch: 1 } : {}, file))).id;
}
const book = async (date, description, values = {}) => (await api('/api/entries', entryForm({ date, description, amount: '2.00', category: 'Büro & Telefon', note: 'Brutto 10,00 €, davon 20 % geschäftlich', ...values }))).id;
const view = async ids => { await services.receiptAi.settled(); return (await api(base + '/batch' + (ids ? '?ids=' + ids.join(',') : ''))).items; };
const entry = async id => (await api('/api/entries')).find(item => item.id === id);
const confirm = (items, rename = true) => api(base + '/batch', { rename, items: items.map(({ id, version, choice }) => ({ id, version, choice })) });

try {
  assert.equal(titleOf({ vendor: 'Beispielfunk GmbH', description: 'Beispielfunk Mobilfunk Mai 2026' }), 'Beispielfunk Mobilfunk Mai 2026');
  assert.equal(titleOf({ vendor: 'Beispielfunk', description: 'Mobilfunk Mai 2026' }), 'Beispielfunk Mobilfunk Mai 2026');
  assert.equal(fileNameFor({ date: '2026-05-08', vendor: 'A/B: Funk', description: 'Tarif "S"' }, 'x.PDF'), '2026-05-08 A B Funk Tarif S.pdf');

  // Sechs Monate. Der Einzug für Juni kam zurück und steht erst im August in den Büchern, Juli lief über Guthaben, September
  // war billiger, und eine Buchung nennt den falschen Monat. Hochgeladen in beliebiger Reihenfolge.
  const booked = {
    April: await book('2026-05-15', 'Beispielfunk April 2026'), Mai: await book('2026-06-15', 'Beispielfunk Mai 2026'), Juni: await book('2026-08-03', 'Beispielfunk Juli 2026'),
    August: await book('2026-09-15', 'Beispielfunk', { amount: '1.40', note: 'Brutto 7,00 €, davon 20 % geschäftlich' }), September: await book('2026-10-14', 'Beispielfunk Oktober 2026'),
  };
  const month = (name, invoice_date, values) => upload(name + '.pdf', bill({ invoice_date, invoice_number: 'BF-77' + invoice_date.replaceAll('-', ''), description: `Beispielfunk Mobilfunk ${name} 2026`, ...values }));
  const ids = [];
  for (const args of [['Juli', '2026-08-06', { paid_from_balance: true }], ['September', '2026-10-08'], ['Juni', '2026-07-08'], ['April', '2026-05-08'], ['August', '2026-09-08', { gross_total: 7 }], ['Mai', '2026-06-08']]) ids.push(await month(...args));
  let items = await view(ids);
  assert.ok(calls.every(call => call.batch === true && !call.scan));
  await services.matcher.run();
  assert.equal((await api('/api/entries')).filter(item => item.file_name).length, 0, 'vor dem Bestätigen hängt der Abgleich nichts an');
  const choices = Object.fromEntries(items.map(item => [item.fileName.replace('.pdf', ''), item.choice]));
  assert.deepEqual(choices, { Juli: 'document', September: 'entry:' + booked.September, Juni: 'entry:' + booked.Juni, April: 'entry:' + booked.April, August: 'entry:' + booked.August, Mai: 'entry:' + booked.Mai });
  assert.match(items.find(item => item.fileName === 'Juli.pdf').hint, /Guthaben/);
  // Auch wenn die KI das Guthaben übersieht, bekommt Juli nicht die Buchung vom Juni.
  const july = db.prepare("SELECT id,extraction FROM receipt_drafts WHERE file_name='Juli.pdf'").get();
  db.prepare('UPDATE receipt_drafts SET extraction=? WHERE id=?').run(JSON.stringify({ ...JSON.parse(july.extraction), paidFromBalance: false }), july.id);
  const unsure = await view(ids);
  assert.equal(unsure.find(item => item.fileName === 'Juni.pdf').choice, 'entry:' + booked.Juni);
  assert.ok(!unsure.find(item => item.fileName === 'Juli.pdf').choice.startsWith('entry:'));
  db.prepare('UPDATE receipt_drafts SET extraction=? WHERE id=?').run(july.extraction, july.id);

  // Zweimal dieselbe Buchung oder ein alter Stand: abgelehnt, nichts passiert.
  const twice = items.map(item => ({ ...item, choice: 'entry:' + booked.Mai }));
  await assert.rejects(confirm(twice), /dieselbe Buchung/);
  const stale = await confirm([{ ...items[0], version: 99 }]);
  assert.equal(stale.settled, 0);
  assert.match(stale.errors[0].error, /inzwischen geändert/);

  assert.deepEqual(await confirm(items), { settled: 6, errors: [] });
  const june = await entry(booked.Juni);
  assert.deepEqual([june.description, june.file_name, june.date, june.amount, june.note], ['Beispielfunk Mobilfunk Juni 2026', '2026-07-08 Beispielfunk Mobilfunk Juni 2026.pdf', '2026-08-03', 200, 'Brutto 10,00 €, davon 20 % geschäftlich']);
  assert.equal((await api('/api/entries')).length, 5, 'nichts doppelt gebucht');
  assert.deepEqual((await api('/api/documents')).map(item => item.name), ['2026-08-06 Beispielfunk Mobilfunk Juli 2026.pdf']);
  const library = await api('/api/local/receipts/library?year=2026');
  assert.deepEqual([library.receipts.length, library.receipts.every(item => item.clear && item.title === 'Beispielfunk'), library.documents[0].party], [5, true, 'Beispielfunk Mobilfunk Juli 2026']);
  assert.ok((await view(ids)).every(item => item.state === 'done' && !item.hasFile));
  assert.deepEqual(await view(), []);
  assert.equal((await confirm(items)).settled, 0, 'ein zweites Bestätigen ändert nichts');

  // Schon vorhanden: dieselbe Datei und dieselbe Rechnung als andere Datei. Ohne Umbenennen bleibt der Name der Buchung.
  const again = await month('Mai', '2026-06-08'), copy = 'kopie';
  assert.equal((await view([again]))[0].choice, 'discard');
  const first = await upload('a.pdf', bill({ vendor: 'Papierladen', description: 'Papier', gross_total: 12, invoice_date: '2026-03-02', business_share: 100 }), { bytes: '%PDF-1.4 ' + copy });
  const second = await upload('b.pdf', bill({ vendor: 'Papierladen', description: 'Papier', gross_total: 12, invoice_date: '2026-03-02', business_share: 100 }), { bytes: '%PDF-1.4 ' + copy });
  const paper = await book('2026-03-03', 'Papierladen Einkauf', { amount: '12.00', note: '' });
  items = await view([first, second]);
  assert.deepEqual(items.map(item => item.choice), ['entry:' + paper, 'discard']);
  await confirm(items, false);
  assert.deepEqual([(await entry(paper)).description, (await entry(paper)).file_name], ['Papierladen Einkauf', '2026-03-02 Papierladen Papier.pdf']);

  // Gleiche Nummer und gleicher Betrag von einem anderen Anbieter ist ein anderer Kauf.
  const [one, foreign] = await view([await upload('e.pdf', bill({ vendor: 'Papierladen', description: 'Hefte', invoice_number: '2026-001', gross_total: 18, invoice_date: '2026-03-20', business_share: 100 })), await upload('f.pdf', bill({ vendor: 'Kabelhaus', description: 'Stecker', invoice_number: '2026-001', gross_total: 18, invoice_date: '2026-03-20', business_share: 100 }))]);
  assert.ok(one.choice !== 'discard' && foreign.choice !== 'discard');

  // Neun gleiche Käufe: Jeder Vorschlag steht auch in der Auswahl.
  const same = [];
  for (let index = 0; index < 9; index++) {
    await book('2026-04-10', 'Heftladen', { amount: '5.00', note: '' });
    same.push(await upload(`heft${index}.pdf`, bill({ vendor: 'Heftladen', description: 'Hefte', gross_total: 5, invoice_date: '2026-04-09', business_share: 100 })));
  }
  items = await view(same);
  assert.equal(new Set(items.map(item => item.choice)).size, 9);
  assert.ok(items.every(item => item.entries.some(one => 'entry:' + one.id === item.choice)));

  // Nur der Betrag passt: zur Auswahl, aber nicht vorgeschlagen. Kein Beleg: nichts vorschlagen.
  const other = await book('2026-02-10', 'Fremder Laden', { amount: '33.00', note: '' });
  const [loose, letter] = await view([await upload('c.pdf', bill({ vendor: 'Kabelhaus', description: 'Kabel', gross_total: 33, invoice_date: '2026-02-09', business_share: 100 })), await upload('d.pdf', bill({ is_receipt: false }))]);
  assert.deepEqual([loose.choice, loose.entries.map(item => item.id), letter.choice], ['later', [other], 'later']);

  // Noch keine Abbuchung: wartet nach dem Bestätigen wie ein Scan und wird mit der Abbuchung einmal gebucht.
  const wait = await upload('neu.pdf', bill({ vendor: 'Kabelhaus', description: 'Kabelhaus Stecker', gross_total: 21, invoice_date: addDays(today, -2), business_share: 100 }));
  items = await view([wait]);
  assert.equal(items[0].choice, 'wait');
  await confirm(items);
  assert.equal((await view([wait]))[0].hint, 'Wartet auf die Abbuchung');
  db.prepare("INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES ('t1','acc',?,-2100,'EUR','KABELHAUS','','KABELHAUS Kartenzahlung','open',?,?)").run(addDays(today, -1), today, today);
  await services.matcher.run();
  assert.equal((await api('/api/entries')).filter(item => item.amount === 2100).length, 1);

  // Als neuer Beleg hochgeladen, die Buchung gibt es aber schon: Klarbuch weist darauf hin.
  const late = await book('2026-01-20', 'Kabelhaus Lampe', { amount: '44.00', note: '' });
  const fresh = await upload('lampe.pdf', bill({ vendor: 'Kabelhaus', description: 'Lampe', gross_total: 44, invoice_date: '2026-01-05', business_share: 100 }), { batch: false });
  await services.receiptAi.settled();
  assert.equal(calls.at(-1).batch, undefined);
  assert.match((await api(base)).drafts.find(item => item.id === fresh).duplicates[0], /schon eine Buchung ohne Beleg: Kabelhaus Lampe/);
  items = (await view()).filter(item => item.id === fresh);
  assert.equal(items[0].choice, 'entry:' + late);
  await confirm(items.map(item => ({ ...item, choice: 'later' })));
  assert.ok(!(await view()).some(item => item.id === fresh), 'als neu bestätigt: fragt nicht noch einmal');
  assert.equal((await entry(late)).file_name, null);

  await assert.rejects(send(base + '/batch', { items: [] }, { headers: { Origin: 'http://fremd.example' } }), { status: 403 });
  console.log('PASS: Belege zuweisen');
} finally { close(); }
