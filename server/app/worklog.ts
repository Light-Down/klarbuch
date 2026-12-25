// Arbeitstage: merkt sich, an welchem Tag am Rechner oder am Handy in Klarbuch gearbeitet wurde.
// Je Tag, Gerät und Art nur der erste Zeitpunkt, denn jede Änderung an der Datenbank löst eine Sicherung aus.
import { settingsStore } from '../store/secrets.ts';
import type { Store } from '../store/storage.ts';
import { errorInfo, now, today } from './common.ts';

export type Device = 'pc' | 'phone';
export type WorkKind = 'send' | 'invoices' | 'entries' | 'receipts' | 'bank' | 'crm';
export type Worklog = Partial<Record<Device, Partial<Record<WorkKind, string>>>>;
/** Nur Wege, hinter denen eine bewusste Handlung steht. Vorschauen, Abrufe und Fragen an die KI zählen nicht. */
const paths: [RegExp, WorkKind][] = [
  [/^\/api\/local\/(?:crm\/send|invoices\/[^/]+\/delivery\/send)$/, 'send'],
  [/^\/api\/local\/crm\/(?:project|notes|leads|assign-contract|assign-invoice)$/, 'crm'],
  [/^\/api\/local\/invoices\/[^/]+\/(?:final-draft|delete-draft|restore-draft)$/, 'invoices'],
  [/^\/api\/invoices(?:\/|$)/, 'invoices'],
  [/^\/api\/(?:entries|assets|payments|documents)(?:\/|$)/, 'entries'],
  [/^\/api\/local\/receipt-ai\/(?:upload|accept|batch|[0-9a-f-]{36}\/(?:update|discard|private|restore))$/, 'receipts'],
  [/^\/api\/local\/bank\/(?:book|sort-obvious|notes\/[0-9a-f]{24}\/(?:decide|done|open)|[0-9a-f]{32}\/reopen)$/, 'bank'],
];

export function createWorklog(store: Store) {
  const settings = settingsStore(store);
  /** Nach einer erfolgreichen Änderung. Das Gerät nennt die Oberfläche im Kopf der Anfrage; ohne Angabe zählt nichts. */
  function record(request: Request) {
    const device = request.headers.get('X-Klarbuch-Geraet'), { pathname } = new URL(request.url);
    const kind = paths.find(([pattern]) => pattern.test(pathname))?.[1];
    if (!kind || (device !== 'pc' && device !== 'phone')) return;
    // Die Änderung selbst ist schon gespeichert oder verschickt. Ein Fehler hier darf sie nicht als gescheitert erscheinen lassen.
    try {
      const at = now(), key = 'worklog/' + today(new Date(at)), day: Worklog = settings.get(key) ?? {};
      if (!day[device]?.[kind]) settings.set(key, { ...day, [device]: { ...day[device], [kind]: at } });
    } catch (e) {
      console.error('Arbeitstag nicht vermerkt:', errorInfo(e).message);
    }
  }
  return { record };
}
/** Alle Arbeitstage, nach Tag. */
export const worklogs = (store: Store) =>
  new Map<string, Worklog>(settingsStore(store).list('worklog/').map(({ key, ...log }) => [key.slice('worklog/'.length), log]));
