// Verbindung zu Enable Banking (PSD2): Schlüssel, Anmeldung, Anfragen und das Lesen eines Umsatzes.
// Doku: https://enablebanking.com/docs/api/latest/
import { createHash, createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { errorInfo, fail } from '../app/common.ts';
import { owner } from '../app/owner.ts';
import { dayMs, type BankTx } from './shared.ts';

const API = 'https://api.enablebanking.com';
export const REDIRECT_URL: string = owner.bankRedirectUrl;

// Der Mac-Schlüsselbund gibt mehrzeilige Werte als Hex zurück. Deshalb wird der Schlüssel einzeilig
// (Base64) gespeichert; ältere Einträge in Hex werden beim Lesen erkannt.
export const packKey = (pem: string) => 'pem64:' + Buffer.from(pem).toString('base64');
export function unpackKey(value: string | null) {
  if (!value) return null;
  if (value.startsWith('pem64:')) return Buffer.from(value.slice(6), 'base64').toString('utf8');
  return /^([0-9a-f]{2})+$/i.test(value) ? Buffer.from(value, 'hex').toString('utf8') : value;
}
export function checkPrivateKey(pem: unknown) {
  const text = String(pem || '').trim();
  if (!/^-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----$/.test(text))
    fail('Das ist keine private Schlüsseldatei (.pem). Bitte die Datei wählen, die Enable Banking beim Registrieren heruntergeladen hat.');
  let key: KeyObject;
  try {
    key = createPrivateKey(text);
  } catch {
    fail('Die Schlüsseldatei lässt sich nicht lesen.');
  }
  if (key.asymmetricKeyType !== 'rsa') fail('Enable Banking braucht einen RSA-Schlüssel.');
  return text;
}
export function signJwt({ appId, privateKey, now = Date.now() }: { appId: string; privateKey: string; now?: number }) {
  const iat = Math.floor(now / 1000),
    part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const text =
    part({ typ: 'JWT', alg: 'RS256', kid: appId }) +
    '.' +
    part({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 });
  return text + '.' + createSign('RSA-SHA256').update(text).sign(privateKey, 'base64url');
}

interface Access {
  appId: string;
  key: string | null;
  now: number;
  fetchImpl: typeof fetch;
  onExpired: () => never;
}
export async function bankRequest(
  { appId, key, now, fetchImpl, onExpired }: Access,
  method: string,
  path: string,
  body?: object,
): Promise<any> {
  const privateKey = unpackKey(key) || fail('Bitte zuerst die Schlüsseldatei von Enable Banking hochladen.');
  let token: string, res: Response;
  try {
    token = signJwt({ appId, privateKey, now });
  } catch {
    fail('Die gespeicherte Schlüsseldatei lässt sich nicht verwenden. Bitte die .pem-Datei erneut hochladen.');
  }
  try {
    res = await fetchImpl(API + path, {
      method,
      signal: AbortSignal.timeout(60000),
      body: body && JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
    });
  } catch (e) {
    const { cause, name } = (e ?? {}) as { cause?: unknown; name?: string };
    console.error('Enable Banking:', errorInfo(cause).code || name || 'Verbindungsfehler');
    fail('Enable Banking ist gerade nicht erreichbar. Bitte die Internetverbindung prüfen.', 502);
  }
  const out = await res.json().catch(() => ({}));
  if (res.ok) return out;
  const code = out.error || '';
  if (code === 'EXPIRED_SESSION' || code === 'SESSION_DOES_NOT_EXIST' || (res.status === 401 && path.startsWith('/accounts'))) onExpired();
  if (res.status === 429 || code === 'ASPSP_RATE_LIMIT_EXCEEDED')
    fail('Die Bank erlaubt gerade keine weiteren Abrufe (meist 4 am Tag). Klarbuch versucht es später automatisch wieder.', 429);
  if (res.status === 401 || res.status === 403)
    fail('Enable Banking hat den Schlüssel abgelehnt. Bitte Application ID und Schlüsseldatei prüfen.', 502);
  if (code === 'REDIRECT_URI_NOT_ALLOWED') fail('Die Rückkehr-Adresse ist bei Enable Banking nicht freigegeben: ' + REDIRECT_URL, 502);
  fail('Enable Banking meldet: ' + String(out.message || out.detail || res.status).slice(0, 200), 502);
}

interface FetchedTx extends BankTx {
  account: string;
  currency: string;
  iban: string;
  status: string;
}
export const isDay = (value: unknown): value is string =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(dayMs(String(value)));
/** Umsatz in der Form der Bank → Zeile für bank_transactions. null, wenn Betrag oder Datum fehlen. */
export function parseTransaction(t: any, account: string): FetchedTx | null {
  const raw = String(t?.transaction_amount?.amount ?? '').trim(),
    value = Number(raw.replace(',', '.'));
  if (!raw || !Number.isFinite(value)) return null;
  const debit = t.credit_debit_indicator ? t.credit_debit_indicator === 'DBIT' : value < 0,
    cents = Math.round(Math.abs(value) * 100);
  const date = [t.booking_date, t.value_date, t.transaction_date].find(isDay);
  if (!date || !cents) return null;
  const party = (debit ? t.creditor : t.debtor)?.name || '',
    iban = (debit ? t.creditor_account : t.debtor_account)?.iban;
  const text = [t.remittance_information || ''].flat().join(' ').replace(/\s+/g, ' ').trim();
  // Die Kennung muss bei jedem Abruf gleich sein, sonst stünde derselbe Umsatz zweimal da.
  const reference = t.entry_reference
    ? 'ref:' + t.entry_reference
    : 'calc:' + [date, debit ? 'D' : 'C', cents, party, text, t.transaction_id || ''].join('|');
  return {
    id: createHash('sha256')
      .update(account + '|' + reference)
      .digest('hex')
      .slice(0, 32),
    account,
    date,
    amount: debit ? -cents : cents,
    currency: String(t.transaction_amount.currency || 'EUR').toUpperCase(),
    party: String(party).trim().slice(0, 140),
    iban: String(iban || '')
      .replace(/\s/g, '')
      .slice(0, 40),
    text: text.slice(0, 500),
    status: t.status || 'BOOK',
  };
}
