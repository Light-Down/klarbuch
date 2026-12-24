// Findet die vier Ecken eines Belegs im Foto. Ein kleines neuronales Netz (scanic, MIT) rechnet dafür direkt im Browser:
// Das Foto geht dafür nirgendwohin, Fuji hat keine Arbeit damit. Geladen wird es erst beim Scannen, danach bleibt es im Browser.
import weights from 'scanic-ml/dist/doccornernet_lean.bin?url';
import { usable, widen, type Corners } from './geometry.ts';

const patience = 10_000, options = { modelUrl: weights, numThreads: 1 };
// Nur der Teil mit dem Netz. Der Haupteinstieg von scanic brächte 150 KB mit, die hier niemand braucht.
const load = () => import('../../../../node_modules/scanic/dist/scanic-mlDetector.js');

/** Schon laden, während die Kamera offen ist. */
export const warmUp = () => { load().then(module => module.initializeMl(options)).catch(() => {}); };

/** null: kein Beleg erkannt oder die Erkennung geht hier nicht. Dann setzt der Mensch die Ecken. */
export async function findReceipt(image: HTMLImageElement): Promise<Corners | null> {
  const { naturalWidth: width, naturalHeight: height } = image;
  try {
    const late = new Promise<null>(done => setTimeout(() => done(null), patience));
    const found = await Promise.race([load().then(module => module.detectDocumentMl(image, options)), late]);
    if (!found?.success || !found.corners) return null;
    const { topLeft, topRight, bottomRight, bottomLeft } = found.corners, corners = widen([topLeft, topRight, bottomRight, bottomLeft], width, height);
    return usable(corners, width, height) ? corners : null;
  } catch (error) { console.info('Belegerkennung nicht möglich:', error); return null; }
}
