import type { IncomingHttpHeaders } from 'node:http';
import type { Profile } from './environments.ts';

type Key = 'main' | 'test' | 'test2';
// Zugriff vom Handy über Tailscale. Der Server lauscht weiterhin nur auf 127.0.0.1; „tailscale serve“ auf demselben
// Rechner reicht Anfragen aus dem eigenen Tailnet durch. Ohne KLARBUCH_REMOTE_URLS bleibt alles wie bisher.
// KLARBUCH_REMOTE_URLS: JSON, z. B. {"test":"https://fuji.beispiel.ts.net:8443"} (Schlüssel main, test, test2).
// Erlaubt sind nur https-Adressen unter *.ts.net, also nie eine öffentliche Domain.
// KLARBUCH_REMOTE_LOGINS (Pflicht, sobald eine Adresse für diese Umgebung gesetzt ist): Komma-Liste der Tailscale-Konten,
// die zugreifen dürfen. Ohne Liste startet der Server nicht, damit nie jedes Gerät im Tailnet hineinkommt.
// Anfragen, die über Tailscale Funnel (also aus dem Internet) kommen, werden immer abgelehnt.
export function remoteAccess(profile: Profile, env = process.env) {
  const urls: Partial<Record<Key, string>> = {};
  if (env.KLARBUCH_REMOTE_URLS) {
    let raw;
    try {
      raw = JSON.parse(env.KLARBUCH_REMOTE_URLS);
    } catch {
      throw Error('KLARBUCH_REMOTE_URLS ist kein gültiges JSON.');
    }
    for (const [key, value] of Object.entries(raw || {})) {
      if (!['main', 'test', 'test2'].includes(key))
        throw Error('KLARBUCH_REMOTE_URLS: unbekannte Umgebung ' + key + '.');
      const u = new URL(String(value));
      // Nur Rechner und Port: Bleibt mehr übrig als die Herkunft, stehen Pfad, Zugangsdaten oder Ähnliches in der Adresse.
      if (u.protocol !== 'https:' || !u.hostname.endsWith('.ts.net') || u.href !== u.origin + '/')
        throw Error('KLARBUCH_REMOTE_URLS: nur https-Adressen unter .ts.net ohne Pfad sind erlaubt.');
      urls[key as Key] = u.origin;
    }
  }
  const key: Key = profile.environment.testing ? (profile.port === 8794 ? 'test2' : 'test') : 'main';
  const own = urls[key] ? new URL(urls[key]) : null;
  const logins = String(env.KLARBUCH_REMOTE_LOGINS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const local = `127.0.0.1:${profile.port}`;
  if (own && !logins.length)
    throw Error(
      'KLARBUCH_REMOTE_LOGINS fehlt: Für den Zugriff über Tailscale muss mindestens ein Tailscale-Konto eingetragen sein.',
    );
  return {
    enabled: !!own,
    origin: own?.origin || null,
    urls,
    // Prüft eine Anfrage, die über die Tailscale-Adresse kam. Ergebnis: null (nicht für uns), false (abgelehnt) oder true.
    // Bei true werden Host und Origin auf die lokale Adresse umgeschrieben, damit alle weiteren Prüfungen unverändert gelten.
    accept(headers: IncomingHttpHeaders) {
      if (!own || headers.host !== own.host) return null;
      if (headers['tailscale-funnel-request'] !== undefined) return false;
      if (headers.origin && headers.origin !== own.origin) return false;
      if (!logins.includes(String(headers['tailscale-user-login'] || '').toLowerCase())) return false;
      headers.host = local;
      if (headers.origin) headers.origin = profile.origin;
      return true;
    },
    // Links zum Umgebungswechsel zeigen am Handy auf die Tailscale-Adressen; nicht freigegebene Umgebungen bleiben wie sie sind.
    rewrite(html: string) {
      for (const [name, remote] of Object.entries(urls)) {
        const local = profile.urls[name as Key];
        if (local) html = html.replaceAll(local, () => remote);
      }
      return html;
    },
  };
}
