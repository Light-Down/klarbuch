import { errorInfo } from './common.ts';
import type { Store } from '../store/storage.ts';

// Lesen an der Warteschlange vorbei.
//
// Der Server arbeitet Anfragen, Sicherungen, Abgleiche und Versand nacheinander ab. Wer nur etwas ansehen will, musste
// bisher warten, bis z. B. ein Vertragsabgleich oder eine Antwort von Claude fertig war. Die Wege in dieser Liste warten nicht:
// - Sie laufen auf einer eigenen, schreibgeschützten Datenbankverbindung (createStore().readOnly). Schreiben ist dort technisch unmöglich.
// - Sie sehen einen festen Stand: alles bis zur letzten abgeschlossenen Änderung, nie eine halb geschriebene.
// - Will ein Weg doch schreiben (die Finanzen merken sich neu erkannte Abos, der Belege-Eingang ergänzt Euro-Beträge),
//   bricht die Datenbank das ab, und dieselbe Anfrage läuft wie früher durch die Schlange. Ebenso bei jedem anderen Fehler.
//
// Neuer Weg in der Liste? Nur, wenn er keine Dateien ändert, nichts im Netz fragt, keine Aufgabe startet und seine Datenbank
// über store.sqlite oder store.DB bekommt. Bewusst nicht dabei: local/receipts/library (startet die Benennung),
// local/bank/aspsps (fragt die Bank), local/assist/month-check (kann Claude fragen).
const paths = [
  /^\/api\/(?:entries|invoices|sender|tax|month-report|month-note|annual-preparation|assets|audit|documents)$/,
  /^\/api\/audit\/[^/]+$/,
  /^\/api\/local\/(?:status|live-copy|crm|bank|bank\/notes|bank\/erledigt|bank\/umsatz\/[0-9a-f]{32}|income-tax|income-tax\/reserve|home-office|stripe\/links\/status|finance|receipt-ai|receipt-ai\/settings|receipt-ai\/batch)$/,
  /^\/api\/local\/invoices\/[^/]+\/delivery\/history$/,
];
export const isPureRead = (method: string, pathname: string) => method === 'GET' && paths.some(path => path.test(pathname));

/** Führt handle() auf der Leseverbindung aus und weicht bei einem unerwarteten Fehler auf die Schlange aus. */
export async function readBeside({ store, handle, enqueue }: {
  store: Store; handle(): Promise<Response>; enqueue(fn: () => Promise<Response>): Promise<Response>;
}) {
  try {
    const response = await store.readOnly(handle);
    if (response.status < 500) return response;
    console.error('Lesen ohne Warteschlange nicht möglich (' + response.status + '), nächster Versuch in der Schlange.');
  } catch (error) {
    if (errorInfo(error).status) throw error; // gewollte Antwort, z. B. „nicht gefunden“
    const readOnly = (error as { errcode?: number }).errcode === 8;
    if (!readOnly) console.error('Lesen ohne Warteschlange nicht möglich, nächster Versuch in der Schlange:', errorInfo(error).message || error);
  }
  return enqueue(handle);
}
