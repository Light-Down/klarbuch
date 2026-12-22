// Fotos und Scans vor dem Hochladen verkleinern. Handyfotos (auch HEIC) werden zu JPEG in gut lesbarer Größe.
const maxSide = 2400;

/** PDF und XML bleiben, wie sie sind. */
const keeps = (file: File) => /^(application|text)\//.test(file.type) || /\.(pdf|xml)$/i.test(file.name);

export async function prepareScan(file: File): Promise<File> {
  if (keeps(file)) return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
    const paint = canvas.getContext('2d')!; paint.fillStyle = '#fff'; paint.fillRect(0, 0, canvas.width, canvas.height); paint.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .88)); if (!blob) throw new Error();
    const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(/:/g, '-').replace(' ', '_');
    return new File([blob], 'Scan_' + stamp + '.jpg', { type: 'image/jpeg' });
  } catch { throw new Error('Dieses Bild kann der Browser nicht öffnen. Bitte noch einmal fotografieren.'); } finally { URL.revokeObjectURL(url); }
}

/** Vorhandene Dateien bleiben im Original. Umgewandelt wird nur, was der Server nicht nimmt: HEIC, WebP, über 10 MB. */
export async function prepareFile(file: File): Promise<File> {
  if (keeps(file) || (/^image\/(jpeg|png)$/.test(file.type) && file.size <= 10_000_000)) return file;
  const ready = await prepareScan(file);
  return new File([ready], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: ready.type });
}

export const receiptTypes = 'image/*,application/pdf,.pdf,.xml';
