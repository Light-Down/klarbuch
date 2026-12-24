// Packt Antworten für die neue Oberfläche (Brotli, sonst gzip). Am Handy zählt jedes Kilobyte.
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress),
  gzip = promisify(zlib.gzip);
export type Encoding = 'br' | 'gzip';
export const suffix: Record<Encoding, string> = { br: '.br', gzip: '.gz' };
/** Beste Packart, die der Browser versteht: 'br', 'gzip' oder null. „;q=0“ heißt ausdrücklich nein. */
export function encodingFor(accept: unknown = ''): Encoding | null {
  const known = new Set(
    String(accept)
      .toLowerCase()
      .split(',')
      .map(part => part.trim())
      .filter(part => !/;\s*q=0(\.0*)?$/.test(part))
      .map(part => part.split(';')[0].trim()),
  );
  return known.has('br') ? 'br' : known.has('gzip') ? 'gzip' : null;
}
export const packSync = (bytes: Uint8Array, encoding: Encoding, quality = 11) =>
  encoding === 'br'
    ? zlib.brotliCompressSync(bytes, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      })
    : zlib.gzipSync(bytes, { level: Math.min(9, quality) });

/** Packt eine JSON-Antwort ab 1 kB. Alles andere (PDF, Bilder, schon Gepacktes) bleibt, wie es ist. */
export async function packJson(response: Response, accept: unknown) {
  const encoding = encodingFor(accept);
  if (
    !encoding ||
    !response.body ||
    response.headers.has('content-encoding') ||
    !/^application\/json\b/.test(response.headers.get('content-type') || '')
  )
    return response;
  const bytes = Buffer.from(await response.arrayBuffer()),
    headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.append('Vary', 'Accept-Encoding');
  if (bytes.length < 1000) return new Response(bytes, { status: response.status, headers });
  headers.set('Content-Encoding', encoding);
  // Mittlere Stufe: fast so klein wie die höchste, aber in wenigen Millisekunden fertig.
  const packed = await (encoding === 'br'
    ? brotli(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
    : gzip(bytes, { level: 6 }));
  return new Response(packed, { status: response.status, headers });
}
