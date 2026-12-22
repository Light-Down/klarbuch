// Logo vor dem Speichern verkleinern. Angezeigt wird es rund 200 px breit, größer macht nur Rechnungen und Protokoll schwer.
const maxLength = 660000;

export const fitInto = (width: number, height: number, maxWidth = 600, maxHeight = 300) => {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { scale, width: Math.round(width * scale), height: Math.round(height * scale) };
};

export async function readLogo(file: File): Promise<string> {
  if (file.size > 8_000_000 || !['image/png', 'image/jpeg'].includes(file.type)) throw new Error('Bitte ein PNG oder JPG bis 8 MB wählen.');
  let logo = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string); reader.onerror = () => reject(new Error('Die Datei lässt sich nicht lesen.'));
    reader.readAsDataURL(file);
  });
  const image = new Image(); image.src = logo;
  try { await image.decode(); } catch { throw new Error('Das Bild lässt sich nicht öffnen. Bitte eine andere Datei wählen.'); }
  const size = fitInto(image.naturalWidth, image.naturalHeight);
  if (size.scale < 1) {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    canvas.width = size.width; canvas.height = size.height;
    if (context) {
      context.imageSmoothingQuality = 'high'; context.drawImage(image, 0, 0, size.width, size.height);
      // PNG bleibt PNG, damit durchsichtige Flächen durchsichtig bleiben.
      const small = file.type === 'image/jpeg' ? canvas.toDataURL('image/jpeg', .9) : canvas.toDataURL('image/png');
      if (small.length < logo.length) logo = small;
    }
  }
  if (logo.length > maxLength) throw new Error('Das Logo ist zu groß. Bitte eine kleinere Datei wählen.');
  return logo;
}
