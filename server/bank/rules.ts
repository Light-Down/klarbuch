// Feste Regeln für Bankumsätze und eingelesene Belege: klar privat, bekannte Geschäftsabos mit festem Anteil,
// und Käufe, bei denen Klarbuch immer nachfragt. Die eigenen Regeln stehen in owner.local.json.
// Verglichen wird ohne Leer- und Sonderzeichen, Umlaute ohne Punkte (ü → u).
import { owner } from '../app/owner.ts';
import { squash } from './shared.ts';


interface Booking {
  description: string;
  category: string;
  share: number;
  amounts?: number[];
}
type Rule<T> = [RegExp, T];
const compiled = <T>(rules: [string, T][] = []): Rule<T>[] => rules.map(([pattern, value]) => [new RegExp(pattern), value]);
const firstMatch = <T>(rules: Rule<T>[], flat: string) => rules.find(([pattern]) => pattern.test(flat))?.[1] ?? null;

const PRIVATE_RULES: Rule<string>[] = [
  ...compiled<string>(owner.privateRules),
  [/kontofuhrung|kontofuehrung|entgeltfur|entgeltfuer|rechnungsabschluss|abschlussposten/, 'Kontoführung des privaten Kontos'],
  [/umbuchung/, 'Umbuchung auf dem Konto'],
  [
    /rewe|edeka|aldi|lidl|penny|nettomarken|kaufland|tegut|alnatura|denns|dmdrogerie|rossmann|budni/,
    'Einkauf im Supermarkt oder in der Drogerie',
  ],
  [
    /handm|hennesmauritz|zara|primark|candaeurope|zalando|aboutyou|deichmann|tkmaxx|uniqlo|snipes|footlocker|peekcloppenburg/,
    'Kleidung oder Schuhe',
  ],
  [/versicherung|getsafe|allianz|hukcoburg|debeka|signaliduna|haftpflich/, 'Private Versicherung (keine gewerbliche Versicherung)'],
  [/rmv|deutschlandticket|vgf|dbvertrieb/, 'Nahverkehr (privat)'],
  [/lieferando|mcdonald|burgerking|subway|kfc|starbucks/, 'Essen oder Lieferdienst'],
];
/** Warum ein Text klar privat ist, sonst null. */
export const privateReason = (flat: string) => firstMatch(PRIVATE_RULES, flat);
// Geschäftsabos. Mit amounts (in Cent) greift die Regel nur bei genau diesen Beträgen, z. B. wenn beim selben
// Anbieter auch private Käufe laufen.
const BUSINESS_RULES = compiled(owner.businessRules as [string, Booking][]);
// Käufe, die geschäftlich oder privat sein können: nie automatisch, immer nachfragen.
const ASK_RULES = compiled<string>(owner.askRules);
// Kaufhäuser, in denen Privates und Arbeitsmittel gekauft werden (Amazon). Nichts davon wird von allein als privat
// abgelegt: Jeder Kauf bleibt offen, bis er geprüft ist. Nennt der Beleg ein Arbeitsmittel (work), wird zusätzlich gefragt.
const MIXED_SHOPS = compiled<string>(owner.mixedShops);
const WORK_ITEMS =
  /kamera|camera|objektiv|stativ|tripod|gimbal|smallrig|topgriff|tophandle|blitzgerat|aufsteckblitz|softbox|studioleuchte|videoleuchte|mikrofon|microphone|speicherkarte|sdkarte|sdxc|cfexpress|externessd|ssdfestplatte|nvme|festplatte|usbstick|ladegerat|netzteil|charger|powerbank|usbhub|dockingstation|monitor|bildschirm|tastatur|computermaus|laptop|notebook|macbook|schreibtisch|burostuhl|burobedarf|drucker|toner|druckerpatrone|fotopapier|fachbuch|versandtasche|briefumschl/;
export const mixedShop = (flat: string) => firstMatch(MIXED_SHOPS, flat);

/**
 * Anbieter mit zwei Tarifen, von denen einer privat und einer geschäftlich ist: bis splitAt privat, darüber
 * geschäftlich. amount ist der gezahlte Betrag in Cent. Beträge außerhalb (z. B. beide zusammen) bleiben zum Nachfragen.
 */
export function splitPlan(flat: string, amount: number) {
  for (const plan of owner.splitPlans) {
    if (!new RegExp(plan.match).test(flat)) continue;
    if (amount >= plan.privateFrom && amount < plan.splitAt) return { plan, business: false };
    if (amount >= plan.splitAt && amount <= plan.businessTo) return { plan, business: true };
  }
  return null;
}

export type OwnerRule =
  | { kind: 'private'; reason: string }
  | { kind: 'business'; description: string; category: string; share: number }
  | { kind: 'ask'; reason: string; mixed?: boolean; work?: boolean };
/**
 * Erste passende Regel für einen Text (Händler, Verwendungszweck oder Beleg) und Betrag in Cent.
 * Beim Kaufhaus: immer Rückfrage mit mixed, work sagt, ob ein Arbeitsmittel im Text steht.
 */
export function ownerRule(text: unknown, cents: unknown): OwnerRule | null {
  const flat = squash(text),
    shop = mixedShop(flat);
  if (shop) {
    const work = WORK_ITEMS.test(flat);
    return { kind: 'ask', reason: shop + '-Kauf' + (work ? ', der fürs Geschäft sein könnte' : ''), mixed: true, work };
  }
  const hidden = privateReason(flat);
  if (hidden) return { kind: 'private', reason: hidden };
  const amount = Math.abs(Math.round(Number(cents) || 0));
  const split = splitPlan(flat, amount);
  if (split)
    return split.business
      ? { kind: 'business', description: split.plan.description, category: split.plan.category, share: 100 }
      : { kind: 'private', reason: String(split.plan.privateReason).replace(/(\. Automatisch als privat aussortiert)?\.$/, '') };
  for (const [pattern, { description, category, share, amounts }] of BUSINESS_RULES)
    if (pattern.test(flat) && (!amounts?.length || amounts.includes(amount))) return { kind: 'business', description, category, share };
  const reason = firstMatch(ASK_RULES, flat);
  return reason ? { kind: 'ask', reason } : null;
}
