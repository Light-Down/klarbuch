// Finanzen: Händler und Kategorien, Abo-Erkennung, ausgebliebene Zahlungen, Rückfragen, Mail-Hinweise, Pläne und Ausblick.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createStore } from '../server/store/storage.ts';
import { createBank } from '../server/bank/bank.ts';
import { addMonths, cumulative, monthSummary, nextDate, planCovered, planRate, upcoming } from '../server/finance/calc.ts';
import { createFinance, noisyText } from '../server/finance/finance.ts';
import { enrich, kindOf, merchantOf } from '../server/finance/merchants.ts';
import { detect, intervalFromGaps } from '../server/finance/recurring.ts';
import { request, root, tempDir } from './fixtures/klarbuch.mjs';
import { sampleRows } from './fixtures/finance-sample.mjs';

// ---- Händler ----
let m = merchantOf({
  party: 'PayPal Europe S.a.r.l. et Cie S.C.A',
  text: '1050000000002/PP.7491.PP/. Hostinger International Limited, Ihr Einkauf bei Hostinger International Limited PayPal Europe S.a.r.l.',
});
assert.deepEqual([m.name, m.via, m.category], ['Hostinger', 'PayPal', 'abos']);
assert.ok(m.sub);
m = merchantOf({
  party: 'PayPal Europe S.a.r.l. et Cie S.C.A',
  text: '1050000000001/PP.7491.PP/. , Ihr Einkauf bei PayPal Europe S.a.r.l. et Cie',
});
assert.equal(m.name, 'PayPal');
m = merchantOf({ party: 'REWE SAGT DANKE. 44652613 Musterst', text: 'REWE SAGT DANKE. 44652613/Mustersth 2026-11-06' });
assert.equal(m.category, 'lebensmittel');
assert.equal(m.name, 'Rewe');
m = merchantOf({ party: 'GETSAFE* HAFTPFLICH, MUSTERSTADT DE', text: '' });
assert.equal(m.category, 'versicherung');
m = merchantOf({ party: 'Jonas Beispiel', text: 'Jonas Beispiel TESTDEFFXXX' });
assert.ok(m.person);
assert.ok(!merchantOf({ party: 'Cafe Beispiel GmbH Musterkai 1 Fr', text: '' }).person);
assert.equal(kindOf({ party: 'Umbuchung Guthaben', text: 'Umbuchung Guthaben auf Unterkonto', amount: -100 }), 'intern');
assert.equal(kindOf({ party: 'PAYONE GmbH', text: '', amount: 1 }), 'hinweis');

// ---- Rhythmus ----
const gaps = [[7, 7, 7], [14], [28, 28], [31, 30], [365], [3, 40]];
assert.deepEqual(gaps.map(intervalFromGaps), ['weekly', 'biweekly', 'fourweekly', 'monthly', 'yearly', null]);
assert.equal(nextDate('2026-01-31', 'monthly'), '2026-02-28');
assert.equal(nextDate('2026-12-09', 'weekly'), '2026-12-16');
assert.equal(addMonths('2026-12', 2), '2027-02');

// ---- Anreichern und Erkennen ----
const rows = sampleRows(),
  txs = enrich(rows);
assert.equal(txs.filter(t => t.kind === 'storno').length, 2, 'Rücklastschrift hebt sich auf');
assert.equal(txs.filter(t => t.kind === 'intern').length, 2);
const found = detect(txs),
  by = k => found.find(f => f.key === k || f.name === k);
assert.equal(by('Hostinger (2×)').amount, 2854);
assert.equal(by('Hostinger (2×)').interval, 'monthly');
assert.equal(by('Apple Services').interval, 'weekly');
assert.equal(found.filter(f => f.merchant === 'textbot').length, 2, 'zwei Textbot-Abos mit 11 € und 14 €');
assert.equal(by('Miete').amount, 50000);
assert.equal(by('Miete').category, 'wohnen');
assert.ok(!found.some(f => /rewe|lidl|zara|shell/i.test(f.name)), 'Einkäufe sind keine Abos');
assert.equal(found.find(f => f.direction === 'in' && /muster-wach/i.test(f.name)).interval, 'monthly');
assert.ok(!found.some(f => f.direction === 'in' && /Thea/.test(f.name)), 'Kundenzahlungen werden nicht vorhergesagt');
assert.ok(!found.some(f => /PayPal|Bargeld/.test(f.name)));
const nov = monthSummary(txs, '2026-11');
assert.equal(nov.income, 200000 + 15000 + 30000 + 24430);
assert.ok(nov.spent > 100000);
assert.ok(!nov.categories.some(c => c.id === 'gehalt'));
assert.equal(cumulative(txs, '2026-11').length, 30);
assert.equal(cumulative(txs, '2026-12', '2026-12-10').length, 10);

// ---- Dienst ----
const store = createStore(root, path.join(tempDir('finance'), 'data'));
createBank({ store, worker: { fetch: async () => new Response('{}') }, origin: 'http://127.0.0.1:8789', source: 'off' });
const ins = store.sqlite.prepare(
  "INSERT INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,created,updated) VALUES (?,?,?,?,'EUR',?,?,?,'open','x','x')",
);
const book = (id, date, amount, party, text, iban = '') => ins.run(id.padEnd(32, id), 'konto-1', date, amount, party, iban, text);
for (const r of rows) book(r.id, r.date, r.amount, r.party, r.text, r.iban);
let day = '2026-12-10';
const calls = [];
let reply = null;
const fin = createFinance({
  store,
  today: () => day,
  apiKey: async () => 'k',
  clientFactory: () => async args => {
    calls.push(args);
    return { data: reply, usage: {} };
  },
});
const call = async (p, body) => (await fin.route(request('http://127.0.0.1:8789/api/local/finance' + p, body))).json();
const get = () => call(''),
  post = (p, body = {}) => call(p, body);
let v = await get();
assert.equal(v.month, '2026-12');
assert.deepEqual(v.months, ['2026-10', '2026-11', '2026-12']);
assert.equal(v.questions.length, 0, 'erster Lauf fragt nichts');
const item = n => v.items.find(i => i.name === n);
assert.equal(item('Miete').status, 'active');
assert.equal(item('Miete').next, '2027-01-01');
// Am 10.12. sind mobilfix (12.), Vodafone (19.) noch nicht fällig bzw. in der Wartefrist: weiter aktiv und in der Vorschau.
assert.equal(item('mobilfix').status, 'active');
assert.ok(v.upcoming.some(u => u.name === 'mobilfix' && u.date === '2026-12-12'));
assert.ok(v.summary.restOut > 0);
assert.ok(v.summary.fixedPerMonth > 60000);
assert.ok(v.upcoming.some(u => u.direction === 'in' && /muster-wach/i.test(u.name) && u.date === '2026-12-26'));
// Zweiter Aufruf ändert nichts mehr (kein unnötiges Schreiben).
assert.equal(fin.sync().changed, 0);

// Ende Dezember: mobilfix, Klangkiste, Adobe, Vodafone und das zweite Textbot-Abo sind ausgeblieben.
day = '2026-12-30';
v = await get();
assert.equal(item('mobilfix').status, 'lapsed');
assert.ok(!v.upcoming.some(u => u.name === 'mobilfix'), 'fällt aus der Vorschau');
const q = v.questions.find(x => /mobilfix/.test(x.title));
assert.ok(q);
assert.match(q.text, /gekündigt/);
await post('/items/' + q.item, { action: 'cancel' });
v = await get();
assert.equal(item('mobilfix').status, 'ended');
assert.ok(!v.questions.some(x => /mobilfix/.test(x.title)));
const qa = v.questions.find(x => /Adobe/.test(x.title));
await post('/items/' + qa.item, { action: 'wait' });
v = await get();
assert.equal(item('Adobe').status, 'active');
assert.equal(item('Adobe').next, '2027-01-17');
assert.ok(!v.questions.some(x => /Adobe/.test(x.title)));
const qu = v.questions.find(x => /Klangkiste/.test(x.title));
await post('/items/' + qu.item, { action: 'onetime' });
v = await get();
assert.equal(item('Klangkiste').status, 'onetime');
await assert.rejects(() => post('/items/' + qu.item, { action: 'delete' }), /von Hand/);

// Neue Abbuchung mit Abo-Hinweis von unbekanntem Anbieter: Rückfrage. Bekannter Anbieter: still als neu übernommen.
book('n1', '2026-12-29', -1299, 'Lumora Studio BV', 'Lumora Premium Mitgliedschaft Dezember');
book('n2', '2026-12-29', -1399, 'NETFLIX INTERNATIONAL B.V.', 'Netflix Monthly');
v = await get();
assert.equal(item('Lumora Studio BV').status, 'candidate');
const qn = v.questions.find(x => /Lumora/.test(x.title));
assert.ok(qn);
assert.equal(item('Netflix').status, 'active');
assert.equal(item('Netflix').note, 'neu');
await post('/items/' + qn.item, { action: 'confirm', interval: 'yearly' });
v = await get();
const lumora = item('Lumora Studio BV');
assert.deepEqual([lumora.interval, lumora.next, lumora.perMonth], ['yearly', '2027-12-29', 108]);

// ---- Mail-Hinweise ----
day = '2026-12-30';
const mail = (subject, text, id) => ({
  subject,
  from: 'Netflix <info@netflix.com>',
  date: 'Tue, 29 Dec 2026',
  messageId: id,
  parts: [{ type: 'text/plain', disposition: '', charset: 'utf-8', data: Buffer.from(text) }],
});
assert.equal(await fin.mailSignal(mail('Dein Paket ist unterwegs', 'Sendungsverfolgung', '<a>')), null);
assert.equal(calls.length, 0, 'ohne Stichwort kein KI-Aufruf');
reply = {
  kind: 'gekuendigt',
  provider: 'Netflix',
  amount_euro: 13.99,
  interval: 'monthly',
  effective_date: '2027-01-28',
  summary: 'Deine Mitgliedschaft endet am 28.01.2027.',
};
assert.deepEqual(await fin.mailSignal(mail('Deine Kündigung ist bestätigt', 'Deine Mitgliedschaft endet am 28. Januar.', '<b>')), {
  kind: 'gekuendigt',
  provider: 'Netflix',
});
assert.equal(calls.length, 1);
assert.equal(calls[0].payload.betreff, 'Deine Kündigung ist bestätigt');
assert.equal(await fin.mailSignal(mail('Deine Kündigung ist bestätigt', 'x', '<b>')), null, 'gleiche Mail nur einmal');
v = await get();
assert.equal(item('Netflix').status, 'active');
assert.match(item('Netflix').note, /Gekündigt zum 28\.01\.2027/);
assert.ok(v.upcoming.some(u => u.name === 'Netflix' && u.date === '2027-01-29') === false);
reply = {
  kind: 'neu',
  provider: 'Pixelwerk Cloud',
  amount_euro: 9,
  interval: 'monthly',
  effective_date: '',
  summary: 'Dein Abo bei Pixelwerk Cloud ist aktiv.',
};
await fin.mailSignal({
  ...mail('Willkommen bei Pixelwerk – dein Abo ist aktiv', 'Danke für dein Abo.', '<c>'),
  from: 'Pixelwerk <hi@pixelwerk.example>',
});
v = await get();
const qm = v.questions.find(x => /Pixelwerk/.test(x.title));
assert.ok(qm);
await post('/questions/' + qm.id, { action: 'add' });
v = await get();
assert.equal(item('Pixelwerk Cloud').status, 'active');
assert.equal(item('Pixelwerk Cloud').amount, 900);

// ---- KI-Einordnung unbekannter Händler ----
v = await get();
const unknownBefore = v.unknown;
assert.ok(unknownBefore > 0);
const keyNmm = v.transactions.find(t => /NMM/i.test(t.name)).key;
reply = {
  merchants: [
    { key: keyNmm, name: 'NMM (Onlineshop)', category: 'shopping', subscription: false },
    { key: 'gibtsnicht', name: 'x', category: 'abos', subscription: true },
  ],
};
const sorted = await post('/ai-sort');
assert.equal(sorted.sorted, 1);
v = await get();
assert.equal(v.transactions.find(t => t.key === keyNmm).category, 'shopping');
assert.equal(v.transactions.find(t => t.key === keyNmm).name, 'NMM (Onlineshop)');
// Marks eigene Zuordnung gewinnt und bleibt.
await post('/merchant', { key: keyNmm, category: 'freizeit' });
await post('/ai-sort');
v = await get();
assert.equal(v.transactions.find(t => t.key === keyNmm).category, 'freizeit');
await assert.rejects(() => post('/merchant', { key: keyNmm, category: 'gehalt' }), /Kategorie/);

// ---- Pläne und Ausblick ----
assert.deepEqual(planRate({ amount: 70000, saved: 0, start: '2026-12', due: '2027-03', status: 'open' }), {
  rate: 23334,
  months: 3,
  rest: 70000,
});
assert.equal(planCovered({ amount: 70000, saved: 10000, start: '2026-12', due: '2027-03', status: 'open' }, '2027-02'), 50000);
await post('/plans', { name: 'TÜV fürs Auto', amount: '700', due: '2027-03' });
await assert.rejects(() => post('/plans', { name: 'Alt', amount: '10', due: '2026-11' }), /Vergangenheit/);
v = await get();
const plan = v.plans[0];
assert.deepEqual([plan.rate, plan.months], [23334, 3]);
const o = v.outlook.rows;
assert.deepEqual([o.length, o[0].month], [6, '2026-12']);
assert.deepEqual(
  o.slice(0, 4).map(x => x.reserve),
  [23334, 23334, 23332, 0],
);
assert.deepEqual([o[3].purchases, o[3].fromReserve], [70000, 70000]);
assert.equal(o[1].free, o[1].income - o[1].fixedOut - o[1].everyday - 23334);
assert.equal(o[0].internal, 30000);
assert.equal(o[0].free, o[0].income + 30000 - o[0].spent - o[0].fixedOut - o[0].everyday - o[0].reserve);
assert.ok(o[1].incomeExpected >= 200000 + 30000, 'Lohn wird monatlich erwartet');
assert.ok(o[1].fixedOut > 60000);
assert.ok(v.outlook.everydayPerMonth > 20000);
await post('/plans/' + plan.id, { action: 'edit', saved: '100' });
v = await get();
assert.equal(v.plans[0].rate, 20000);
await post('/plans/' + plan.id, { action: 'done' });
v = await get();
assert.equal(v.outlook.rows[0].reserve, 0);
// Posten von Hand (läuft über ein anderes Konto)
await post('/items', { name: 'Kfz-Versicherung', amount: '412,50', interval: 'yearly', next: '2027-01-15', category: 'versicherung' });
v = await get();
assert.equal(item('Kfz-Versicherung').amount, 41250);
assert.ok(v.outlook.rows[1].parts !== undefined);
assert.ok(v.outlook.rows[1].fixedOut >= 41250);
await post('/items/' + item('Kfz-Versicherung').id, { action: 'delete' });
v = await get();
assert.ok(!item('Kfz-Versicherung'));
day = '2027-01-29';
v = await get();
assert.equal(item('Netflix').status, 'ended');
day = '2026-12-30';
// Kandidat, den Mark nie beantwortet und der nicht wiederkommt: zählt nach der Wartefrist als Einmalzahlung.
book('n3', '2026-12-29', -700, 'Fotobox Verleih UG', 'Abo Probemonat Fotobox');
v = await get();
assert.equal(item('Fotobox Verleih UG').status, 'candidate');
store.sqlite.prepare("UPDATE finance_items SET status='active' WHERE name='Fotobox Verleih UG'").run();
day = '2027-02-10';
v = await get();
assert.equal(item('Fotobox Verleih UG').status, 'onetime');
assert.ok(!v.questions.some(x => /Fotobox.*nicht mehr/.test(x.title)));

// ---- Kurze Zeilen: „wofür“ aus der Bestellmail, sonst fasst Haiku den Buchungstext zusammen ----
{
  book(
    'f',
    '2027-02-08',
    -4398,
    'AMAZON PAYMENTS EUROPE S.C.A.',
    '028-1234567-7654321 Amazon.de 5KX9A7B2C3D4E5F6 Referenz 20270208123456789',
  );
  book(
    'e',
    '2027-02-09',
    -2500,
    'Stadtwerke Musterstadt',
    'Abschlag 02/2027 Vertragskonto 000123456789 Kundennummer 4455667788 Mandat MR0099887766',
  );
  assert.equal(noisyText('Miete Februar'), false);
  assert.equal(noisyText('Ref 20270208123456789'), true);
  const before = calls.length;
  reply = {
    is_purchase: true,
    provider: 'Amazon',
    amount_euro: 43.98,
    date: '2027-02-07',
    what: 'Druckerpatronen und USB-Kabel 123456789',
  };
  await fin.mailSignal({
    ...mail('Ihre Amazon.de Bestellung', 'Bestellübersicht Gesamtbetrag 43,98 EUR', '<kauf1>'),
    from: 'Amazon <bestellung@amazon.de>',
  });
  assert.equal(calls.length, before + 1, 'Bestellmail wird einmal gelesen');
  await fin.mailSignal({
    ...mail('Ihre Amazon.de Bestellung', 'Bestellübersicht Gesamtbetrag 43,98 EUR', '<kauf1>'),
    from: 'Amazon <bestellung@amazon.de>',
  });
  assert.equal(calls.length, before + 1, 'gleiche Mail nicht noch einmal');
  v = await get();
  const az = v.transactions.find(t => t.id === 'f'.repeat(32));
  assert.equal(az.short, 'Druckerpatronen und USB-Kabel', 'wofür aus der Mail, ohne Nummern');
  assert.ok(v.labelsOpen >= 1);
  const open = v.transactions.filter(t => !t.short).map(t => t.id);
  reply = {
    labels: [
      { id: 'e'.repeat(32), label: 'Abschlag Februar' },
      { id: 'f'.repeat(32), label: 'falsch' },
      { id: 'gibtsnicht', label: 'x' },
    ],
  };
  const lab = await post('/labels');
  assert.ok(lab.labelled >= 1);
  assert.ok(
    calls.at(-1).payload.umsaetze.every(u => u.id !== 'f'.repeat(32)),
    'Umsatz mit Mail-Zeile geht nicht an Haiku',
  );
  v = await get();
  assert.equal(v.transactions.find(t => t.id === 'e'.repeat(32)).short, 'Abschlag Februar');
  assert.equal(v.transactions.find(t => t.id === 'f'.repeat(32)).short, 'Druckerpatronen und USB-Kabel', 'Mail-Zeile bleibt');
  const again = calls.length;
  reply = { labels: [] };
  await post('/labels');
  v = await get();
  assert.ok(!calls.slice(again).some(c => c.payload.umsaetze?.some(u => open.includes(u.id))), 'nichts wird zweimal gefragt');
}

await assert.rejects(
  () => fin.route(request('http://127.0.0.1:8789/api/local/finance/plans', {}, { headers: { Origin: 'http://evil.example' } })),
  /nicht akzeptiert/,
);
store.close();
console.log('Finanzen: Händler, Abo-Erkennung, Rückfragen, Mail-Hinweise, Pläne und Ausblick bestanden');
