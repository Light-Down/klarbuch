// Wann eine Rechnung an der Reihe ist. Navigation, Übersicht, Rechnungsliste und Kundenakte fragen alle hier nach.
interface Planable { number: string | null; kind: string; status: string }

/**
 * Tag, bis zu dem nichts zu tun ist, sonst null: Ein Entwurf wartet auf sein Rechnungsdatum, eine bezahlte Anzahlung auf den
 * Termin, weil die Schlussrechnung erst dann kommt.
 */
export function plannedDay({ number, kind, status }: Planable, { date, serviceDate }: { date?: string | undefined; serviceDate?: string | undefined }, day: string): string | null {
  const due = !number ? date : kind === 'advance' && status === 'paid' ? serviceDate : undefined;
  return due && due > day ? due : null;
}
