// Vom Belegfoto zum Scan: zuschneiden, als PDF verpacken.
import { jpegOf, maxSide, stamp, whiteCanvas, type Photo } from '../image.ts';
import { sizeOf, straighten, type Corners } from './geometry.ts';
import { scanPdf } from './pdf.ts';

// Fotos mit mehr Pixeln verkraftet eine Zeichenfläche auf dem iPhone nicht.
const maxPixels = 12_000_000;
export interface Cut { photo: Photo; corners: Corners }
export interface Scan { file: File; picture: Blob }

async function make({ photo, corners }: Cut): Promise<Scan> {
  // Nur den Ausschnitt laden und gleich in der Größe, die am Ende gebraucht wird.
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y), left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left, h = Math.max(...ys) - top;
  const full = sizeOf(corners), scale = Math.min(1, maxSide / Math.max(full.width, full.height), Math.sqrt(maxPixels / (w * h)));
  const { canvas, paint } = whiteCanvas(w * scale, h * scale, { willReadFrequently: true });
  paint.imageSmoothingQuality = 'high';
  paint.drawImage(photo.image, left, top, w, h, 0, 0, canvas.width, canvas.height);
  const inside = corners.map(point => ({ x: (point.x - left) * scale, y: (point.y - top) * scale })) as unknown as Corners, { width, height } = sizeOf(inside);
  const source = paint.getImageData(0, 0, canvas.width, canvas.height), result = new ImageData(width, height);
  straighten(source, inside, width, height, result.data);
  canvas.width = width; canvas.height = height; paint.putImageData(result, 0, 0);
  const picture = await jpegOf(canvas);
  canvas.width = canvas.height = 0; // Speicher gleich freigeben, Safari ist damit knapp.
  if (!picture) throw new Error('Das Bild konnte nicht zugeschnitten werden. Bitte noch einmal fotografieren.');
  const pdf = scanPdf(new Uint8Array(await picture.arrayBuffer()), width, height);
  return { picture, file: new File([pdf], 'Scan_' + stamp() + '.pdf', { type: 'application/pdf' }) };
}

// Vorschau und Hochladen brauchen denselben Zuschnitt.
const made = new WeakMap<Corners, Promise<Scan>>();
export function cutOut(cut: Cut): Promise<Scan> {
  let scan = made.get(cut.corners);
  if (!scan) { scan = make(cut); made.set(cut.corners, scan); scan.catch(() => made.delete(cut.corners)); }
  return scan;
}
