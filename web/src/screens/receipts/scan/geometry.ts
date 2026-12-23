// Zuschnitt eines Belegfotos: vier Ecken, Größe des Ergebnisses und Entzerren. Reine Rechnung ohne Browser.
export interface Point { x: number; y: number }
/** Ecken im Foto, in Pixeln, im Uhrzeigersinn: Die erste wird im Ergebnis oben links. */
export type Corners = readonly [Point, Point, Point, Point];

const between = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const limit = (value: number, max: number) => Math.min(max, Math.max(0, value));

export const whole = (width: number, height: number, inset = 0): Corners => {
  const x = width * inset, y = height * inset;
  return [{ x, y }, { x: width - x, y }, { x: width - x, y: height - y }, { x, y: height - y }];
};

/** Brauchbar heißt: keine gekreuzten oder eingeknickten Kanten und nicht winzig. */
export function usable(corners: Corners, width: number, height: number): boolean {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!, b = corners[(i + 1) % 4]!, c = corners[(i + 2) % 4]!;
    if (!((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0)) return false;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2 >= width * height * .02;
}

/** Etwas Luft um die erkannten Ecken: lieber ein schmaler Streifen Tisch als eine angeschnittene Zahl. */
export function widen(corners: Corners, width: number, height: number, by = .012): Corners {
  const x = corners.reduce((sum, point) => sum + point.x, 0) / 4, y = corners.reduce((sum, point) => sum + point.y, 0) / 4;
  return corners.map(point => ({ x: limit(point.x + (point.x - x) * by * 2, width), y: limit(point.y + (point.y - y) * by * 2, height) })) as unknown as Corners;
}

/** Eine Ecke verschieben. Wäre der Ausschnitt danach unbrauchbar, bleibt sie, wo sie ist. */
export function moveCorner(corners: Corners, index: number, to: Point, width: number, height: number): Corners {
  const next = corners.map((point, i) => i === index ? { x: limit(to.x, width), y: limit(to.y, height) } : point) as unknown as Corners;
  return usable(next, width, height) ? next : corners;
}

/** Ergebnis um 90° im Uhrzeigersinn drehen: Die Ecke unten links kommt nach oben links. */
export const turn = ([a, b, c, d]: Corners): Corners => [d, a, b, c];

export const sizeOf = ([a, b, c, d]: Corners) => ({ width: Math.max(1, Math.round(Math.max(between(a, b), between(d, c)))), height: Math.max(1, Math.round(Math.max(between(b, c), between(a, d)))) });

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

/** Schneidet das Viereck aus und zieht es gerade (Farbe zwischen den vier Nachbarpixeln gemittelt). */
export function straighten(source: Pixels, corners: Corners, width: number, height: number, target = new Uint8ClampedArray(width * height * 4)): Uint8ClampedArray {
  const [p0, p1, p2, p3] = corners, { data, width: w, height: h } = source;
  // Projektive Abbildung vom Einheitsquadrat auf das Viereck.
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / det, i = (dx1 * dy3 - dx3 * dy1) / det;
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + i * p3.x, d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + i * p3.y;
  for (let row = 0, at = 0; row < height; row++) {
    const v = (row + .5) / height;
    for (let column = 0; column < width; column++, at += 4) {
      const u = (column + .5) / width, scale = 1 / (g * u + i * v + 1);
      const x = Math.min(w - 1, Math.max(0, (a * u + b * v + p0.x) * scale - .5)), y = Math.min(h - 1, Math.max(0, (d * u + e * v + p0.y) * scale - .5));
      const left = x | 0, top = y | 0, fx = x - left, fy = y - top, one = (top * w + left) * 4, two = left + 1 < w ? 4 : 0, below = top + 1 < h ? w * 4 : 0;
      for (let color = 0; color < 3; color++) {
        const n = one + color, upper = data[n]! + (data[n + two]! - data[n]!) * fx, lower = data[n + below]! + (data[n + below + two]! - data[n + below]!) * fx;
        target[at + color] = upper + (lower - upper) * fy;
      }
      target[at + 3] = 255;
    }
  }
  return target;
}
