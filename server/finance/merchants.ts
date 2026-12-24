// Aus rohen Kontoumsätzen lesbare machen: Händler, Kategorie und Art jedes Umsatzes.
import { squash } from '../ai/assist.ts';
import { owner } from '../app/owner.ts';
import { diffDays, isIncome, type Kind, type Tx } from './calc.ts';

/** Umsatz aus bank_transactions. suggestion, decision und result sind JSON der Bankzuordnung. */
export interface BankRow {
  id: string;
  account: string;
  date: string;
  amount: number;
  party: string;
  text: string;
  suggestion: string | null;
  decision: string | null;
  result: string | null;
}
export interface EnrichedTx extends Tx {
  account: string;
  party: string;
  text: string;
  name: string;
  key: string;
  via: string | null;
  /** Bekannter Abo-Anbieter oder Miete. */
  sub: boolean;
  /** Der Buchungstext klingt nach Abo oder Mitgliedschaft. */
  hint: boolean;
  business: boolean;
}
/** Gemerkte Zuordnung je Händler, von Mark oder von Haiku. */
export type Overrides = Map<string, { name?: string; category?: string; sub?: boolean }>;

export const clip = (value: unknown, length: number) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length);

const test = (pattern: string, flags?: string) => {
  const regex = pattern && new RegExp(pattern, flags);
  return (text: string) => !!regex && regex.test(text);
};
export const isBenefit = test(owner.benefitPattern, 'i');
const isInternal = test(owner.internalPattern);

// Bekannte Händler: [Muster auf dem zusammengezogenen Text, Anzeigename, Kategorie, Abo-Anbieter?]
// Reihenfolge zählt: das erste passende Muster gewinnt.
type Brand = [pattern: RegExp, name: string | null, category: string, sub?: boolean];
const BRANDS: Brand[] = [
  ...(owner.brands as [string, string | null, string, boolean?][]).map(([pattern, ...rest]): Brand => [new RegExp(pattern), ...rest]),
  [/^zara/, 'Zara', 'shopping'],
  [/^uniqlo/, 'Uniqlo', 'shopping'],
  [/^amazon|amznmktp/, 'Amazon', 'shopping'],
  [/^mediamarkt/, 'Media Markt', 'shopping'],
  [/^shell/, 'Shell', 'mobil'],
  [/^aral/, 'Aral', 'mobil'],
  [/^rewe/, 'Rewe', 'lebensmittel'],
  [/^lidl/, 'Lidl', 'lebensmittel'],
  [/^aldi/, 'Aldi', 'lebensmittel'],
  [/^penny/, 'Penny', 'lebensmittel'],
  [/^rossmann/, 'Rossmann', 'lebensmittel'],
  [/^losteria/, 'L’Osteria', 'essen'],
  [/^lieferando/, 'Lieferando', 'essen'],
  [/^burgerking/, 'Burger King', 'essen'],
  [/ruvallgemeine|rvallgemeine/, 'R+V Versicherung', 'versicherung', true],
  [/^getsafe/, 'Getsafe', 'versicherung', true],
  [/applecombill|appleservices|itunes/, 'Apple Services', 'abos', true],
  [/openai|chatgpt/, 'OpenAI ChatGPT', 'abos', true],
  [/anthropic|claudesub|claudeai/, 'Claude (Anthropic)', 'abos', true],
  [/hostinger/, 'Hostinger', 'abos', true],
  [/tailscale/, 'Tailscale', 'abos', true],
  [/adobe/, 'Adobe', 'abos', true],
  [/audible/, 'Audible', 'abos', true],
  [/googleone|googlestorage|googleplay|googleihreinkauf|^google$|googlepayment|googleworkspace|youtubepremium/, 'Google', 'abos', true],
  [/netflix/, 'Netflix', 'abos', true],
  [/spotify/, 'Spotify', 'abos', true],
  [/disney/, 'Disney+', 'abos', true],
  [/amazonprime|primevideo/, 'Amazon Prime', 'abos', true],
  [/dazn/, 'DAZN', 'abos', true],
  [/wowtv|skydeutschland/, 'Sky / WOW', 'abos', true],
  [/rtlplus/, 'RTL+', 'abos', true],
  [/microsoft|msbill/, 'Microsoft', 'abos', true],
  [/dropbox/, 'Dropbox', 'abos', true],
  [/canva/, 'Canva', 'abos', true],
  [/figma/, 'Figma', 'abos', true],
  [/notion/, 'Notion', 'abos', true],
  [/github/, 'GitHub', 'abos', true],
  [/cloudflare/, 'Cloudflare', 'abos', true],
  [/vercel/, 'Vercel', 'abos', true],
  [/ionos|1und1|1u1/, 'IONOS', 'abos', true],
  [/strato/, 'Strato', 'abos', true],
  [/pixieset|picdrop|scrappbook|pictime/, 'Galerie-Software', 'abos', true],
  [/aftershoot|imagenai|evoto/, 'Bild-Software', 'abos', true],
  [/lexware|sevdesk|lexoffice/, 'Buchhaltungs-Software', 'abos', true],
  [/stripe/, 'Stripe', 'gebuehren'],
  [/mollie/, 'Mollie', 'sonstiges'],
  [/fitx|mcfit|johnreed|cleverfit|urbansports|fityes/, null, 'gesundheit', true],
  [/apotheke|docmorris/, null, 'gesundheit'],
  [/vodafone/, 'Vodafone', 'telefon', true],
  [/lycamobile|lebara/, 'Lycamobile', 'telefon', true],
  [/telekom|congstar|o2|telefonica|aldit?alk|drillisch|winsim|simde/, null, 'telefon', true],
  [/mainova|eon|vattenfall|enbw|stadtwerke|entega|yello|tibber|ostrom/, null, 'wohnen', true],
  [/rundfunk|beitragsservice/, 'Rundfunkbeitrag', 'wohnen', true],
  [
    /getsafe|allianz|hukcoburg|huk24|debeka|signaliduna|ergo|axa|rundvallgemeine|kautionsvers|versicherung|haftpflich/,
    null,
    'versicherung',
    true,
  ],
  [/rheinmainverkehrsverbund|rmv|deutschlandticket|vgf|dbvertrieb|dbfernverkehr|bahn/, 'RMV / Bahn', 'mobil', true],
  [/shell|aral|jetdankt|esso|totalenergies|tankstelle|avia|starstation|hemtank/, null, 'mobil'],
  [/niodeutschland|ionity|tesla|parken|parkhaus|apcoa|tuv|dekra|kfz|atu|carglass/, null, 'mobil'],
  [/rewe|edeka|aldi|lidl|penny|netto|kaufland|tegut|alnatura|denns|hit\d|norma|nahkauf|spati/, null, 'lebensmittel'],
  [/dmdrogerie|rossmann|budni|mueller|muller/, null, 'lebensmittel'],
  [/lieferando|ubereats|wolt|mcdonald|burgerking|subway|kfc|starbucks|losteria/, null, 'essen'],
  [/restaurant|pizza|doner|sushi|cafe|backerei|baeckerei|gluhwein/, null, 'essen'],
  [/zara|uniqlo|hennesmauritz|primark|candaeurope|zalando|aboutyou|deichmann|tkmaxx|snipes|footlocker|peekcloppenburg/, null, 'shopping'],
  [/amazon|mediamarkt|saturn|action|ikea|ebay|kleinanzeigen|otto|temu|shein/, null, 'shopping'],
  [/kino|cinestar|ticketmaster|eventim|steam|playstation|nintendo|xbox/, null, 'freizeit'],
  [/kontofuhrung|kontofuehrung|entgelt|rechnungsabschluss|abschlussposten|zinsen/, 'Kontoführung & Entgelte', 'gebuehren'],
  [/regierungsprasidium|finanzamt|bundeskasse|stadtkasse|zoll/, null, 'behoerde'],
  [/payone|klarna|riverty/, null, 'sonstiges'],
];
const SUB_HINT =
  /subscr|abonnement|\babo\b|mitglied|membership|monatsbeitrag|jahresbeitrag|gesundheitsbeitrag|laufenderbeitrag|folgeb|premium|monatlich/i;

const companyWord = /\b(gmbh|ag|se|kg|ohg|gbr|ug|ltd|limited|llc|inc|s\.?a\.?r?\.?l?\.?|e\.?v\.?|mbh|co|sp\.? z o\.?o\.?|bv|b\.v\.)\b/i;
const looksPerson = (name: string) =>
  /^[A-Za-zÄÖÜäöüßéèáàç'-]{2,}(\s+[A-Za-zÄÖÜäöüßéèáàç'-]{2,}){1,2}$/.test(name.trim()) &&
  !companyWord.test(name) &&
  !/sagt|danke|shop|markt|bank|service|store|energy|foods/i.test(name);

const titleCase = (text: string) =>
  text
    .toLowerCase()
    .replace(/(^|[\s\-/.])([a-zäöü])/g, (_, before, letter) => before + letter.toUpperCase())
    .replace(/\bGmbh\b/g, 'GmbH')
    .replace(/\b(Se|Ag|Kg|Gbr)\b/g, form => form.toUpperCase());
/** Name ohne Adresse, Nummern und Länderkürzel. */
function shortName(raw: string) {
  const [first] = raw
    .replace(/\b(SAGT DANKE|DANKT FUER IHREN KAUF)\.?/gi, ' ')
    .replace(/\*/g, ' ')
    .split(/[,/]| {2,}/);
  const name = first
    .replace(/\b[\w.-]*\d[\w.-]*\b/g, ' ')
    .replace(/\b(DE|NL|CY|IE|LU|GB|US)\b\s*$/g, ' ')
    .replace(/[.\s]+$/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ');
  return (name === name.toUpperCase() ? titleCase(name) : name) || clip(raw, 40) || 'Unbekannt';
}

/** Händler aus einem Kontoumsatz: bei PayPal steht er im Verwendungszweck, bei Kartenzahlungen vor Adresse und Zeitstempel. */
export function merchantOf(tx: { party?: string | null; text?: string | null }) {
  const text = String(tx.text || ''),
    party = String(tx.party || '').trim(),
    via = /paypal/i.test(party) ? 'PayPal' : null;
  let raw = party;
  if (via) {
    const found = text.match(/Ihr Einkauf bei\s+(.*?)(?:\s+PayPal\b|\s*$)/i) || text.match(/\/\.\s*(.*?)\s*,\s*Ihr Einkauf/i);
    raw = found?.[1].replace(/[,.\s]+$/, '').trim() || 'PayPal';
    if (/^paypal/i.test(raw)) raw = 'PayPal';
  }
  const flat = squash(raw),
    flatAll = squash(raw + ' ' + text);
  const brand =
    BRANDS.find(([pattern]) => pattern.test(flat)) ?? (via ? undefined : BRANDS.find(([pattern, , , sub]) => sub && pattern.test(flatAll)));
  const name = brand?.[1] || shortName(raw);
  return {
    name: clip(name, 60),
    key: squash(name).slice(0, 40) || 'unbekannt',
    via,
    category: brand?.[2] || null,
    sub: !!brand?.[3],
    hint: SUB_HINT.test(text) || SUB_HINT.test(raw),
    person: !brand && !via && looksPerson(raw),
  };
}

/** Art des Umsatzes. Rücklastschriften ('storno') erkennt erst enrich. */
export function kindOf(tx: { party?: string | null; text?: string | null; amount: number }): Kind {
  const flat = squash(tx.party + ' ' + String(tx.text || '').slice(0, 80));
  if (/umbuchungguthaben|ubertraggiro|eigenubertrag/.test(flat) || isInternal(flat)) return 'intern';
  if (Math.abs(tx.amount) <= 1) return 'hinweis';
  return tx.amount > 0 ? 'ein' : 'aus';
}

function incomeCategory({ party, text }: BankRow) {
  const all = text + ' ' + party;
  if (/lohn|gehalt/i.test(all)) return 'gehalt';
  if (/RE-\d{4}-|rechnung/i.test(text)) return 'kunden';
  return isBenefit(all) || /erstattung|krankenkasse|finanzamt/i.test(all) ? 'leistung' : 'eingang';
}
function spendingCategory({ party, text }: BankRow, person: boolean) {
  if (/\bmiete\b|nebenkosten/i.test(text)) return 'wohnen';
  if (/commerzbank \d|geldautomat|bargeldauszahlung|sparkasse \d|\bGA\b/i.test(party + ' ' + text.slice(0, 40))) return 'bargeld';
  return person ? 'personen' : 'sonstiges';
}
/** Geschäftlich gebucht, oder eine feste Regel würde es so buchen. */
function isBusiness(row: BankRow) {
  for (const field of ['decision', 'result', 'suggestion'] as const) {
    try {
      const data = JSON.parse(row[field] || '{}');
      if (field === 'suggestion' ? data.source === 'regel' && data.auto : data.kind)
        return ['expense', 'income', 'invoice'].includes(data.kind);
    } catch {}
  }
  return false;
}
function enrichOne(row: BankRow, overrides: Overrides): EnrichedTx {
  const { id, account, date, amount, party, text } = row,
    merchant = merchantOf(row),
    kind = kindOf(row),
    own = overrides.get(merchant.key);
  let category = own?.category || merchant.category || '';
  if (kind === 'ein' && !isIncome(category)) category = incomeCategory(row);
  if (kind === 'aus' && (!category || isIncome(category))) category = spendingCategory(row, merchant.person);
  const rent = kind === 'aus' && /\bmiete\b/i.test(text),
    cash = kind === 'aus' && category === 'bargeld';
  const fixedName = rent ? 'Miete' : cash ? 'Bargeld (Automat)' : kind === 'intern' ? 'Umbuchung' : merchant.name;
  return {
    id,
    account,
    date,
    amount,
    party,
    text,
    kind,
    name: own?.name || fixedName,
    key: rent ? 'miete' : cash ? 'bargeld' : merchant.key,
    via: merchant.via,
    category: category || 'sonstiges',
    sub: own?.sub ?? (merchant.sub || rent),
    hint: merchant.hint,
    business: isBusiness(row),
  };
}
/** Alle Umsätze anreichern. */
export function enrich(rows: BankRow[], overrides: Overrides = new Map()) {
  const out = rows.map(row => enrichOne(row, overrides));
  // Rücklastschriften: gleicher Händler, gleicher Betrag hin und zurück innerhalb von 10 Tagen. Beide zählen nicht.
  for (const back of out) {
    if (back.kind !== 'ein') continue;
    const from = squash(back.party);
    const paid = out.find(
      t =>
        t.kind === 'aus' &&
        t.amount === -back.amount &&
        Math.abs(diffDays(t.date, back.date)) <= 10 &&
        (t.key === back.key ||
          squash(t.party).slice(0, 12) === from.slice(0, 12) ||
          (from.length > 5 && squash(t.party + t.text).includes(from.replace(/^gcre/, '').slice(0, 12)))),
    );
    if (paid) back.kind = paid.kind = 'storno';
  }
  return out;
}
