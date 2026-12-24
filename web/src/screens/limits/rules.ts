// Kleinunternehmer-Grenzen nach § 19 UStG: was angezeigt wird. Gerechnet wird auf dem Server (server/tax/controls.ts).
import { euroWhole } from '../../lib/format.ts';
import type { Tone } from '../../ui';

export interface TurnoverLimit {
  year: number; current: number; previousRecorded: number; prior: number; limit: number; founding: boolean; reserve: number;
  status: 'unconfigured' | 'ineligible' | 'exceeded' | 'near' | 'ok';
  config: { startYear?: number; priorTurnover?: number; estimatedTax?: number; paidAdvances?: number };
}
export interface Limit { name: string; value: number; limit: number; meaning: string; warn: boolean; notes: { text: string; bad?: boolean }[] }
const small = 2_500_000, big = 10_000_000;

export const limitStates: Record<TurnoverLimit['status'], { tone: Extract<Tone, 'ok' | 'warn' | 'bad'>; name: string; text: string }> = {
  unconfigured: { tone: 'warn', name: 'Nicht eingerichtet', text: 'Noch nicht eingerichtet. Mit Gründungsjahr und Vorjahresumsatz siehst du hier, wie viel Luft bis zu den Grenzen bleibt.' },
  ineligible: { tone: 'bad', name: 'Vorjahr zu hoch', text: 'Die Grenze im Vorjahr ist überschritten. Die Kleinunternehmerregelung gilt für dieses Jahr nicht ohne Weiteres. Bitte steuerlich klären.' },
  exceeded: { tone: 'bad', name: 'Überschritten', text: 'Die Grenze für dieses Jahr ist überschritten. Bitte sofort steuerlich prüfen. Der Kleinunternehmer-Hinweis darf nicht einfach weiter auf Rechnungen stehen.' },
  near: { tone: 'warn', name: 'Fast erreicht', text: 'Du näherst dich der Grenze für dieses Jahr. Behalte weitere Zahlungen im Blick.' },
  ok: { tone: 'ok', name: 'Im Rahmen', text: 'Innerhalb der Kleinunternehmer-Grenzen.' }
};

/** Welche Grenze gilt, steht erst mit dem Gründungsjahr fest. Vorher nennt Klarbuch nirgends eine. */
export const turnoverText = (tax: TurnoverLimit) => 'Umsatz ' + tax.year + ': ' + euroWhole(tax.current) + (tax.status === 'unconfigured' ? '' : ' von ' + euroWhole(tax.limit));

/** Grenzen nach § 19 UStG: 25.000 € als Vorjahresumsatz, 100.000 € im laufenden Jahr, im Gründungsjahr 25.000 €. */
export function limits(tax: Pick<TurnoverLimit, 'current' | 'year' | 'founding' | 'prior'>): Limit[] {
  const { current, year } = tax, next: Limit['notes'] = current > small ? [{ text: 'Für ' + (year + 1) + ' fällt die Kleinunternehmerregelung damit voraussichtlich weg. Bitte steuerlich klären.', bad: true }]
    : current >= small * .8 ? [{ text: 'Bei weiteren ' + euroWhole(small - current) + ' Umsatz überschreitest du die Grenze für ' + (year + 1) + '.' }] : [];
  const first = { name: 'Umsatz ' + year, value: current, limit: small, meaning: 'Zählt als Vorjahr für ' + (year + 1), warn: current >= small * .8, notes: next };
  if (tax.founding) return [{ ...first, notes: [...next, { text: 'Gründungsjahr: Hier gilt die Grenze von ' + euroWhole(small) + ' schon im laufenden Jahr.' }] }];
  return [first, { name: 'Laufendes Jahr', value: current, limit: big, meaning: 'Ab ' + euroWhole(big) + ' endet der Status sofort', warn: current >= big * .8, notes: [{ text: 'Vorjahr ' + (year - 1) + ': ' + euroWhole(tax.prior) + (tax.prior > small ? ', über ' + euroWhole(small) + '.' : ''), bad: tax.prior > small }] }];
}
