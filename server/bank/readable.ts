// Lesbare Kurzfassung je Umsatz für die Bankkonto-Seite: Titel = wer, was = wofür.
import { kindOf, merchantOf } from '../finance/finance.ts';
import { squash, type Suggestion, type Tx } from './shared.ts';

const NOISE = [
  /PayPal Europe S\.a\.r\.l\. et Cie S\.C\.A\.?/gi,
  /\/?PP\.\d+\.PP\/?/gi,
  /\d{4}-\d{2}-\d{2}T[\d:.]+/g,
  /\bKFN \d+ VJ \d+\b/gi,
  /(End-to-End-Ref\.?|Mandatsref\.?|Gl[äa]ubiger-ID|Kundenreferenz|Abwicklungskennung)\s*:?\s*\S+/gi,
  /\b[A-Z]{2}\d{2}[A-Z0-9]{12,30}\b/g,
  /\b[A-Z]{4}DE[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g,
  /\b(Ihr Einkauf bei|sagt danke|Kartenzahlung|Lastschrift|Folgeb\.?|SEPA-BASISLASTSCHRIFT|SEPA|wiederholend|einmalig|NOTPROVIDED|PIT|Freibetragsrelevant)\b/gi,
  /\S*\d{5,}\S*/g,
];
const plain = (word: string) => word.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
/** Rohtext ohne Referenzen, Mandats- und Gläubigernummern, IBAN/BIC und Wiederholungen des Händlernamens. */
export function tidyText(text: string, names: string[] = []) {
  const skip = names
      .join(' ')
      .split(/\s+/)
      .map(plain)
      .filter(word => word.length >= 3),
    seen = new Set<string>(),
    words: string[] = [];
  for (const raw of NOISE.reduce((rest, pattern) => rest.replace(pattern, ' '), String(text || '')).split(/[\s/]+/)) {
    const word = plain(raw);
    if (word.length < 2 || seen.has(word) || skip.some(name => word.includes(name) || name.includes(word))) continue;
    seen.add(word);
    words.push(raw.replace(/^[.,;:-]+|[.,;:-]+$/g, ''));
  }
  if (!words.some(word => word.replace(/[^a-zäöüß]/gi, '').length >= 4)) return '';
  const out = words.join(' ');
  return out.length > 70 ? out.slice(0, 68).trimEnd() + ' …' : out;
}
const firstSentence = (text: string) =>
  text
    .split(/(?<=[.!?])\s/)[0]!
    .replace(/\.\s*$/, '')
    .trim();

/** Wofür die Zahlung war, aus Rechnung oder Vorschlag. Leer, wenn beides nichts sagt. */
function purpose(tx: Tx, title: string, s: Suggestion | null) {
  const invoice = tx.text.match(/\b(?:RE|M|F)-?\d{4}-\d{2,5}\b/i)?.[0];
  if (tx.amount > 0 && (s?.kind === 'invoice' || invoice)) return ['Kundenzahlung', s?.number || invoice].filter(Boolean).join(' ');
  if (s?.kind === 'skip') {
    const booked = s.reason.match(/^Schon gebucht.*?am (\d{2}\.\d{2}\.)/);
    return booked ? 'Schon gebucht am ' + booked[1] : firstSentence(s.reason);
  }
  if (!s?.description) return s?.kind === 'private' ? firstSentence(s.reason) : '';
  let text = s.description.trim();
  if (squash(text).startsWith(squash(title)) && squash(text) !== squash(title))
    text = text
      .slice(title.length)
      .replace(/^[\s:·,\-–()]+/, '')
      .replace(/\)$/, '')
      .trim();
  return [squash(title), squash(tx.party)].includes(squash(text)) ? '' : text.charAt(0).toUpperCase() + text.slice(1);
}
/** Titel = Händler (bei PayPal der echte Händler). „what“ kommt aus Vorschlag, Rechnung oder bereinigtem Text. */
export function readable(tx: Tx, suggestion: Suggestion | null) {
  const { name, sub, via: channel } = merchantOf(tx),
    via: string = channel || '';
  const title: string = kindOf(tx) === 'intern' ? 'Umbuchung' : name && name !== 'Unbekannt' ? name : tx.party || 'Ohne Namen';
  const what = purpose(tx, title, suggestion) || tidyText(tx.text, [title, via, tx.party]) || (sub ? 'Abo' : '');
  return {
    title: title.slice(0, 60),
    what: what.slice(0, 90),
    via,
    recurring: tx.amount < 0 && (/wiederholend|folgeb/i.test(tx.text) || !!sub),
  };
}
