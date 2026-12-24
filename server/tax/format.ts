// Schreibweise von Beträgen und Tagen in der ELSTER-Hilfe.
const number = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat('de-DE', options);
const currency = number({ style: 'currency', currency: 'EUR' }), cents = number({ minimumFractionDigits: 2, maximumFractionDigits: 2 }), whole = number({ maximumFractionDigits: 0 });

export const money = (cent: number) => currency.format(cent / 100);
export const german = (day: string) => day.split('-').reverse().join('.');
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// So stehen die Beträge in ELSTER: Anlage EÜR und Steuerabzüge mit Cent, die übrigen Anlagen in vollen Euro.
// Gerundet wird zugunsten der steuerpflichtigen Person: Einnahmen ab, Abzüge auf.
export const plain = (cent: number) => cents.format(cent / 100);
export const down = (cent: number) => whole.format(Math.floor(cent / 100));
export const up = (cent: number) => whole.format(Math.ceil(cent / 100));
