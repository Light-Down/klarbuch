// Zahlen zum KI-Verbrauch und der gebuchte Anteil. Ohne React, damit der Test sie direkt laden kann.
const decimal = (value: number, max: number, min = 0) => value.toLocaleString('de-DE', { maximumFractionDigits: max, minimumFractionDigits: min });

export const count = (value: number) => value >= 1e6 ? decimal(value / 1e6, 1) + ' Mio.' : decimal(value, 0);
/** Kosten in US-Dollar; unter einem Cent mit Bruchteilen, sonst stünde dort immer 0,00 $. */
export const usd = (value: number) => value < 0.01 ? decimal(value * 100, 2) + ' Cent' : decimal(value, 2, 2) + ' $';
export const percent = (share: number) => Math.round(share * 100) + ' %';
/** 'claude-haiku-5-5' wird zu „Haiku 5.5“. */
export const modelName = (id: string) => id.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/^./, letter => letter.toUpperCase());

/** Betrag in Cent, der bei einem Anteil gebucht wird. Gleiche Rundung wie beim Buchen im Server (server/bank/bank.ts). */
export const shareOf = (cent: number, share: number) => Math.round(Math.abs(cent) * share / 100);
/** Ganze Prozent von 1 bis 100, sonst null. */
export function parseShare(text: string) {
  const value = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0;
  return value >= 1 && value <= 100 ? value : null;
}
