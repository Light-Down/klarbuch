import type { Batch, Db, DbStatement, FileStore, Row } from '../store/storage.ts';

/** Fehler mit HTTP-Status; die Meldung darf die Oberfläche so anzeigen. */
export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
/** Für catch (e): Meldung, HTTP-Status und Fehlerkennung (z. B. ENOENT), was auch immer geworfen wurde. */
export const errorInfo = (e: unknown) => (e ?? {}) as { message?: string; status?: number; code?: string | number; stack?: string };

export const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const now = () => new Date().toISOString();
export const uuid = () => crypto.randomUUID();

const berlinDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Der Tag in Berlin als JJJJ-MM-TT. */
export const today = (at: Date = new Date()) => berlinDay.format(at);

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(Date.parse(value))) return false;
  const year = Number(value.slice(0, 4));
  return new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value && year >= 2020 && year <= new Date().getFullYear() + 1;
}
export const checkOrigin = (request: Request) =>
  request.method === 'GET' || request.headers.get('Origin') === new URL(request.url).origin;

/** Protokolleintrag als vorbereitete Anweisung; mit condition nur, wenn sie zutrifft (values füllt deren Platzhalter). */
export function audit(
  db: Pick<Db, 'prepare'>, entity: string, id: string, action: string, before: unknown, after: unknown,
  reason = '', condition: string | null = null, values: unknown[] = [],
): DbStatement {
  const row = [uuid(), entity, id, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason, now()];
  const source = condition ? 'SELECT ?,?,?,?,?,?,?,? WHERE ' + condition : 'VALUES (?,?,?,?,?,?,?,?)';
  return db
    .prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) ' + source)
    .bind(...row, ...values);
}
export const changed = (result: Batch | Row | undefined | null) =>
  Number(result?.meta?.changes ?? (result as Row | undefined)?.changes ?? 0) > 0;

const startsWith = (bytes: Uint8Array, ...head: number[]) => head.every((byte, i) => bytes[i] === byte);
function isEInvoice(bytes: Uint8Array) {
  const text = new TextDecoder().decode(bytes);
  return /^\s*(?:\uFEFF)?(?:<\?xml[\s\S]*?\?>\s*)?</.test(text) && !/<!(?:DOCTYPE|ENTITY)/i.test(text)
    && /<(?:[\w.-]+:)?(?:Invoice|CreditNote|CrossIndustryInvoice)(?:\s|>)/.test(text);
}
const jpeg = { type: 'image/jpeg', valid: (b: Uint8Array) => startsWith(b, 255, 216) };
const uploads: Record<string, { type: string; valid(bytes: Uint8Array): boolean }> = {
  pdf: { type: 'application/pdf', valid: b => new TextDecoder().decode(b.slice(0, 5)) === '%PDF-' },
  jpg: jpeg,
  jpeg,
  png: { type: 'image/png', valid: b => startsWith(b, 137, 80, 78, 71) },
  xml: { type: 'application/xml', valid: isEInvoice },
};
/** Prüft einen hochgeladenen Beleg am Inhalt (nicht nur an der Endung) und legt ihn ab. */
export async function fileUpload(file: File | null | undefined, env: { BUCKET?: FileStore }) {
  if (!file?.size) return null;
  if (file.size > 10 * 1024 * 1024) fail('Der Beleg darf maximal 10 MB groß sein.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = uploads[file.name.split('.').pop()!.toLowerCase()];
  if (!kind?.valid(bytes))
    fail('Bitte eine gültige PDF-, JPG-, PNG- oder XML-E-Rechnungsdatei wählen. XML-Dateien mit externen Entitäten sind nicht erlaubt.');
  if (!env.BUCKET) throw Error('Belegablage nicht verfügbar');
  const key = 'receipts/' + uuid();
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: kind.type } });
  return { key, name: file.name.slice(0, 200), contentType: kind.type };
}
export async function storedFile(env: { BUCKET: FileStore }, key: string, name: string, type?: string | null) {
  const file = await env.BUCKET.get(key);
  if (!file) return json({ error: 'Die Belegdatei fehlt. Bitte die Sicherung prüfen.' }, 404);
  const contentType = type || file.httpMetadata?.contentType || 'application/octet-stream';
  const show = contentType.includes('xml') ? 'attachment' : 'inline';
  return new Response(file.body, {
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `${show}; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
