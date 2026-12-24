// @ts-nocheck
// Feste Regeln für Bankumsätze und eingelesene Belege: klar privat, bekannte Geschäftsabos mit festem Anteil,
// und Käufe, bei denen Klarbuch immer nachfragt. Die eigenen Regeln stehen in owner.local.json.
// Verglichen wird ohne Leer- und Sonderzeichen, Umlaute ohne Punkte (ü → u).
import { owner } from '../app/owner.ts';

export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
export const squash = s => norm(s).replace(/[^a-z0-9]/g, '');

export const PRIVATE_RULES = [
  ...owner.privateRules.map(([pattern, label]) => [new RegExp(pattern), label]),
  [/kontofuhrung|kontofuehrung|entgeltfur|entgeltfuer|rechnungsabschluss|abschlussposten/, 'Kontoführung des privaten Kontos'],
  [/umbuchung/, 'Umbuchung auf dem Konto'],
  [/rewe|edeka|aldi|lidl|penny|nettomarken|kaufland|tegut|alnatura|denns|dmdrogerie|rossmann|budni/, 'Einkauf im Supermarkt oder in der Drogerie'],
  [/handm|hennesmauritz|zara|primark|candaeurope|zalando|aboutyou|deichmann|tkmaxx|uniqlo|snipes|footlocker|peekcloppenburg/, 'Kleidung oder Schuhe'],
  [/versicherung|getsafe|allianz|hukcoburg|debeka|signaliduna|haftpflich/, 'Private Versicherung (keine gewerbliche Versicherung)'],
  [/rmv|deutschlandticket|vgf|dbvertrieb/, 'Nahverkehr (privat)'],
  [/lieferando|mcdonald|burgerking|subway|kfc|starbucks/, 'Essen oder Lieferdienst'],
];
// Geschäftsabos: { description, category, share, amounts? }. Mit amounts (in Cent) greift die Regel nur bei
// genau diesen Beträgen, z. B. wenn beim selben Anbieter auch private Käufe laufen.
export const BUSINESS_RULES = owner.businessRules.map(([pattern, booking]) => [new RegExp(pattern), booking]);
// Käufe, die geschäftlich oder privat sein können: nie automatisch, immer nachfragen.
export const ASK_RULES = (owner.askRules || []).map(([pattern, label]) => [new RegExp(pattern), label]);

// Kaufhäuser, in denen Privates und Arbeitsmittel gekauft werden (Amazon). Nichts davon wird von allein als privat
// abgelegt: Jeder Kauf bleibt offen, bis er geprüft ist. Nennt der Beleg ein Arbeitsmittel (work), wird zusätzlich gefragt.
export const MIXED_SHOPS = (owner.mixedShops || []).map(([pattern, label]) => [new RegExp(pattern), label]);
export const WORK_ITEMS = /kamera|camera|objektiv|stativ|tripod|gimbal|smallrig|topgriff|tophandle|blitzgerat|aufsteckblitz|softbox|studioleuchte|videoleuchte|mikrofon|microphone|speicherkarte|sdkarte|sdxc|cfexpress|externessd|ssdfestplatte|nvme|festplatte|usbstick|ladegerat|netzteil|charger|powerbank|usbhub|dockingstation|monitor|bildschirm|tastatur|computermaus|laptop|notebook|macbook|schreibtisch|burostuhl|burobedarf|drucker|toner|druckerpatrone|fotopapier|fachbuch|versandtasche|briefumschl/;
export const mixedShop = flat => MIXED_SHOPS.find(([re]) => re.test(flat))?.[1] || null;

const fits = (b, cents) => !Array.isArray(b.amounts) || !b.amounts.length || b.amounts.includes(Math.abs(Math.round(Number(cents) || 0)));
const businessOf = b => ({ description: b.description, category: b.category, share: b.share });

// Erste passende Regel für einen Text (Händler, Verwendungszweck oder Beleg) und Betrag in Cent.
// Beim Kaufhaus: immer Rückfrage mit mixed: true, work sagt, ob ein Arbeitsmittel im Text steht.
// { kind: 'private', reason } | { kind: 'business', description, category, share } | { kind: 'ask', reason } | null
export function ownerRule(text, cents, { flat = squash(text) } = {}) {
  const shop = mixedShop(flat);
  if (shop) { const work = WORK_ITEMS.test(flat); return { kind: 'ask', reason: shop + '-Kauf' + (work ? ', der fürs Geschäft sein könnte' : ''), mixed: true, work }; }
  for (const [re, reason] of PRIVATE_RULES) if (re.test(flat)) return { kind: 'private', reason };
  for (const [re, b] of BUSINESS_RULES) if (re.test(flat) && fits(b, cents)) return { kind: 'business', ...businessOf(b) };
  for (const [re, reason] of ASK_RULES) if (re.test(flat)) return { kind: 'ask', reason };
  return null;
}
