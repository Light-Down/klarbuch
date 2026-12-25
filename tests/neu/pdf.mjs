// PDFs zeichnet Klarbuch selbst (ui/pdf.tsx), weil das iPhone eingebettete PDFs weiß lässt. Geprüft wird, was wirklich auf der
// Zeichenfläche steht: in der Vorschau, groß über „Original öffnen“, mit mehreren Seiten, mit Bild und wenn die Datei kaputt ist.
import assert from 'node:assert/strict';
import { neuTest } from '../fixtures/neu.mjs';

/** Einfaches PDF: je Seite ein Text in Helvetica ohne eingebettete Schrift und ein schwarzer Balken. */
function pdfOf(texts) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${texts.map((_, i) => 4 + i * 2 + ' 0 R').join(' ')}]/Count ${texts.length}>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  texts.forEach((text, i) => {
    const content = `BT /F1 40 Tf 60 700 Td (${text}) Tj ET 60 400 300 40 re f`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${content.length}>>stream\n${content}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const at = objects.map((object, i) => { const start = out.length; out += `${i + 1} 0 obj${object}endobj\n`; return start; }), xref = out.length;
  return Buffer.from(out + `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}
/** Anteil dunkler Bildpunkte im Textbereich und im Balken der ersten Seite. */
const inked = canvas => canvas.evaluate(el => {
  const dark = (top, bottom) => { const y = Math.round(el.height * top), h = Math.round(el.height * bottom) - y, { data } = el.getContext('2d').getImageData(0, y, el.width, h); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 3] > 200) n++; return n / (data.length / 4); };
  return { text: dark(0.1, 0.2), bar: dark(0.47, 0.53) };
});

await neuTest('PDF: Vorschau und Original am Handy und am Rechner', async ({ api, open, phone }) => {
  const day = new Date().toISOString().slice(0, 10), add = async (name, bytes) => {
    const form = new FormData(); for (const [key, value] of Object.entries({ date: day, description: name, type: 'expense', amount: '12', category: 'Material', classification: 'operating', turnover: '0' })) form.set(key, value);
    form.set('file', new File([bytes], name + '.pdf', { type: 'application/pdf' })); await api('/api/entries', form);
  };
  await add('Dreiseitig', pdfOf(['Seite eins', 'Seite zwei', 'Seite drei'])); await add('Kaputt', Buffer.from('%PDF-1.4\nkein Inhalt'));

  for (const [where, start] of [['Handy', phone], ['Rechner', open]]) {
    const page = await start('receipts?tab=library');
    await page.getByText('Dreiseitig').first().click();
    const small = page.locator('.file-pdf'); await small.locator('canvas').first().waitFor();
    const ink = await inked(small.locator('canvas').first()); assert.ok(ink.text > 0.01 && ink.bar > 0.3, where + ': Text und Balken sind zu sehen, ' + JSON.stringify(ink));
    if (where === 'Rechner') continue;

    // „Original öffnen“: alle Seiten, Tippen vergrößert, weit entfernte Seiten geben ihr Bild wieder frei.
    await page.getByRole('link', { name: 'Original öffnen' }).tap();
    const viewer = page.locator('.viewer'); await viewer.locator('canvas').first().waitFor(); assert.ok((await inked(viewer.locator('canvas').first())).bar > 0.3);
    assert.equal(await viewer.getByRole('button', { name: /^Seite \d von 3/ }).count(), 3);
    await viewer.getByRole('button', { name: /^Seite 3 von 3/ }).scrollIntoViewIfNeeded(); await viewer.getByRole('button', { name: /^Seite 3/ }).locator('canvas').waitFor();
    const before = (await viewer.getByRole('button', { name: /^Seite 3/ }).boundingBox()).width; await viewer.getByRole('button', { name: 'Seite 3 von 3, vergrößern' }).tap();
    await viewer.getByRole('button', { name: 'Seite 3 von 3, verkleinern' }).waitFor(); assert.ok((await viewer.getByRole('button', { name: /^Seite 3/ }).boundingBox()).width > before * 2);
    await viewer.getByRole('button', { name: /^Seite 1/ }).locator('canvas').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Zurück' }).tap(); await viewer.waitFor({ state: 'detached' });

    const bad = await phone('receipts?tab=library'); await bad.getByText('Kaputt').first().tap(); await bad.getByText('Dieses PDF lässt sich hier nicht anzeigen.').waitFor();
  }
});
