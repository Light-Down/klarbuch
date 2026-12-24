// Markenlogos klein halten: Das Logo steht in jedem Markenprofil, in jedem Rechnungsentwurf
// (brandSnapshot) und damit auch in jedem Protokolleintrag. Angezeigt wird es höchstens
// ~220 px breit und 70 px hoch; 600 px Breite reichen auch für einen scharfen Druck.
// Ohne Zusatzpakete: PNG lesen (8 Bit, ohne Interlace), flächengemittelt verkleinern,
// auf höchstens 256 Farben (mit Transparenz) reduzieren und als PNG mit Palette schreiben.
import zlib from 'node:zlib';
import { now, uuid } from '../app/common.ts';
import type { Store } from '../store/storage.ts';
import { inTransaction } from './files.ts';

export const LOGO_MAX_WIDTH = 600;
const MAX_HEIGHT = 300, TARGET_BYTES = 40000, PNG_URL = 'data:image/png;base64,';
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
type Color = [number, number, number, number];
interface Image { width: number; height: number; rgba: Buffer }

/** Macht die Zeilenfilter des PNG rückgängig (jede Zeile ist als Abstand zu Nachbarpixeln gespeichert). */
function unfilter(raw: Buffer, stride: number, height: number, channels: number) {
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1), to = y * stride, filter = raw[from]!;
    if (filter > 4) throw Error('Ungültiges PNG.');
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[to + i - channels]! : 0, up = y ? pixels[to + i - stride]! : 0;
      const corner = y && i >= channels ? pixels[to + i - stride - channels]! : 0;
      const toLeft = Math.abs(up - corner), toUp = Math.abs(left - corner), toCorner = Math.abs(left + up - 2 * corner);
      const paeth = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      pixels[to + i] = raw[from + 1 + i]! + [0, left, up, (left + up) >> 1, paeth][filter]!;
    }
  }
  return pixels;
}

export function decodePng(bytes: Buffer): Image {
  if (!bytes.subarray(0, 8).equals(SIGNATURE)) throw Error('Kein PNG.');
  const chunks: Record<string, Buffer | undefined> = {}, idat: Buffer[] = [];
  for (let at = 8; at < bytes.length && !chunks.IEND;) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8), data = bytes.subarray(at + 8, at + 8 + length);
    if (type === 'IDAT') idat.push(data);
    else chunks[type] = data;
    at += 12 + length;
  }
  const { IHDR: head, PLTE: palette, tRNS: clear } = chunks, kinds: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const color = head?.[9] ?? -1, channels = kinds[color];
  if (!head || head[8] !== 8 || head[12] !== 0 || !channels) throw Error('PNG-Format wird nicht unterstützt.');
  const width = head.readUInt32BE(0), height = head.readUInt32BE(4);
  if (width * height > 40e6) throw Error('Logo ist zu groß.');
  const pixels = unfilter(zlib.inflateSync(Buffer.concat(idat)), width * channels, height, channels), rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const [a, b, c, d] = pixels.subarray(i * channels, (i + 1) * channels) as unknown as Color;
    let pixel: Color;
    if (color === 6) pixel = [a, b, c, d];
    else if (color === 4) pixel = [a, a, a, b];
    else if (color === 2) pixel = [a, b, c, clear && a === clear[1] && b === clear[3] && c === clear[5] ? 0 : 255];
    else if (color === 0) pixel = [a, a, a, clear && a === clear[1] ? 0 : 255];
    else {
      if (!palette || a * 3 + 2 >= palette.length) throw Error('Ungültiges PNG.');
      pixel = [palette[a * 3]!, palette[a * 3 + 1]!, palette[a * 3 + 2]!, clear?.[a] ?? 255];
    }
    rgba.set(pixel, i * 4);
  }
  return { width, height, rgba };
}

/** Flächenmittel mit vormultipliziertem Alpha (keine dunklen Säume an Kanten). */
function resize({ width, height, rgba }: Image, w: number, h: number): Image {
  if (w === width && h === height) return { width, height, rgba };
  /** Welche alten Pixel zu wie viel Anteil in einem neuen stecken. */
  const covered = (at: number, scale: number, limit: number) => {
    const from = at * scale, to = from + scale, out: [number, number][] = [];
    for (let i = Math.floor(from); i < Math.min(limit, Math.ceil(to)); i++) out.push([i, Math.min(to, i + 1) - Math.max(from, i)]);
    return out;
  };
  const out = Buffer.alloc(w * h * 4), columns = Array.from({ length: w }, (_, x) => covered(x, width / w, width));
  for (let y = 0; y < h; y++) {
    const rows = covered(y, height / h, height);
    for (let x = 0; x < w; x++) {
      let red = 0, green = 0, blue = 0, alpha = 0, area = 0;
      for (const [row, share] of rows) for (const [column, part] of columns[x]!) {
        const weight = share * part, i = (row * width + column) * 4, a = rgba[i + 3]! * weight;
        red += rgba[i]! * a;
        green += rgba[i + 1]! * a;
        blue += rgba[i + 2]! * a;
        alpha += a;
        area += weight;
      }
      const mean = (sum: number) => alpha > 0 ? Math.round(sum / alpha) : 0;
      out.set([mean(red), mean(green), mean(blue), Math.round(alpha / area)], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, rgba: out };
}

const CHANNELS = [0, 1, 2, 3] as const, MAX_COLORS = 256;
/** Median-Cut auf RGBA, gewichtet nach Häufigkeit; Logos bestehen aus wenigen Flächenfarben plus Kantenglättung. */
function quantize({ width, height, rgba }: Image) {
  // Ganz durchsichtige Pixel zählen als eine Farbe (0).
  const keyAt = (i: number) => rgba[i * 4 + 3] === 0 ? 0 : rgba.readUInt32BE(i * 4), keys = Array.from({ length: width * height }, (_, i) => keyAt(i));
  const colorOf = (key: number): Color => [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255];
  const counts = new Map<number, number>();
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  type Box = { color: Color; count: number }[];
  const pixelsIn = (box: Box) => box.reduce((sum, entry) => sum + entry.count, 0);
  const boxes: Box[] = [[...counts].map(([key, count]) => ({ color: colorOf(key), count }))];
  while (boxes.length < MAX_COLORS) {
    let best = -1, widest = 0, channel: number = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const weight = Math.log2(1 + pixelsIn(box));
      for (const ch of CHANNELS) {
        let low = 255, high = 0;
        for (const { color } of box) { low = Math.min(low, color[ch]); high = Math.max(high, color[ch]); }
        if ((high - low) * weight > widest) [best, widest, channel] = [i, (high - low) * weight, ch];
      }
    });
    if (best < 0) break;
    const box = boxes[best]!.sort((a, b) => a.color[channel]! - b.color[channel]!), half = pixelsIn(box) / 2;
    let seen = 0;
    const cut = box.slice(0, -1).findIndex(entry => (seen += entry.count) >= half) + 1 || 1;
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  const palette = boxes.map(box => {
    const total = pixelsIn(box);
    return CHANNELS.map(ch => Math.round(box.reduce((sum, { color, count }) => sum + color[ch] * count, 0) / total)) as Color;
  }).sort((a, b) => Number(a[3] === 255) - Number(b[3] === 255)); // Transparente Farben zuerst, damit tRNS kurz bleibt.
  const nearest = (key: number) => {
    const [r, g, b, a] = colorOf(key), distances = palette.map(p => (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2 + 2 * (p[3] - a) ** 2);
    return distances.indexOf(Math.min(...distances));
  };
  const index = new Map([...counts.keys()].map(key => [key, nearest(key)]));
  return { width, height, palette, indices: Buffer.from(keys.map(key => index.get(key)!)) };
}

function chunk(type: string, data: Uint8Array) {
  const content = Buffer.concat([Buffer.from(type, 'latin1'), data]), length = Buffer.alloc(4), check = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(zlib.crc32(content));
  return Buffer.concat([length, content, check]);
}
function encodeIndexed({ width, height, palette, indices }: ReturnType<typeof quantize>) {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 3, 0, 0, 0]), raw = Buffer.alloc((width + 1) * height);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  for (let y = 0; y < height; y++) indices.copy(raw, y * (width + 1) + 1, y * width, (y + 1) * width);
  const clear = palette.findLastIndex(color => color[3] !== 255) + 1;
  return Buffer.concat([
    SIGNATURE, chunk('IHDR', head), chunk('PLTE', Buffer.from(palette.flatMap(color => color.slice(0, 3)))),
    ...(clear ? [chunk('tRNS', Buffer.from(palette.slice(0, clear).map(color => color[3])))] : []),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9, memLevel: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Gibt eine kleinere data:-URL zurück oder die ursprüngliche, wenn sie schon klein genug ist
 * oder nicht sicher verarbeitet werden kann (JPEG, 16-Bit-PNG). Das Format bleibt data:image/png.
 */
export function shrinkLogo(dataUrl: string) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_URL)) return dataUrl;
  const bytes = Buffer.from(dataUrl.slice(PNG_URL.length), 'base64');
  let image: Image;
  try { image = decodePng(bytes); }
  catch { return dataUrl; }
  const scale = Math.min(1, LOGO_MAX_WIDTH / image.width, MAX_HEIGHT / image.height), scaled = (size: number) => Math.max(1, Math.round(size * scale));
  if (scale === 1 && bytes.length <= TARGET_BYTES) return dataUrl;
  const out = encodeIndexed(quantize(resize(image, scaled(image.width), scaled(image.height))));
  return out.length < bytes.length ? PNG_URL + out.toString('base64') : dataUrl;
}
export function logoInfo(dataUrl: unknown) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
  const bytes = Buffer.from(dataUrl.split(',')[1] || '', 'base64'), png = bytes.subarray(0, 8).equals(SIGNATURE);
  return { bytes: bytes.length, width: png ? bytes.readUInt32BE(16) : null, height: png ? bytes.readUInt32BE(20) : null };
}

/**
 * Einmalige Umstellung bestehender Daten (idempotent, läuft beim Start): Markenprofile und offene ENTWÜRFE
 * bekommen das verkleinerte Logo. Ausgestellte Rechnungen (number gesetzt) und alte Protokolleinträge bleiben
 * unverändert (Unveränderbarkeit, Identitäts-Hash der Rechnungsoriginale). Protokolliert wird nur eine kurze Notiz.
 */
export function migrateStoredLogos(store: Pick<Store, 'sqlite'>) {
  const db = store.sqlite, changed: object[] = [], shrunk = new Map<string, string>();
  const shrink = (logo: string) => shrunk.get(logo) ?? shrunk.set(logo, shrinkLogo(logo)).get(logo)!;
  const log = db.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)');
  const note = (entity: string, id: string, field: string, before: string, after: string) => {
    const info = { [field]: id, before: logoInfo(before), after: logoInfo(after) };
    log.run(uuid(), entity, id, 'shrink_logo', null, JSON.stringify(info), 'Logo verkleinert (gleiches Bild, kleinere Datei)', now());
    changed.push(info);
  };
  inTransaction(db, () => {
    for (const row of db.prepare("SELECT key,value FROM settings WHERE key LIKE 'delivery/profile/%'").all()) {
      const profile = JSON.parse(String(row.value)), logo = profile.logo && shrink(profile.logo);
      if (!logo || logo === profile.logo) continue;
      db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify({ ...profile, logo }), row.key!);
      note('brand_profile', profile.id, 'profile', profile.logo, logo);
    }
    for (const { id, data: stored, version } of db.prepare('SELECT id,data,version FROM invoices WHERE number IS NULL').all()) {
      const data = JSON.parse(String(stored)), old = data.brandSnapshot?.logo, logo = old && shrink(old);
      if (!logo || logo === old) continue;
      data.brandSnapshot.logo = logo;
      const result = db.prepare('UPDATE invoices SET data=?,version=version+1 WHERE id=? AND version=? AND number IS NULL')
        .run(JSON.stringify(data), id!, version!);
      if (result.changes === 1) note('invoice', String(id), 'invoice', old, logo);
    }
  });
  return changed;
}
