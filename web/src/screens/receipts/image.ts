// Vorhandene Bilder vor dem Hochladen in gut lesbare JPEG umwandeln, wenn der Server sie sonst nicht nimmt.
// Neue Fotos eines Belegs werden zugeschnitten und als PDF abgelegt: scan/photo.ts.
/** Längste Seite in Pixeln, so bleibt Kleingedrucktes lesbar. */
export const maxSide = 2400;

/** PDF und XML bleiben, wie sie sind. */
export const isPicture = (file: File) => !/^(application|text)\//.test(file.type) && !/\.(pdf|xml)$/i.test(file.name);

/** Zeitpunkt für Dateinamen, z. B. 2026-12-23_15-04-05. */
export const stamp = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(/:/g, '-').replace(' ', '_');

const unreadable = 'Dieses Bild kann der Browser nicht öffnen. Bitte noch einmal fotografieren.';
export interface Photo { image: HTMLImageElement; url: string; width: number; height: number }
/** Wer das Foto öffnet, gibt die Adresse url am Ende wieder frei. */
export async function openPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (!image.naturalWidth) throw new Error();
  } catch { URL.revokeObjectURL(url); throw new Error(unreadable); }
  return { image, url, width: image.naturalWidth, height: image.naturalHeight };
}
/** Leere Zeichenfläche auf Weiß, denn JPEG kennt keine durchsichtigen Stellen. */
export function whiteCanvas(width: number, height: number, options?: CanvasRenderingContext2DSettings) {
  const canvas = document.createElement('canvas'), paint = canvas.getContext('2d', options)!;
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  paint.fillStyle = '#fff'; paint.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, paint };
}
export const jpegOf = (canvas: HTMLCanvasElement) => new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .88));

async function toJpeg(file: File): Promise<File> {
  const { image, url, width, height } = await openPhoto(file), scale = Math.min(1, maxSide / Math.max(width, height));
  try {
    const { canvas, paint } = whiteCanvas(width * scale, height * scale);
    paint.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await jpegOf(canvas);
    if (!blob) throw new Error();
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { throw new Error(unreadable); } finally { URL.revokeObjectURL(url); }
}

/** Vorhandene Dateien bleiben im Original. Umgewandelt wird nur, was der Server nicht nimmt: HEIC, WebP, über 10 MB. */
export const prepareFile = async (file: File) =>
  !isPicture(file) || (/^image\/(jpeg|png)$/.test(file.type) && file.size <= 10_000_000) ? file : toJpeg(file);

export const receiptTypes = 'image/*,application/pdf,.pdf,.xml';
