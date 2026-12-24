// Belege per E-Mail: MIME lesen, IMAP-Dialog, Abholen, KI-Auslesen und Anhängen an die passende Buchung.
import assert from 'node:assert/strict';
import net from 'node:net';
import { imapClient, parseMail, receiptFiles } from '../server/receipts/mail-receipts.ts';
import { berlinDate } from '../server/store/storage.ts';
import { entryForm, klarbuch, memoryVault } from './fixtures/klarbuch.mjs';

const pdfBytes = label => Buffer.from(`%PDF-1.4\n% ${label} ${'x'.repeat(400)}\n%%EOF`);
const lines = (...parts) => Buffer.from(parts.flat().join('\r\n'), 'latin1');
const adobeFrom = `=?UTF-8?B?${Buffer.from('Adobe Systems Software Ireland').toString('base64')}?= <mail@mail.adobe.com>`;
/** Mail mit PDF im Anhang, verschachtelt wie von echten Absendern. id ist auch der Inhalt des PDF. */
const pdfMail = (subject, id, file = 'Rechnung.pdf', from = adobeFrom) => lines(
  'From: ' + from, `Subject: =?UTF-8?Q?${subject.replace(/ /g, '_')}?=`, 'Date: Tue, 17 Nov 2026 09:00:00 +0000', `Message-ID: <${id}>`, 'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="AAA"', '', '--AAA', 'Content-Type: multipart/alternative; boundary="BBB"', '',
  '--BBB', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Danke f=C3=BCr Ihren Einkauf', '--BBB--', '',
  '--AAA', 'Content-Type: application/pdf', `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(file)}`, 'Content-Transfer-Encoding: base64', '',
  pdfBytes(id).toString('base64').replace(/.{76}/g, '$&\r\n'), '--AAA--', '',
);
const textMail = (from, subject, id, body, { html = false, unsubscribe = false } = {}) => lines(
  'From: ' + from, 'Subject: ' + subject, `Message-ID: <${id}>`, unsubscribe ? ['List-Unsubscribe: <mailto:x@y>'] : [],
  `Content-Type: text/${html ? 'html' : 'plain'}; charset=utf-8`, '', body,
);
const htmlBody = '<p>Hallo ' + 'Betrag 27,98 EUR '.repeat(20) + '</p>', plainBody = 'Hallo ' + 'x'.repeat(300);
const hostinger = textMail('Hostinger <billing@hostinger.com>', 'Your invoice H-1', 'h1',
  `<html><head><style>x{}</style></head><body><h1>Invoice</h1><p>Total ${'EUR 14.27 '.repeat(30)}</p><script>alert(1)</script></body></html>`, { html: true });

// Nachgebautes Gmail: Label „Klarbuch“ und Posteingang. Es merkt sich, wonach gesucht und was ganz geladen wurde.
const mailbox = { Klarbuch: [], INBOX: [] }, asked = { Klarbuch: [], INBOX: [] };
let loaded = [], loginOk = true, answer, haiku = { is_receipt: true, reason: '' }, haikuCalls = 0;
function imapFactory() {
  let folder;
  return {
    async open() {},
    async login() { if (!loginOk) throw Object.assign(Error('Invalid credentials'), { imap: 'NO [AUTHENTICATIONFAILED] Invalid credentials' }); },
    async select(name) { folder = name; return { uidValidity: 7 }; },
    async search(from) { asked[folder].push(from); return mailbox[folder].map((_, i) => i + 1).filter(uid => uid >= from); },
    async searchSince(day) { asked[folder].push('seit ' + day); return mailbox[folder].flatMap((mail, i) => mail.day >= day ? [i + 1] : []); },
    async fetch(uid) { if (folder === 'INBOX') loaded.push(uid); return mailbox[folder][uid - 1].raw; },
    async fetchHeader(uid) { const { raw } = mailbox[folder][uid - 1]; return raw.subarray(0, raw.indexOf('\r\n\r\n') + 4); },
    async close() {},
  };
}
const renderPdf = async html => { assert.ok(!/<script/i.test(html), 'keine Skripte im Mail-PDF'); return pdfBytes('html-' + html.length); };
const { api, services, db, origin, close } = klarbuch({
  name: 'mail', financeOptions: { apiKey: async () => null }, mailOptions: { vault: memoryVault(), imapFactory, renderPdf },
  receiptAiOptions: { vault: memoryVault({ anthropic: 'sk-ant-test' }), extractorFactory: () => async () => ({ result: answer, model: 'claude-haiku-5-5', usage: {} }) },
  assistOptions: { clientFactory: () => async () => { haikuCalls++; return { data: haiku, usage: {} }; } },
});
services.structure(berlinDate().slice(0, 4));

const base = '/api/local/mail-receipts', setup = body => api(base + '/settings', body);
/** Ein Abruf von Hand samt Einlesen, danach der Zustand der Seite. */
async function fetchMails() {
  Object.assign(asked, { Klarbuch: [], INBOX: [] });
  loaded = [];
  haikuCalls = 0;
  await api(base + '/run', {});
  let state = await api(base);
  for (; state.running; state = await api(base)) await new Promise(next => setTimeout(next, 5));
  await services.receiptAi.settled();
  return state;
}
const entry = async (description, amount, date) => (await api('/api/entries', entryForm({ description, amount, date }))).id;
const count = (from, ...values) => db.prepare('SELECT COUNT(*) n FROM ' + from).get(...values).n, drafts = () => count('receipt_drafts');
const fromMail = id => db.prepare("SELECT origin FROM receipt_drafts WHERE json_extract(origin,'$.messageId')=?").get(`<${id}>`);
const adobe = {
  is_receipt: true, direction: 'expense', document_type: 'Abo-Beleg', vendor: 'Adobe', invoice_number: 'IEN123', invoice_date: '2026-11-17', currency: 'EUR',
  gross_total: 15.46, net_total: 12.99, vat_total: 2.47, vat_rate: 19, description: 'Adobe Creative Cloud Foto-Abo', category: 'Software & Abos',
  business_share: 100, share_reason: 'Geschäftlich', confidence: 'hoch', hints: '',
};
try {
  // MIME: verschachtelt, Base64, Dateiname nach RFC 2231, kodierter Betreff und Absender
  const mail = parseMail(pdfMail('Ihre Rechnung f=C3=BCr November', 'a', 'Rechnung Nov ü.pdf')), [file, ...more] = receiptFiles(mail);
  assert.equal(mail.subject, 'Ihre Rechnung für November');
  assert.match(mail.from, /^Adobe Systems Software Ireland </);
  assert.equal(mail.parts.find(part => part.type === 'text/plain').data.toString(), 'Danke für Ihren Einkauf');
  assert.deepEqual([file.name, more], ['Rechnung Nov ü.pdf', []]);
  assert.ok(file.bytes.equals(pdfBytes('a')));
  const [page, ...none] = receiptFiles(parseMail(hostinger));
  assert.deepEqual([page.type, none], ['text/html', []]);
  assert.ok(!/<script|<style/i.test(page.html));
  assert.match(page.html, /billing@hostinger\.com/);

  // IMAP-Dialog gegen einen nachgebauten Server: Literale, Anführungszeichen im Passwort, nur lesen (PEEK)
  const raw = pdfMail('Test', 'imap'), seen = [];
  const replies = [
    [/^LOGIN/, [], 'OK logged in'],
    [/^SELECT/, ['* 3 EXISTS\r\n* OK [UIDVALIDITY 42] x\r\n'], 'OK [READ-WRITE] done'],
    [/^UID SEARCH/, ['* SEARCH 5 9\r\n'], 'OK'],
    [/^UID FETCH/, [`* 1 FETCH (UID 5 BODY[] {${raw.length}}\r\n`, raw, ')\r\n'], 'OK'],
    [/^LOGOUT/, ['* BYE\r\n'], 'OK'],
  ];
  const server = net.createServer(socket => {
    let buffer = '';
    socket.write('* OK ready\r\n');
    socket.on('data', data => {
      const received = (buffer + data).split('\r\n');
      buffer = received.pop();
      for (const line of received) {
        const [, tag, command] = line.match(/^(\S+) (.*)$/), [, parts, status] = replies.find(([pattern]) => pattern.test(command));
        seen.push(command);
        for (const part of parts) socket.write(part);
        socket.write(`${tag} ${status}\r\n`);
        if (command === 'LOGOUT') socket.end();
      }
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const client = imapClient({ host: 'x', connect: () => net.connect(server.address().port, '127.0.0.1') });
  await client.open();
  await client.login('mark@example.com', 'ab"c\\d');
  assert.equal((await client.select('Klarbuch')).uidValidity, 42);
  assert.deepEqual(await client.search(5), [5, 9]);
  assert.ok((await client.fetch(5)).equals(raw));
  await client.close();
  server.close();
  assert.ok(seen.includes('LOGIN "mark@example.com" "ab\\"c\\\\d"'));
  assert.ok(seen.some(line => line.includes('BODY.PEEK[]')), 'Mails bleiben ungelesen');
  assert.ok(!seen.some(line => /STORE|EXPUNGE|DELETE|COPY|MOVE/.test(line)), 'nichts wird verändert');

  // Einrichten: nur über die Seite, Passwort-Format, nie zurück an den Browser
  await assert.rejects(services.route(new Request(origin + base + '/settings', { method: 'POST', body: '{"user":"a@b.de"}' })), /akzeptiert/);
  await assert.rejects(setup({ password: 'kurz' }), /16 Buchstaben/);
  await assert.rejects(setup({ folder: 'Belege ü' }), /Umlaute/);
  let state = await setup({ user: 'Inhaber@example.com', password: 'abcd efgh ijkl mnop', enabled: true });
  assert.deepEqual([state.user, state.passwordStored], ['inhaber@example.com', true]);
  assert.ok(!JSON.stringify(state).includes('abcd'));

  // Abbuchung ohne Beleg, dazu zwei Mails: Adobe passt. Hostinger bekommt dieselbe KI-Antwort, aber die Buchung hat
  // dann schon einen Beleg: bleibt als Entwurf.
  const adobeEntry = await entry('Adobe · Creative Cloud Foto-Abo', '15.46', '2026-11-18');
  await entry('IONOS · Domain', '1.50', '2026-11-24');
  mailbox.Klarbuch.push({ raw: pdfMail('Ihre Adobe-Rechnung', 'adobe') }, { raw: hostinger });
  answer = adobe;
  state = await fetchMails();
  assert.deepEqual([state.lastResult.mails, state.lastError], [2, null]);
  const attached = db.prepare('SELECT * FROM entries WHERE id=?').get(adobeEntry);
  assert.ok(attached.file_key, 'Beleg hängt an der Adobe-Buchung');
  assert.deepEqual([attached.amount, attached.description], [1546, 'Adobe · Creative Cloud Foto-Abo'], 'Buchung selbst bleibt gleich');
  assert.equal(count("audit_events WHERE entity_id=? AND reason LIKE 'Beleg aus E-Mail%'", adobeEntry), 1);
  assert.equal(count("ai_notes WHERE kind='gebucht' AND title LIKE '%Adobe%'"), 1);
  const ready = (await api('/api/local/receipt-ai')).drafts.filter(draft => draft.status === 'ready');
  assert.deepEqual(ready.map(draft => draft.origin.kind), ['mail']);

  // Zweiter Lauf holt nur Neues; dieselbe Datei wird nicht doppelt eingelesen
  mailbox.Klarbuch.push({ raw: pdfMail('Nochmal Adobe', 'adobe') });
  await fetchMails();
  assert.deepEqual(asked.Klarbuch, [3]);
  assert.equal(drafts(), 2, 'Dublette übersprungen');

  // Mehrdeutig: zwei gleiche Abbuchungen ohne Anbieter-Treffer werden nicht geraten
  await entry('Lastschrift A', '9.99', '2026-11-10');
  await entry('Lastschrift B', '9.99', '2026-11-12');
  answer = { ...adobe, vendor: 'Unbekannt GmbH', gross_total: 9.99, invoice_date: '2026-11-11', description: 'Abo' };
  mailbox.Klarbuch.push({ raw: pdfMail('Abo', 'unklar') });
  await fetchMails();
  assert.equal(count("entries WHERE description LIKE 'Lastschrift%' AND file_key IS NOT NULL"), 0);
  assert.equal(count("ai_notes WHERE kind='frage' AND title LIKE 'Welche Buchung%'"), 1);

  // Ganzer Posteingang (ohne Label): billiger Filter, dann Haiku, Label-Mails nicht doppelt, nicht rückwirkend
  const colleague = 'Kollege <k@example.org>', inbox = mailbox.INBOX;
  inbox.push(
    { day: '2026-11-20', raw: textMail('Alt <alt@example.org>', 'Rechnung Oktober', 'alt1', plainBody) }, // vor dem Startdatum
    { day: '2026-12-02', raw: textMail('Shop <news@shop.de>', '20 % Rabatt auf deine nächste Bestellung', 'n1', htmlBody, { html: true, unsubscribe: true }) }, // Newsletter
    { day: '2026-12-08', raw: textMail('Vodafone <info@vodafone.example>', 'Deine Kabel-Rechnung vom 07.12.2026 steht im Internet bereit', 'v1', htmlBody, { html: true, unsubscribe: true }) }, // ohne Anhang → Haiku
    { day: '2026-12-09', raw: pdfMail('Unterlagen', 'scan1', 'Rechnung_4711.pdf', colleague) }, // Anhang mit Rechnungsnamen
    { day: '2026-12-09', raw: textMail('Ich <rechnung@meinefirma.example>', 'Anzahlungsrechnung RE-1', 'own1', plainBody) }, // eigene Ausgangsrechnung: ignorieren
    { day: '2026-12-10', raw: textMail('Oma <oma@example.org>', 'Hallo', 'p1', plainBody) }, // privat: nicht laden
    { day: '2026-12-10', raw: pdfMail('Fotos', 'fotos1', 'Urlaub.pdf', colleague) }, // Anhang ohne Belegnamen: laden, aber kein Beleg
    { day: '2026-12-10', raw: pdfMail('Ihre Adobe-Rechnung', 'adobe') }, // schon übers Label eingelesen (gleiche Message-ID)
  );
  state = await setup({ inbox: true, ignoreFrom: ['@meinefirma.example'] });
  assert.deepEqual([state.inbox, state.ignoreFrom], [true, ['@meinefirma.example']]);
  const before = drafts();
  answer = { ...adobe, vendor: 'Vodafone', invoice_number: 'K-1', gross_total: 27.98, invoice_date: '2026-12-07', description: 'Kabel' };
  const { inboxResult: { cheapSkipped, known, imported, notReceipt } } = await fetchMails();
  assert.deepEqual(asked.INBOX, ['seit 2026-12-01'], 'erster Lauf: ab Startdatum, nicht der ganze Posteingang');
  assert.deepEqual(loaded.sort(), [3, 4, 7], 'nur Vodafone, Scan mit Rechnungsnamen und die Mail mit Anhang ganz geladen');
  assert.equal(cheapSkipped, 3, 'Newsletter, eigene Rechnung, private Mail ohne KI aussortiert');
  assert.equal(known, 1, 'Label-Mail nicht doppelt');
  assert.equal(haikuCalls, 1, 'nur die Mail ohne Beleg-Anhang geht an Haiku');
  assert.deepEqual([imported, notReceipt, drafts()], [2, 1, before + 2]);
  assert.equal(JSON.parse(fromMail('v1').origin).via, 'posteingang');

  // Zweiter Lauf: nur Neues; Haiku sagt „kein Beleg“ → nichts eingelesen
  inbox.push({ raw: textMail('Paket <p@versand.example>', 'Deine Bestellung ist unterwegs', 'ship1', htmlBody, { html: true }) });
  haiku = { is_receipt: false, reason: 'Versandinfo' };
  state = await fetchMails();
  assert.deepEqual([asked.INBOX, loaded, state.inboxResult.aiSkipped, drafts()], [[inbox.length], [inbox.length], 1, before + 2]);
  haiku = { is_receipt: true, reason: '' };

  // Haiku-Tageslimit erreicht: Mail bleibt liegen (Stand rückt nicht vor) und kommt beim nächsten Mal dran
  const { usage } = services.assist;
  Object.assign(usage, { day: berlinDate(), calls: 300 });
  inbox.push({ raw: textMail('Shop <s@shop.example>', 'Zahlungsbestätigung', 'pay1', htmlBody, { html: true }) });
  assert.equal((await fetchMails()).inboxResult.postponed, true);
  usage.calls = 0;
  await fetchMails();
  assert.deepEqual(asked.INBOX, [inbox.length], 'die liegengebliebene Mail wird erneut angesehen');
  assert.ok(fromMail('pay1'));

  // Falsches App-Passwort: verständlicher Fehler
  loginOk = false;
  assert.match((await fetchMails()).lastError, /App-Passwort/);
  console.log('PASS: Belege per E-Mail');
} finally { close(); }
