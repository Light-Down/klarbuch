export function qrCode(text: string): boolean[][];
/** Inhalt des Überweisungs-QR-Codes („GiroCode“, EPC069-12) oder null, wenn die Angaben dafür nicht reichen. */
export function giroCode(input: { name: string; iban: string; cent: number; reference: string }): string | null;
