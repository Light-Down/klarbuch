// Vom Belegfoto zum Scan: öffnen, zuschneiden, als PDF verpacken.
import { stamp } from '../image.ts';
import { sizeOf, straighten, type Corners } from './geometry.ts';
import { scanPdf } from './pdf.ts';

// Fotos mit mehr Pixeln verkraftet eine Zeichenfläche auf dem iPhone nicht.
const longSide = 2400, maxPixels = 12_000_000;
export interface Photo { image: HTMLImageElement; url: string; width: number; height: number }
export interface Cut { photo: Photo; corners: Corners }
export interface Scan { file: File; picture: Blob }

export const isPicture = (file: File) => !/^(application|text)\//.test(file.type) && !/\.(pdf|xml)$/i.test(file.name);

export async function openPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file), image = new Image();
  try { image.src = url; await image.decode(); if (!image.naturalWidth) throw new Error(); } catch { URL.revokeObjectURL(url); throw new Error('Dieses Bild kann der Browser nicht öffnen. Bitte noch einmal fotografieren.'); }
  return { image, url, width: image.naturalWidth, height: image.naturalHeight };
}

async function make({ photo, corners }: Cut): Promise<Scan> {
  // Nur den Ausschnitt laden und gleich in der Größe, die am Ende gebraucht wird.
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y), left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left, h = Math.max(...ys) - top;
  const full = sizeOf(corners), scale = Math.min(1, longSide / Math.max(full.width, full.height), Math.sqrt(maxPixels / (w * h)));
  const canvas = document.createElement('canvas'), paint = canvas.getContext('2d', { willReadFrequently: true })!;
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  paint.fillStyle = '#fff'; paint.fillRect(0, 0, canvas.width, canvas.height); paint.imageSmoothingQuality = 'high';
  paint.drawImage(photo.image, left, top, w, h, 0, 0, canvas.width, canvas.height);
  const inside = corners.map(point => ({ x: (point.x - left) * scale, y: (point.y - top) * scale })) as unknown as Corners, { width, height } = sizeOf(inside);
  const source = paint.getImageData(0, 0, canvas.width, canvas.height), result = new ImageData(width, height);
  straighten(source, inside, width, height, result.data);
  canvas.width = width; canvas.height = height; paint.putImageData(result, 0, 0);
  const picture = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .88));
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
