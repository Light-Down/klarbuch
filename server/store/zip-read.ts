import { crc32, inflateRawSync } from 'node:zlib';

const MB = 1024 * 1024;
/** Liest eine ZIP-Datei vollständig und prüft Aufbau, Pfade und Prüfsummen. */
export function readZip(input: ArrayBuffer | Uint8Array, limit = 512 * MB) {
  const zip = Buffer.from(input as Uint8Array), files = new Map<string, Buffer>();
  const u16 = (at: number) => zip.readUInt16LE(at), u32 = (at: number) => zip.readUInt32LE(at);
  if (zip.length < 22 || zip.length > limit) throw Error('Die ZIP-Datei ist leer oder zu groß (maximal 512 MB).');
  let end = zip.length - 22;
  const lowest = Math.max(0, zip.length - 65557);
  while (end >= lowest && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === zip.length)) end--;
  if (end < lowest || u16(end + 4) || u16(end + 6)) throw Error('Ungültiges ZIP-Archiv.');
  const count = u16(end + 10);
  let at = u32(end + 16), total = 0;
  if (count === 65535 || at + u32(end + 12) !== end || count !== u16(end + 8))
    throw Error('ZIP64 oder geteilte Archive werden nicht unterstützt.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw Error('Beschädigtes ZIP-Verzeichnis.');
    const method = u16(at + 10), size = u32(at + 20), rawSize = u32(at + 24), nameSize = u16(at + 28), offset = u32(at + 42);
    const next = at + 46 + nameSize + u16(at + 30) + u16(at + 32);
    if (next > end || u16(at + 8) & 1 || ![0, 8].includes(method)) throw Error('Nicht unterstütztes ZIP-Format.');
    const name = zip.toString('utf8', at + 46, at + 46 + nameSize);
    if (!name || /^\/|\\|\0/.test(name) || name.split('/').some(part => part === '..' || part === '.') || files.has(name))
      throw Error('Unsicherer oder doppelter ZIP-Pfad.');
    if (((u32(at + 38) >>> 16) & 0xf000) === 0xa000) throw Error('Links in Sicherungen sind nicht erlaubt.');
    total += rawSize;
    if (total > limit || rawSize > 200 * MB) throw Error('Entpackte Sicherung zu groß.');
    if (offset + 30 > end || u32(offset) !== 0x04034b50) throw Error('Beschädigter ZIP-Eintrag.');
    const nameEnd = offset + 30 + u16(offset + 26), start = nameEnd + u16(offset + 28);
    if (start + size > end || zip.toString('utf8', offset + 30, nameEnd) !== name) throw Error('Widersprüchlicher ZIP-Eintrag.');
    const packed = zip.subarray(start, start + size);
    const bytes = method === 0 ? Buffer.from(packed) : inflateRawSync(packed, { maxOutputLength: Math.max(1, rawSize) });
    if (bytes.length !== rawSize || crc32(bytes) !== u32(at + 16)) throw Error('Prüfsumme der ZIP-Datei stimmt nicht.');
    if (!name.endsWith('/')) files.set(name, bytes);
    at = next;
  }
  if (at !== end) throw Error('Unvollständiges ZIP-Verzeichnis.');
  return files;
}
