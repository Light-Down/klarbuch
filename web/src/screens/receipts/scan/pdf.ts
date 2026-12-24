// Ein Foto als PDF mit einer Seite. Das JPEG liegt unverändert darin, die Seite ist so groß wie ein Blatt A4 oder kleiner.
// An der zweiten Zeile erkennt der Server eigene Scans und gibt der KI wieder das Bild (scannedImage in server/receipts/receipt-ai.ts).
const mark = '%Klarbuch-Scan';

export function scanPdf(jpeg: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const scale = Math.min(595 / width, 842 / height), w = (width * scale).toFixed(2), h = (height * scale).toFixed(2), draw = `q ${w} 0 0 ${h} 0 0 cm /Bild Do Q`;
  const encoder = new TextEncoder(), parts: Uint8Array[] = [], starts: number[] = []; let length = 0;
  const add = (part: string | Uint8Array) => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; parts.push(bytes); length += bytes.length; };
  const object = (...content: (string | Uint8Array)[]) => { starts.push(length); add(starts.length + ' 0 obj\n'); content.forEach(add); add('\nendobj\n'); };
  add('%PDF-1.4\n' + mark + '\n');
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
  object('<< /Type /Catalog /Pages 3 0 R >>');
  object('<< /Type /Pages /Kids [4 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 3 0 R /MediaBox [0 0 ${w} ${h}] /Contents 5 0 R /Resources << /XObject << /Bild 1 0 R >> >> >>`);
  object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  const table = length;
  add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n` + starts.map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${starts.length + 1} /Root 2 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const out = new Uint8Array(length); let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
