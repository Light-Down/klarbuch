import { crc32 } from 'node:zlib';

export interface ZipFile {
  name: string;
  open(): Promise<Uint8Array | ReadableStream<Uint8Array>>;
}
/** Kopfteil der ZIP-Datei: Zahlen in Little Endian als [Position, Bytes, Wert]. */
function header(size: number, ...fields: [at: number, bytes: 2 | 4, value: number][]) {
  const bytes = Buffer.alloc(size);
  for (const [at, length, value] of fields) bytes.writeUIntLE(value, at, length);
  return bytes;
}
const readAll = async (source: Uint8Array | ReadableStream<Uint8Array>) =>
  source instanceof Uint8Array ? source : new Uint8Array(await new Response(source).arrayBuffer());
const deflate = (bytes: Uint8Array) =>
  readAll(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw')) as ReadableStream<Uint8Array>);

async function* zipParts(files: ZipFile[]) {
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name), raw = await readAll(await file.open()), crc = crc32(raw);
    if (raw.length > 0xffffffff) throw Error('Datei zu groß für ZIP');
    // Verdichtet wird nur, wenn das Platz spart; sonst bleibt der Inhalt, wie er ist (z. B. bereits komprimierte PDFs und Bilder).
    const packed = raw.length < 64 ? raw : await deflate(raw), smaller = packed.length < raw.length;
    const body = smaller ? packed : raw, method = smaller ? 8 : 0, sizes = [crc, body.length, raw.length];
    const parts = [
      header(30, [0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x808], [8, 2, method], [12, 2, 33], [26, 2, name.length]),
      name,
      body,
      header(16, [0, 4, 0x08074b50], [4, 4, sizes[0]], [8, 4, sizes[1]], [12, 4, sizes[2]]),
    ];
    // Verzeichniseinträge tragen „Unix“ als Herkunft samt Dateirechten: Sonst verstümmelt unzip auf Mac und Linux die Umlaute in Dateinamen.
    directory.push(
      header(
        46, [0, 4, 0x02014b50], [4, 2, (3 << 8) | 20], [6, 2, 20], [8, 2, 0x808], [10, 2, method], [14, 2, 33],
        [16, 4, sizes[0]], [20, 4, sizes[1]], [24, 4, sizes[2]], [28, 2, name.length], [38, 4, (0o100600 << 16) >>> 0], [42, 4, offset],
      ),
      name,
    );
    yield* parts;
    offset += parts.reduce((sum, part) => sum + part.length, 0);
  }
  yield* directory;
  const length = directory.reduce((sum, part) => sum + part.length, 0);
  yield header(22, [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, length], [16, 4, offset]);
}
// ReadableStream.from kennt Node, aber noch nicht die Typen des Browsers.
const streams = ReadableStream as unknown as { from<T>(source: AsyncIterable<T>): ReadableStream<T> };
export const zipStream = (files: ZipFile[]) => streams.from(zipParts(files));
