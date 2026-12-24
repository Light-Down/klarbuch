// Bankkonto-Seite: lesbare Kurzfassung je Umsatz statt rohem Verwendungszweck.
import assert from 'node:assert/strict';
import { readable, tidyText } from '../server/bank/readable.ts';
import { fxCandidates } from '../server/receipts/receipt-ai.ts';

const paypal = 'PayPal Europe S.a.r.l. et Ci';
const apple = readable({ party: paypal, amount: -99, text: '1050000000004/PP.7491.PP/. Apple Services, Ihr Einkauf bei Apple Services PayPal Europe S.a.r.l. et Cie S.C.A 1050000000004/PP.7491.PP/. Apple Se rvices, Ihr Einkauf bei Apple Servi ces End-to-End-Ref.: 1050000000004 Mandatsref: MANDAT0000TST Gläubiger-ID: LU96ZZZ0000000000000000058 SEPA-BASISLASTSCHRIFT wiederholend' }, { kind: 'expense', description: 'Apple Services Abo', category: 'Software & Abos', share: 100 });
assert.deepEqual(apple, { title: 'Apple Services', what: 'Abo', via: 'PayPal', recurring: true });

const claude = readable({ party: paypal, amount: -2142, text: '1050000000003/. ANTHROPIC. CLAUDE SUB , Ihr Einkauf bei ANTHROPIC. CLAUDE SUB PayPal Europe S.a.r.l. et Cie S.C.A 1050000000003/. ANTHROPIC. CLAUDE S UB , Ihr Einkauf bei ANTHROPIC. CLA UDE SUB End-to-End-Ref.: 1050000000003 Mandatsref: MANDAT0000TST Gläubiger-ID: LU96ZZZ0000000000000000058 SEPA-BASISLASTSCHRIFT wiederholend' }, null);
assert.equal(claude.title, 'Claude (Anthropic)'); assert.equal(claude.what, 'Abo'); assert.equal(claude.via, 'PayPal');

const weber = readable({ party: 'David Muster', amount: 10470, text: 'RE-2026-0021 David Muster RE-2026-0021 PIT: Freibetragsrelevant End-to-End-Ref.: NOTPROVIDED Kundenreferenz: NSCT2612090011480000000000000000002' }, { kind: 'skip', reason: 'Schon gebucht: „Zahlung RE-2026-0021 · David Muster“ am 09.12.2026.' });
assert.equal(weber.title, 'David Muster'); assert.equal(weber.what, 'Kundenzahlung RE-2026-0021');

const inv = readable({ party: 'Lisa Muster', amount: 30000, text: 'Anzahlung Hochzeit RE-2026-0030' }, { kind: 'invoice', number: 'RE-2026-0030' });
assert.equal(inv.what, 'Kundenzahlung RE-2026-0030');
assert.equal(readable({ party: 'Max Muster', amount: -5000, text: 'Erstattung Auslagen' }, { kind: 'skip', reason: 'Schon gebucht: „Auslagen“ am 03.12.2026.' }).what, 'Schon gebucht am 03.12.');

// Keine Referenzen, Mandate oder IBANs in der Kurzfassung.
const t = tidyText('Miete Dezember End-to-End-Ref.: 99887766 Mandatsref: ABC123XYZ Gläubiger-ID: DE98ZZZ09999999999 DE89370400440532013000');
assert.equal(t, 'Miete Dezember');
// Belege in Fremdwährung: passende Abbuchung desselben Anbieters finden.
const usd = { currency: 'USD', gross: 595 }, draft = { date: '2026-12-09', gross: 0, vendor: 'Anthropic Ireland, Limited' };
const rows = [{ id: 'a', date: '2026-12-10', amount: -508, party: 'PayPal', text: 'Ihr Einkauf bei ANTHROPIC' }, { id: 'b', date: '2026-12-10', amount: -508, party: 'Rewe', text: '' }, { id: 'c', date: '2026-12-30', amount: -508, party: 'Anthropic', text: '' }, { id: 'd', date: '2026-12-10', amount: -5000, party: 'Anthropic', text: '' }];
assert.deepEqual(fxCandidates(draft, usd, rows).map(x => x.id), ['a']);
assert.deepEqual(fxCandidates({ ...draft, gross: 500 }, usd, rows), []);
assert.deepEqual(fxCandidates(draft, { currency: 'EUR', gross: 595 }, rows), []);
console.log('Bankkonto Kurzfassung und Belege in Fremdwährung: alle Prüfungen bestanden');
