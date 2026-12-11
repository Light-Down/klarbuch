// Beispielumsätze für die Finanzen-Tests und die Vorschau. Aufbau wie echte Kontoumsätze (PayPal-Text, Kartenzahlung,
// Rücklastschrift, kontointerne Umbuchung), aber frei erfundene Personen und Beträge.
const pp = m => ['PayPal Europe S.a.r.l. et Cie S.C.A', '105' + String(Math.abs(m.length * 7919) % 1e10).padStart(10, '0') + '/PP.7491.PP/. ' + m + ', Ihr Einkauf bei ' + m + ' PayPal Europe S.a.r.l. et Cie S.C.A'];
const card = (shop, street) => [shop + ' ' + street, shop + '/' + street + '/Musterstadt 2026-11-06T21:31:36 KFN 4 VJ 0000 Kartenzahlung'];
export function sampleRows() {
  const rows = []; let n = 0;
  const add = (date, amount, [party, text]) => rows.push({ id: String(++n).padStart(32, '0'), account: 'konto-1', date, amount, currency: 'EUR', party, iban: '', text, status: 'open', suggestion: null, decision: null, result: null });
  for (const m of ['2026-10', '2026-11', '2026-12']) {
    const d = x => m + '-' + String(x).padStart(2, '0'), dec = m === '2026-12';
    add(d(1), -50000, ['Hannelore Beispiel', 'Miete ' + m + ' Wohnung 3 Hannelore Beispiel']);
    add(d(1), -6200, ['Beispielstrom GmbH', 'A-00000000-Strom Beispielstrom GmbH']);
    add(d(1), -779, ['R+V Allgemeine Versicherung Aktien', '10000000004 Beitrag Vers. / 7.79 Folgeb. 01.' + m.slice(5)]);
    add(d(2), -995, ['AUDIBLE GMBH', 'D01-0000000 Audible Gmbh']);
    add(d(3), -1100, pp('TEXTBOT SUBSCR'));
    add(d(3), -460, pp('NETZBRUECKE INC.'));
    add(d(8), -1427, pp('Hostinger International Limited')); add(d(8), -1427, pp('Hostinger International Limited'));
    add(d(8), -2142, pp('ANTHROPIC. CLAUDE SUB'));
    add(d(8), -279, ['Prepaidix Germany GmbH, Musterstadt', 'Prepaidix Germany GmbH, Musterstadt DE Karte Nr. 0000 Kartenzahlung']);
    add(d(10), -500, pp('Muster Marketing, LLC'));
    if (!dec) { add(d(12), -1500, ['mobilfix - eine Beispielmarke', 'mobilfix Kundennummer 1000000001 Rechnung 1000000002']); add(d(13), -899, pp('Klangkiste')); add(d(17), -1546, pp('Adobe Systems Software Ireland LTD')); add(d(19), -2798, ['Vodafone West GmbH', 'VODAFONE WEST GMBH KDNR.1000000006 RGN 00100000007']); add(d(19), -1400, pp('Textbot Ireland Limited')); }
    for (const x of dec ? [2, 9] : [4, 11, 18, 25]) add(d(x), -99, pp('Apple Services'));
    for (const x of dec ? [8] : [10, 24]) add(d(x), -1200, ['MUSKELWERK GmbH', 'MUSKELWERK Beitrag/01--0250 Loyalty-Member']);
    add(d(7), -3380, ['DB VERTRIEB GMBH', '6335.2026' + m.slice(5) + '.10000005 DB VERTRIEB TICKET']);
    for (const [x, a] of dec ? [[2, -623], [4, -422], [7, -1440], [10, -2916]] : [[3, -1625], [6, -1076], [9, -209], [12, -652], [16, -548], [19, -650], [23, -1115], [27, -1890]]) add(d(x), a, card(x % 2 ? 'REWE SAGT DANKE. 44652613' : 'LIDL SAGT DANKE', 'Musterstr. 12'));
    add(d(dec ? 3 : 9), -2675, ['Shell 0000 Musterstadt DE', 'Shell 0000//Musterstadt/DE 2026-11-06T14:52:24 KFN 4 Kartenzahlung']);
    add(d(dec ? 4 : 16), -3102, ['LOsteria Restaurant SE, Musterstadt', 'LOsteria Restaurant SE, Musterstadt DE Karte Nr. 0000 Kartenzahlung']);
    add(d(dec ? 2 : 14), -4892, card('ZARA-MUSTERSTADT', 'MUSTERGASSE 2'));
    add(d(dec ? 7 : 5), -5000, ['Sparkasse 00000000 Beispielstr. Fr', 'Sparkasse 00000000/Beispielstr./Mus 2026-12-05T18:35:58 KFN 1 VJ 0000 Bargeldauszahlung']);
    add(d(dec ? 1 : 16), -11500, ['Jonas Beispiel', 'Jonas Beispiel TESTDEFFXXX End-to-End-Ref.: MOB.']);
    if (!dec) add(d(26), 200000, ['Muster-Wach GmbH', 'LOHN / GEHALT ' + m.slice(5) + '/26 Muster-Wach GmbH']);
    if (!dec) add(d(27), 15000, ['Beispielamt Service-H', '6001, 01.' + m.slice(5) + '.2026 100000000003 Beispielamt']);
    add(d(9), 30000, ['BEISPIELIMBISS GBR', 'Lohn - Gehalt Abrechnung BEISPIELIMBISS GBR']);
    add(d(dec ? 1 : 16), 24430, ['Thea Muster', 'RE-2026-00' + (dec ? 18 : m === '2026-11' ? 16 : 11) + ' Thea Muster']);
    add(d(dec ? 9 : 30), -490, ['Kontoführung', 'Kontoführung Konto 532013000 EUR']);
  }
  // Nur November: Rücklastschrift (hin und zurück), ein Einzelkauf, eine kontointerne Umbuchung, ein 1-Cent-Hinweis.
  add('2026-11-24', -5299, ['MEDIA MARKT SAGT DANKE.', 'MEDIA MARKT SAGT DANKE. 200000000000000000000000001 ELV00000000']); add('2026-11-24', 5299, ['MEDIA MARKT SAGT DANKE.', 'MEDIA MARKT SAGT DANKE. 200000000000000000000000001 ELV00000000']);
  add('2026-11-10', -949, ['AMAZON PAYMENTS EUROPE S.C.A.', '303-0000000-0000000 AMZN Mktp DE']);
  add('2026-11-26', -30000, ['Umbuchung Guthaben', 'Umbuchung Guthaben auf Unterkonto']); add('2026-12-01', 30000, ['Beispiel Ruecklage', 'Beispiel Ruecklage Guthaben']);
  add('2026-11-30', 1, ['PAYONE GmbH', 'Testbuchung']);
  add('2026-11-24', -3990, ['Stichting Mollie Payments', 'Invoice 1238 - 1.00x Flexibel - Angebot Studio Beispielviertel via Mollie']);
  add('2026-12-03', -4018, pp('NMM Sp. z o.o.'));
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
