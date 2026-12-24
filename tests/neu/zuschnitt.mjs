// Belegfoto zuschneiden: Rechnung für die Ecken, PDF mit dem Foto darin, Erkennung und Ecken von Hand im Browser.
import assert from 'node:assert/strict';
import { scannedImage } from '../../server/receipts/receipt-ai.ts';
import { moveCorner, sizeOf, straighten, turn, usable, whole, widen } from '../../web/src/screens/receipts/scan/geometry.ts';
import { scanPdf } from '../../web/src/screens/receipts/scan/pdf.ts';
import { makePdf, photographReceipt, read, startAi } from '../fixtures/belege-ki.mjs';
import { checkLayout, neuTest } from '../fixtures/neu.mjs';

// Vier Farbfelder, schräg und verzerrt ins Bild gelegt, kommen gerade heraus.
const full = whole(100, 200); assert.deepEqual(sizeOf(full), { width: 100, height: 200 }); assert.deepEqual(sizeOf(turn(full)), { width: 200, height: 100 }); assert.deepEqual(turn(turn(turn(turn(full)))), full);
assert.ok(usable(full, 100, 200)); assert.ok(!usable([full[1], full[0], full[2], full[3]], 100, 200), 'gekreuzt'); assert.ok(!usable(whole(100, 200, .48), 100, 200), 'winzig'); assert.ok(!usable([full[0], full[1], { x: 10, y: 10 }, full[3]], 100, 200), 'eingeknickt');
assert.equal(moveCorner(full, 0, { x: 99, y: 199 }, 100, 200), full); assert.deepEqual(moveCorner(full, 2, { x: 500, y: 150 }, 100, 200)[2], { x: 100, y: 150 }); assert.deepEqual(widen(full, 100, 200), full, 'nie über das Foto hinaus');
const source = { data: new Uint8ClampedArray(40 * 40 * 4), width: 40, height: 40 }; for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) source.data.set([x * 6, y * 6, 0, 255], (y * 40 + x) * 4);
const same = straighten(source, whole(40, 40), 40, 40); assert.deepEqual(same, source.data, 'ganzes Bild bleibt unverändert');
const quarter = straighten(source, turn(whole(40, 40)), 40, 40); assert.deepEqual([...quarter.slice(0, 2)], [0, 39 * 6], 'links unten kommt nach links oben');
const quad = [{ x: 8, y: 4 }, { x: 30, y: 8 }, { x: 36, y: 35 }, { x: 3, y: 30 }], out = straighten(source, quad, 200, 200), pixel = (x, y) => [...out.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 2)];
quad.forEach((corner, i) => { const [r, g] = pixel(i === 1 || i === 2 ? 199 : 0, i > 1 ? 199 : 0); assert.ok(Math.abs(r / 6 - corner.x + .5) < .4 && Math.abs(g / 6 - corner.y + .5) < .4, 'Ecke ' + i + ': ' + r / 6 + ' ' + g / 6); });

// PDF: Das JPEG liegt unverändert darin und ist auf dem Server wieder herauszuholen. Fremde PDF bleiben PDF.
const jpeg = new Uint8Array([255, 216, 1, 2, 3, 255, 217]), pdf = scanPdf(jpeg, 1000, 2000), text = Buffer.from(pdf).toString('latin1');
assert.deepEqual([...scannedImage(pdf)], [...jpeg]); assert.equal(scannedImage(makePdf('Rechnung')), null); assert.equal(scannedImage(pdf.slice(0, text.indexOf('stream') + 9)), null);
assert.match(text, /MediaBox \[0 0 421\.00 842\.00\]/); [...text.matchAll(/^(\d{10}) 00000 n/gm)].forEach((row, i) => assert.ok(text.startsWith((i + 1) + ' 0 obj', Number(row[1])), 'Verzeichnis im PDF')); assert.ok(text.startsWith('xref', Number(/startxref\n(\d+)/.exec(text)[1])));

const ai = await startAi();
try {
  await neuTest('Beleg zuschneiden: erkannt, von Hand, gedreht, als PDF', async ({ api, open, phone, server }) => {
    const page = await phone(''), dialog = page.locator('dialog[open]'), drawer = await open('ki'), state = () => api('/api/local/receipt-ai');
    const shoot = async (button, buffer) => { const [camera] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: button }).click()]); await camera.setFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer }); };
    const size = async () => { const picture = dialog.getByAltText('Zugeschnittener Beleg'); await picture.waitFor(); return picture.evaluate(async image => { await image.decode(); return { width: image.naturalWidth, height: image.naturalHeight }; }); };

    // Erkannt: gleich das Ergebnis, ohne Tisch. Der Bon ist 1512 × 2822 Pixel groß und liegt schräg.
    const { bytes } = await photographReceipt(drawer); await shoot('Beleg scannen', bytes);
    const cut = await size(); await checkLayout(page); assert.ok(Math.abs(cut.height / cut.width - 2822 / 1512) < .12, 'Verhältnis des Bons: ' + JSON.stringify(cut)); assert.ok(cut.height <= 2400 && cut.height > 2300);
    const edge = await dialog.getByAltText('Zugeschnittener Beleg').evaluate(image => { const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const paint = canvas.getContext('2d'); paint.drawImage(image, 0, 0); return [.05, .5, .95].flatMap(x => [.05, .95].map(y => paint.getImageData(canvas.width * x, canvas.height * y, 1, 1).data[2])); });
    assert.ok(edge.every(blue => blue > 180), 'überall Papier statt Tisch: ' + edge);
    if (process.env.KLARBUCH_FOTOS) await page.screenshot({ path: process.env.KLARBUCH_FOTOS + '/zugeschnitten.png' });

    // Drehen und wieder zurück.
    await dialog.getByRole('button', { name: 'Drehen' }).click(); await page.waitForFunction(() => { const image = document.querySelector('dialog[open] .scan-picture'); return image && image.naturalWidth > image.naturalHeight; }); for (let i = 0; i < 3; i++) await dialog.getByRole('button', { name: 'Drehen' }).click();
    await page.waitForFunction(() => { const image = document.querySelector('dialog[open] .scan-picture'); return image && image.naturalWidth && image.naturalWidth < image.naturalHeight; });

    // Zuschnitt ändern: Ecke mit dem Finger ziehen. Hochladen geht auch, solange die Ecken noch offen sind.
    await dialog.getByRole('button', { name: 'Zuschnitt ändern' }).click(); const corner = dialog.getByRole('button', { name: 'Ecke unten rechts' }), before = await corner.boundingBox(); await checkLayout(page);
    await page.mouse.move(before.x + 22, before.y + 22); await page.mouse.down(); await page.mouse.move(before.x + 2, before.y - 38, { steps: 4 }); await dialog.locator('.crop-lens').waitFor(); if (process.env.KLARBUCH_FOTOS) await page.screenshot({ path: process.env.KLARBUCH_FOTOS + '/ecken.png' }); await page.mouse.up();
    const after = await corner.boundingBox(); assert.ok(Math.abs(before.x - after.x - 20) < 2 && Math.abs(before.y - after.y - 60) < 2, 'Ecke folgt dem Finger'); assert.equal(await dialog.locator('.crop-lens').count(), 0);
    await corner.press('ArrowLeft'); { const x = (await corner.boundingBox()).x; assert.ok(x < after.x, x + ' statt links von ' + after.x); }
    ai.answers.push(read('Papierladen', 12, { description: 'Papier' })); await dialog.getByRole('button', { name: 'Eintragen lassen' }).click(); await dialog.getByText('Vorgemerkt').waitFor();

    // Abgelegt als PDF, die KI bekommt das Bild daraus.
    const [draft] = (await state()).drafts; assert.match(draft.fileName, /^Scan_[\d-]+_[\d-]+\.pdf$/);
    const asked = JSON.parse(ai.asked.at(-1)).messages[0].content[0]; assert.deepEqual([asked.type, asked.source.media_type], ['image', 'image/jpeg']);
    const file = await fetch(server.origin + '/api/local/receipt-ai/' + draft.id + '/file'); assert.match(file.headers.get('content-type'), /application\/pdf/);
    const stored = new Uint8Array(await file.arrayBuffer()); assert.equal(Buffer.from(scannedImage(stored)).toString('base64'), asked.source.data); if (process.env.KLARBUCH_FOTOS) (await import('node:fs')).writeFileSync(process.env.KLARBUCH_FOTOS + '/scan.pdf', stored);

    // Nur Tisch im Bild: gleich die Ecken. „Ganzes Bild“ nimmt alles.
    await shoot('Nächsten scannen', (await photographReceipt(drawer, { empty: true, width: 1200, height: 1600 })).bytes); await dialog.getByText('Ich habe keinen Rand erkannt').waitFor(); await checkLayout(page);
    await dialog.getByRole('button', { name: 'Ganzes Bild' }).click(); await dialog.getByRole('button', { name: 'Zuschneiden' }).click(); assert.deepEqual(await size(), { width: 1200, height: 1600 });

    // Ohne Erkennung (keine Verbindung zum Netz, alter Browser) bleibt der Weg von Hand.
    const bare = await phone(''); await bare.route('**/*.bin', route => route.abort()); await bare.route('**/scanic*', route => route.abort());
    const [camera] = await Promise.all([bare.waitForEvent('filechooser'), bare.getByRole('button', { name: 'Beleg scannen' }).click()]); await camera.setFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: bytes }); await bare.getByText('Ich habe keinen Rand erkannt').waitFor();
    // Kein Bild: verständliche Meldung statt Stillstand.
    await shoot('Neu aufnehmen', Buffer.from('kein Bild')); await dialog.getByText('kann der Browser nicht öffnen').waitFor(); await checkLayout(page);
  }, { env: ai.env, allowed: [/scanic|\.bin|ERR_FAILED/] });
} finally { await ai.stop(); }
