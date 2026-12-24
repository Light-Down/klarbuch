// Bankanbindung über Enable Banking: ohne Netz, mit nachgebauter API und nachgebauter KI.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { createVerify } from 'node:crypto';
import { packKey, unpackKey, signJwt, parseTransaction, checkPrivateKey, REDIRECT_URL } from '../server/bank/connection.ts';
import { currentSlot } from '../server/bank/schedule.ts';
import { editDistance, ruleSuggestion, validateDecision } from '../server/bank/suggest.ts';
import { normalizeAi } from '../server/bank/classify.ts';
import { addTx, bankTx as tx, day, json, pem, publicKey, today } from './fixtures/bank.mjs';
import { invoiceData, klarbuch, memoryVault, root } from './fixtures/klarbuch.mjs';

const vault = memoryVault(), aiVault = memoryVault();

// Nachgebaute Enable-Banking-API
const calls = []; let transactions = [], rateLimited = false;
const fetchImpl = async (url, init) => {
  const u = new URL(url), auth = init.headers.Authorization.slice(7), [h, b, s] = auth.split('.');
  assert.ok(createVerify('RSA-SHA256').update(h + '.' + b).verify(publicKey, Buffer.from(s, 'base64url')), 'JWT ist gültig signiert');
  const head = JSON.parse(Buffer.from(h, 'base64url')), body = JSON.parse(Buffer.from(b, 'base64url'));
  assert.deepEqual([head.alg, head.kid, body.iss, body.aud], ['RS256', '00000000-0000-4000-8000-000000000000', 'enablebanking.com', 'api.enablebanking.com']);
  assert.ok(body.exp - body.iat <= 86400);
  calls.push({ method: init.method, path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null });
  if (u.pathname === '/auth') return json({ url: 'https://tilisy.enablebanking.com/welcome?sessionid=x', authorization_id: 'a' });
  if (u.pathname === '/sessions') return init.body.includes('falsch') ? json({ error: 'INVALID', message: 'bad code' }, 400) : json({ session_id: 'sess-1', accounts: [{ uid: 'acc-1', account_id: { iban: 'DE89370400440532013000' }, name: 'Mark', currency: 'EUR' }], aspsp: { name: 'Beispielbank', country: 'DE' }, access: { valid_until: new Date(Date.now() + 90 * 864e5).toISOString() } });
  if (u.pathname.startsWith('/accounts/acc-1/transactions')) {
    if (rateLimited) return json({ error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'limit' }, 429);
    if (!u.searchParams.get('continuation_key')) return json({ transactions: transactions.slice(0, 2), continuation_key: 'next' });
    return json({ transactions: transactions.slice(2), continuation_key: null });
  }
  if (u.pathname.startsWith('/sessions/') && init.method === 'DELETE') return json({ message: 'OK' });
  return json({ message: 'unbekannt' }, 404);
};
const aiCalls = [];
const classifierFactory = ({ apiKey, model }) => async ({ transactions: txs, invoices }) => {
  aiCalls.push({ apiKey, model, txs, invoices });
  return { items: txs.map(t => /Hostinger/.test(t.party) ? { id: t.id, kind: 'expense', invoice_number: '', description: 'Hostinger Webhosting', category: 'Software & Abos', business_share: 100, reason: 'Hosting', confidence: 'hoch' }
    : /REWE/.test(t.party) ? { id: t.id, kind: 'private', invoice_number: '', description: '', category: 'Privat', business_share: 0, reason: 'Lebensmittel', confidence: 'hoch' }
    : /Muster/.test(t.party) ? { id: t.id, kind: 'invoice', invoice_number: invoices[0]?.number || '', description: '', category: 'Dienstleistungen', business_share: 100, reason: 'Name passt', confidence: 'mittel' }
    : { id: t.id, kind: 'income', invoice_number: 'ERFUNDEN-1', description: 'Eingang', category: 'Dienstleistungen', business_share: 100, reason: '', confidence: 'niedrig' }) };
};

const { api, send, close, db, services } = klarbuch({ name: 'bank', receiptAiOptions: { vault: aiVault }, bankOptions: { vault, aiVault, fetchImpl, classifierFactory } });
services.structure(today.slice(0, 4));
const bank = (endpoint, body) => api('/api/local/bank' + endpoint, body);

try {
  // Hilfsfunktionen
  assert.throws(() => checkPrivateKey('hallo'), /keine private Schlüsseldatei/);
  assert.equal(checkPrivateKey(pem), pem.trim());
  assert.equal(unpackKey(packKey(pem)), pem); assert.ok(!packKey(pem).includes('\n'), 'einzeilig für den Schlüsselbund');
  assert.equal(unpackKey(Buffer.from(pem).toString('hex')), pem, 'Hex aus dem Mac-Schlüsselbund wird erkannt');
  assert.equal(signJwt({ appId: 'x', privateKey: pem }).split('.').length, 3);
  const p = parseTransaction(tx({ ref: 'r1', amount: '120.50', dir: 'DBIT', party: 'Hostinger' }), 'acc');
  assert.equal(p.amount, -12050); assert.equal(p.party, 'Hostinger');
  assert.equal(parseTransaction(tx({ ref: 'r1', amount: '-5.00', dir: undefined, party: 'X' }), 'acc').amount, -500, 'Vorzeichen ohne Kennzeichen');
  assert.equal(parseTransaction({ transaction_amount: { amount: 'abc' } }, 'a'), null);
  assert.equal(parseTransaction(tx({ ref: 'r1', amount: '1', dir: 'CRDT', party: 'A' }), 'acc').id, parseTransaction(tx({ ref: 'r1', amount: '1', dir: 'CRDT', party: 'A' }), 'acc').id, 'stabile Kennung');
  const inv = [{ id: 'i1', number: 'RE-2026-F0022', customer: 'Anna Muster', remaining: 50000 }, { id: 'i2', number: 'RE-2026-F0023', customer: 'Peter Lang', remaining: 30000 }];
  assert.equal(ruleSuggestion({ amount: 50000, date: today, party: 'Anna Muster', text: 'RE-2026-F0022 Hochzeit' }, { invoices: inv, entries: [] }).invoiceId, 'i1');
  assert.equal(ruleSuggestion({ amount: 50000, date: today, party: 'ANNA MUSTER', text: 'Danke' }, { invoices: inv, entries: [] }).confidence, 'hoch', 'Name und Betrag');
  assert.equal(ruleSuggestion({ amount: 60000, date: today, party: 'Anna Muster', text: 'RE2026F0022' }, { invoices: inv, entries: [] }), null, 'mehr als offen: keine Regel');
  assert.equal(editDistance('1234', '1243'), 1, 'Zahlendreher');
  const typo = ruleSuggestion({ amount: 50000, date: today, party: 'Ana Muster', text: 'Rechnung 202 Hochzeit' }, { invoices: inv, entries: [] });
  assert.equal(typo.invoiceId, 'i1', 'Tippfehler im Namen und Zahlendreher in der Nummer'); assert.match(typo.reason, /Zahlendreher/);
  assert.equal(currentSlot(Date.parse('2026-12-09T22:40:00Z')), '2026-12-09 23:30', '23:40 Berlin');
  assert.equal(currentSlot(Date.parse('2026-12-10T05:00:00Z')), '2026-12-09 23:30', '6 Uhr Berlin: Termin vom Vorabend');
  assert.equal(currentSlot(Date.parse('2026-12-10T11:30:00Z')), '2026-12-10 12:00');
  assert.equal(ruleSuggestion({ amount: 81234, date: today, party: 'STRIPE PAYMENTS EUROPE', text: 'Payout' }, { invoices: inv, entries: [] }).kind, 'skip');
  assert.equal(ruleSuggestion({ amount: -1427, date: today, party: 'Hostinger', text: '' }, { invoices: inv, entries: [{ id: 'e', type: 'expense', amount: 1427, date: day(2), description: 'Hostinger' }] }).kind, 'skip', 'schon gebucht');
  assert.equal(normalizeAi({ kind: 'invoice', invoice_number: 'RE-2026-F9999' }, { amount: 100, party: 'x', text: '' }, inv).kind, 'income', 'erfundene Rechnung wird nicht übernommen');
  assert.equal(normalizeAi({ kind: 'income' }, { amount: -100, party: 'x', text: '' }, inv).kind, 'expense', 'Richtung folgt dem Vorzeichen');
  assert.throws(() => validateDecision({ kind: 'invoice', invoiceId: 'i2' }, { amount: 50000 }, inv), /höher als der offene Rest/);
  assert.throws(() => validateDecision({ kind: 'expense', description: 'x', category: 'y', share: 50 }, { amount: 500 }, inv), /Eingang kann keine Ausgabe/);

  // Offene Rechnung anlegen
  let invoice = await api('/api/invoices', { data: invoiceData({ customer: 'Anna Muster', date: day(10), serviceDate: day(10), dueDate: day(-10) }), kind: 'standard' });
  invoice = await api('/api/invoices/' + invoice.id + '/issue', {});

  // Einrichtung
  let s = await bank(''); assert.equal(s.keyStored, false); assert.equal(s.connected, false); assert.equal(s.redirectUrl, REDIRECT_URL);
  assert.equal(s.invoices[0].number, invoice.number);
  await assert.rejects(() => bank('/connect', {}), /Schlüsseldatei/);
  await assert.rejects(() => bank('/settings', { privateKey: 'nope' }), /keine private/);
  await assert.rejects(() => bank('/settings', { appId: 'kurz' }), /Application ID/);
  await assert.rejects(() => send('/api/local/bank/settings', { privateKey: pem }, { headers: { Origin: 'https://evil.example' } }), /akzeptiert/);
  await bank('/settings', { privateKey: pem });
  s = await bank(''); assert.equal(s.keyStored, true); assert.ok(!JSON.stringify(s).includes('PRIVATE KEY'), 'Schlüssel geht nie an den Browser');

  // Verbinden: /auth mit Rückkehr über die Website, Port im state
  const c = await bank('/connect', { aspsp: { name: 'Beispielbank', country: 'DE' }, psuType: 'personal', since: day(30) });
  assert.match(c.url, /^https:\/\/tilisy/);
  const auth = calls.find(x => x.path === '/auth').body;
  assert.equal(auth.redirect_url, REDIRECT_URL); assert.match(auth.state, /^kb8789\./); assert.deepEqual(auth.aspsp, { name: 'Beispielbank', country: 'DE' }); assert.equal(auth.psu_type, 'personal');
  assert.ok(Date.parse(auth.access.valid_until) <= Date.now() + 181 * 864e5);
  // Falscher state wird abgelehnt
  let r = await send('/bank/rueckkehr?code=abcdefgh123&state=kb8789.falsch');
  assert.equal(r.status, 400); assert.match(await r.text(), /passt nicht/);
  // Abbruch bei der Bank
  r = await send('/bank/rueckkehr?error=access_denied&state=' + auth.state); assert.match(await r.text(), /abgebrochen/);
  assert.equal((await bank('')).pending, false);
  await bank('/connect', { psuType: 'business', since: day(30) });
  const state = calls.filter(x => x.path === '/auth').at(-1).body.state;

  transactions = [
    tx({ ref: 't1', amount: '500.00', dir: 'CRDT', party: 'Anna Muster', text: invoice.number + ' Hochzeit', date: day(2) }),
    tx({ ref: 't2', amount: '14.27', dir: 'DBIT', party: 'Hostinger International', text: 'HC-123', date: day(3) }),
    tx({ ref: 't3', amount: '54.10', dir: 'DBIT', party: 'REWE Markt', text: 'Kartenzahlung', date: day(3) }),
    tx({ ref: 't4', amount: '9.99', dir: 'DBIT', party: 'Vorgemerkt', status: 'PDNG' }),
    tx({ ref: 't5', amount: '812.34', dir: 'CRDT', party: 'Stripe Payments Europe', text: 'STRIPE PAYOUT' }),
    tx({ ref: 't6', amount: '75.00', dir: 'CRDT', party: 'Unbekannt GmbH', text: 'Gutschrift' })
  ];
  // Rückkehr per eingefügter Adresse (falls die Weiterleitungsseite fehlt)
  await aiVault.set('anthropic', 'sk-ant-test');
  const back = await bank('/return', { url: REDIRECT_URL + '?state=' + encodeURIComponent(state) + '&code=gutercode123' });
  assert.equal(back.accounts, 1);
  assert.deepEqual(calls.find(x => x.path === '/sessions').body, { code: 'gutercode123' });
  assert.ok(calls.some(x => x.path.includes('continuation_key=next')), 'Seiten werden nachgeladen');
  assert.ok(calls.some(x => x.path.includes('date_from=' + day(30))), 'Abruf ab gewähltem Datum');
  s = await bank('');
  assert.equal(s.connected, true); assert.equal(s.session.accounts[0].iban, 'DE89 … 3000');
  assert.ok(!JSON.stringify(s).includes('DE89370400440532013000'), 'volle IBAN bleibt auf dem Server');
  assert.equal(s.transactions.length, 5, 'vorgemerkte Umsätze werden nicht übernommen');
  const open = s.transactions;
  const by = name => open.find(t => t.party.includes(name));
  // Eindeutige Rechnungszahlung (Nummer + Betrag) wird automatisch gebucht, mit Notiz
  assert.equal(by('Anna').status, 'booked', 'automatisch gebucht'); assert.equal(by('Anna').suggestion.source, 'regel'); assert.equal(by('Anna').suggestion.invoiceId, invoice.id); assert.equal(by('Anna').suggestion.auto, true);
  let paid = (await api('/api/invoices')).find(i => i.id === invoice.id); assert.equal(paid.status, 'paid'); assert.equal(paid.remaining, 0);
  const notes = (await bank('/notes'));
  assert.ok(notes.notes.some(n => n.kind === 'gebucht' && n.txId === by('Anna').id && /zu Rechnung/.test(n.title)), 'Notiz zur automatischen Buchung');
  const question = notes.notes.find(n => n.kind === 'frage' && n.txId === by('Unbekannt').id);
  assert.ok(question && question.status === 'open', 'Frage zum unbekannten Eingang'); assert.match(question.text, /nicht passend|keine passende/);
  assert.ok(notes.notes.some(n => n.kind === 'plan' && /1 Zahlung habe ich automatisch/.test(n.text)), 'Zusammenfassung des Abrufs');
  assert.equal(notes.open, 1); assert.ok(notes.nextFetch);
  await bank('/notes/' + question.id + '/done', {}); assert.equal((await bank('/notes')).open, 0);
  assert.equal(by('Stripe').suggestion.kind, 'skip');
  assert.equal(by('Hostinger').suggestion.kind, 'expense'); assert.equal(by('Hostinger').suggestion.source, 'ki');
  assert.equal(by('REWE').suggestion.kind, 'private');
  assert.equal(by('Unbekannt').suggestion.kind, 'income', 'erfundene Rechnungsnummer wird Einnahme');
  assert.equal(aiCalls.length, 1); assert.equal(aiCalls[0].txs.length, 2, 'nur Unklares geht an die KI (REWE klärt schon die Regel)'); assert.equal(by('REWE').suggestion.source, 'regel'); assert.equal(by('REWE').status, 'ignored', 'Supermarkt ohne Rückfrage privat'); assert.equal(aiCalls[0].apiKey, 'sk-ant-test');
  assert.ok(!JSON.stringify(aiCalls[0].txs).includes('DE02120300000000202051'), 'IBANs gehen nicht an die KI');

  // Erneuter Abruf legt nichts doppelt an
  assert.equal((await bank('/fetch', {})).fetched, 0);

  // Buchen nach Bestätigung
  const hosting = by('Hostinger');
  let done = await bank('/book', { items: [
    { id: hosting.id, decision: { ...hosting.suggestion, share: 50 } },
    { id: by('Unbekannt').id, decision: { kind: 'expense', description: 'x', category: 'Sonstiges', share: 100 } }
  ] });
  assert.equal(done.booked, 1); assert.equal(done.ignored, 0); assert.equal(done.errors.length, 1); assert.match(done.errors[0], /Eingang kann keine Ausgabe/);
  const entries = await api('/api/entries');
  const host = entries.find(e => e.description === 'Hostinger Webhosting');
  assert.equal(host.amount, 714); assert.equal(host.type, 'expense'); assert.match(host.note, /Bankumsatz .* Hostinger International · HC-123 · 14,27 €, davon 50 % geschäftlich/);
  assert.ok(entries.some(e => e.id === 'payment:bank-' + by('Anna').id && e.amount === 50000));
  // Doppeltes Buchen ist ausgeschlossen
  done = await bank('/book', { items: [{ id: by('Anna').id, decision: by('Anna').suggestion }] }); assert.equal(done.booked, 0); assert.match(done.errors[0], /schon erledigt/);
  // Ignoriertes lässt sich wieder öffnen
  await bank('/' + by('REWE').id + '/reopen', {});
  s = await bank(''); assert.equal(s.transactions.find(t => t.id === by('REWE').id).status, 'open');
  assert.ok(!s.invoices.length, 'bezahlte Rechnung ist nicht mehr offen');

  // Tageslimit der Bank
  rateLimited = true; await assert.rejects(() => bank('/fetch', {}), /keine weiteren Abrufe/); rateLimited = false;
  assert.match((await bank('')).lastError, /keine weiteren Abrufe/);

  // Rückkehr-Route ist vom Origin-Schutz ausgenommen, aber nur als GET
  await assert.rejects(() => send('/api/local/bank/fetch', undefined, { method: 'POST', headers: { Origin: 'https://example.com' } }), /akzeptiert/);

  // Trennen
  await bank('/disconnect', {}); assert.ok(calls.some(x => x.method === 'DELETE' && x.path === '/sessions/sess-1'));
  assert.equal((await bank('')).connected, false);
  // Weiterleitungsseite: nur bekannte Ports, nur die nötigen Felder
  const page = fs.readFileSync(path.join(root, 'website/klarbuch-bank/index.html'), 'utf8');
  assert.match(page, /kb\(8787\|8789\|8794\)/); assert.match(page, /127\.0\.0\.1/); assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|sendBeacon/);
  // Entscheidung aus der KI-Liste: privat oder geschäftlich mit Anteil
  {
    const add = (sign, amount, party) => {
      const id = addTx(db, sign, { amount, party, text: 'Test' }), at = new Date().toISOString();
      db.prepare("INSERT INTO ai_notes (id,created,kind,title,text,tx_id,status,updated) VALUES (?,?,'frage','t','x',?,'open',?)").run(id.slice(0, 24), at, id, at);
      return id.slice(0, 24);
    };
    const nInternet = add('a', -4000, 'Vodafone Internet'), nPrivate = add('b', -1299, 'Netflix');
    let list = (await bank('/notes'));
    const ni = list.notes.find(n => n.id === nInternet); assert.equal(ni.txStatus, 'open'); assert.equal(ni.txAmount, -4000); assert.ok(list.categories.expense.length);
    await bank('/notes/' + nInternet + '/decide', { decision: { kind: 'expense', description: 'Internet', category: list.categories.expense[0], share: 20 } });
    const e = (await api('/api/entries')).find(x => x.description === 'Internet'); assert.equal(e.amount, 800, 'nur 20 % gebucht');
    await bank('/notes/' + nPrivate + '/decide', { decision: { kind: 'private', reason: 'Privat' } });
    list = (await bank('/notes'));
    assert.equal(list.notes.find(n => n.id === nPrivate).txStatus, 'ignored'); assert.equal(list.notes.find(n => n.id === nPrivate).status, 'done'); assert.equal(list.notes.find(n => n.id === nInternet).txStatus, 'booked');
    await assert.rejects(() => bank('/notes/' + nPrivate + '/decide', { decision: { kind: 'private' } }), /schon erledigt/);
  }
  // Lesewege der neuen Oberfläche: erledigte Umsätze durchsuchen, einzelner Umsatz mit Buchung
  {
    const all = await bank('/erledigt'); assert.ok(all.transactions.every(t => ['booked', 'ignored'].includes(t.status))); assert.equal(all.total, all.transactions.length);
    assert.deepEqual(all.transactions.map(t => t.date), all.transactions.map(t => t.date).sort().reverse(), 'neueste zuerst');
    assert.equal((await bank('/erledigt?limit=1')).transactions.length, 1); assert.equal((await bank('/erledigt?limit=1')).total, all.total);
    const sum = async kind => (await bank('/erledigt?art=' + kind)).total; assert.equal(await sum('gebucht') + await sum('privat') + await sum('erfasst'), all.total, 'jeder Umsatz hat genau eine Art');
    const hit = await bank('/erledigt?q=' + encodeURIComponent('hostinger 14,27')); assert.deepEqual(hit.transactions.map(t => t.id), [hosting.id]);
    assert.equal((await bank('/erledigt?q=gibtesnicht')).total, 0);
    const one = await bank('/umsatz/' + hosting.id); assert.equal(one.transaction.id, hosting.id); assert.equal(one.entry.amount, 714); assert.equal(one.entryId, one.entry.id);
    assert.equal((await bank('/umsatz/' + 'b'.repeat(32))).entry, null, 'privat: keine Buchung');
    await assert.rejects(() => bank('/umsatz/' + '9'.repeat(32)), /gibt es nicht mehr/);
    assert.ok(!JSON.stringify([all, one]).includes('DE02120300000000202051'), 'volle IBAN bleibt auf dem Server');
  }
  // Klar private Umsätze und bekannte Geschäftsabos werden ohne Rückfrage sortiert
  {
    const add = (sign, amount, party, text) => addTx(db, sign, { amount, party, text });
    add('c', -1275, 'Beispielverband e.V.', 'Beitrag'); add('d', 15000, 'Beispielamt Service-Haus', 'Zuschuss'); add('e', 124230, 'Beispiel Ruecklage', '');
    add('f', 90000, 'Muster-Wach GmbH', 'Lohn'); add('1', -2900, 'PayPal Europe', 'Seohelfer Muster Marketing'); add('2', -999, 'AMAZON EU', 'Bestellung');
    const known = add('4', -1500, 'Muster Marketing Digital LLC', 'Abo');
    await bank('/book', { items: [{ id: known, decision: { kind: 'expense', description: 'Seohelfer schon da', category: 'Software & Abos', share: 100 } }] });
    add('3', -1500, 'PayPal Europe', 'Muster Marketing Digital Seohelfer');
    const r = await bank('/sort-obvious', {}); assert.equal(r.privat, 5, '4 neue + der wieder geöffnete REWE-Einkauf'); assert.equal(r.booked, 1); assert.deepEqual(r.errors, []);
    assert.equal(db.prepare("SELECT status FROM bank_transactions WHERE id=?").get('2'.repeat(32)).status, 'open', 'Einkäufe bleiben eine Frage');
    assert.equal((await api('/api/entries')).find(x => x.description.startsWith('Seohelfer (')).amount, 2900);
    assert.equal(db.prepare('SELECT status FROM bank_transactions WHERE id=?').get('3'.repeat(32)).status, 'open', 'schon gebuchtes Abo wird nicht doppelt gebucht');
  }
  console.log('Bankanbindung: alle Prüfungen bestanden');
} finally { close(); }
