// Bekannte Absender ohne KI, Beispiele für Jev und die Decisions-Anfrage mit zweiter Frage (geschäftlich/privat/anteilig).
import assert from 'node:assert/strict';
import { senderKey, deriveRules, ruleFor, examplesFrom } from '../server/receipts/mail-rules.ts';
import { decisionBody, readAnswers } from '../server/ai/stage.ts';

assert.equal(senderKey('Rechnungsstelle Host <noreply@mail.host.de>', 'Ihre Rechnung ist da'), 'host.de');
assert.equal(senderKey('PayPal <service@paypal.de>', 'Beleg für Ihre Zahlung an Beispiel GmbH...'), 'paypal.de|beispiel gmbh');
assert.equal(senderKey('"X" <invoice+statements@stripe.com>', 'Your receipt from Beispiel Labs, Inc. #12-34'), 'stripe.com|beispiel labs');

const rows = [
  { von: 'a <r@host.de>', betreff: 'Rechnung 1', messageId: '1', art: 'geschaeftlich' },
  { von: 'a <r@host.de>', betreff: 'Rechnung 2', messageId: '2', art: 'geschaeftlich' },
  { von: 'a <r@host.de>', betreff: 'Rechnung 3', messageId: '2b', art: 'geschaeftlich' },
  { von: 'p <s@paypal.de>', betreff: 'Dein Beleg für deinen Einkauf mit der PayPal Card', messageId: '6', art: 'geschaeftlich' },
  { von: 'p <s@paypal.de>', betreff: 'Dein Beleg für deinen Einkauf mit der PayPal Card', messageId: '7', art: 'geschaeftlich' },
  { von: 'p <s@paypal.de>', betreff: 'Dein Beleg für deinen Einkauf mit der PayPal Card', messageId: '8', art: 'geschaeftlich' },
  { von: 'p <s@paypal.de>', betreff: 'Beleg für Ihre PayPal-Zahlung', messageId: '3', art: 'privat' },
  { von: 'p <s@paypal.de>', betreff: 'Beleg für Ihre PayPal-Zahlung', messageId: '4', art: 'geschaeftlich' },
  { von: 's <x@shop.de>', betreff: 'Bon', messageId: '5', art: 'privat' },
  { von: 's <x@shop.de>', betreff: 'Bon', messageId: '5', art: 'privat' } // doppelt eingelesen zählt einmal
];
const rules = deriveRules(rows);
assert.deepEqual(ruleFor(rules, 'b <x@host.de>', 'Neue Rechnung'), { key: 'host.de', art: 'geschaeftlich', n: 3 });
assert.equal(ruleFor(rules, 'p <s@paypal.de>', 'Beleg für Ihre PayPal-Zahlung'), null, 'gemischt: KI entscheidet');
assert.equal(ruleFor(rules, 's <x@shop.de>', 'Bon'), null, 'nur ein Fall: noch keine Regel');
assert.equal(ruleFor(rules, 'p <s@paypal.de>', 'Dein Beleg für deinen Einkauf mit der PayPal Card'), null, 'Zahlungsdienst ohne Empfänger: keine Regel');
assert.equal(ruleFor(deriveRules(rows, { exclude: new Set(['1']) }), 'b <x@host.de>', 'R'), null, 'ausgeschlossene Fälle lernen nicht mit');
assert.ok(examplesFrom(rows).length >= 2);

const body = decisionBody({ model: 'm', payload: { betreff: 'x' }, art: true, rules: 'Handy 20 %', examples: [{ von: 'v', betreff: 'b', beleg: true, art: 'anteilig' }] });
assert.equal(body.questions.art.type, 'choice');
assert.deepEqual(Object.keys(body.questions.art.criteria), ['geschaeftlich', 'privat', 'anteilig']);
assert.match(body.questions.is_receipt.instructions, /Handy 20 %/);
assert.match(body.questions.is_receipt.instructions, /→ Beleg, anteilig/);
assert.equal(decisionBody({ model: 'm', payload: {} }).questions.art, undefined);
assert.deepEqual(readAnswers({ answers: { is_receipt: { type: 'noul', noul: 0.9 }, art: { type: 'choice', choice: 'privat', probabilities: { privat: 0.8 } } }, usage: { cost: 0.1 } }), { p: 0.9, art: 'privat', artConfidence: 0.8, usd: 0.1 });
assert.throws(() => readAnswers({ answers: { is_receipt: { type: 'refusal' } } }));
console.log('mail-rules ok');
