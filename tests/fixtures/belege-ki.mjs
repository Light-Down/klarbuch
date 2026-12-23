// Attrappe der KI für die Belege-Tests: ein kleiner Server, der statt Anthropic antwortet. Es geht nie etwas ins Netz.
import http from 'node:http';

const day = n => new Date(Date.now() - n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
/** Gelesener Beleg mit erfundenen Werten; extra überschreibt einzelne Felder. */
export const read = (vendor, gross, extra = {}) => ({ is_receipt: true, direction: 'expense', document_type: 'Rechnung', vendor, invoice_number: 'B-100001', invoice_date: day(1), currency: 'EUR', gross_total: gross, net_total: 0, vat_total: 0, vat_rate: 19, description: 'Zubehör', category: 'Material & Waren', business_share: 100, share_reason: '', confidence: 'hoch', paid_from_balance: false, hints: '', share_from_comment: false, paid_cash: false, ...extra });
export { day };

export async function startAi() {
  const answers = [], asked = []; let delay = 0;
  const server = http.createServer(async (request, response) => {
    let text = ''; for await (const part of request) text += part;
    asked.push(text);
    const next = answers.shift();
    if (delay) await new Promise(done => setTimeout(done, delay));
    response.setHeader('content-type', 'application/json');
    if (!next) { response.statusCode = 400; response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Datei unlesbar' } })); return; }
    response.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'attrappe', content: [{ type: 'text', text: JSON.stringify(next) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { env: { ANTHROPIC_API_KEY: 'attrappe', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + server.address().port }, answers, asked, slow: ms => { delay = ms; }, stop: () => new Promise(done => server.close(done)) };
}

/** Bild eines erfundenen Kassenbons, im Browser gezeichnet. Der Stempel macht jede Datei einmalig. */
export async function drawReceipt(browserPage, vendor, amount, { type = 'jpeg', width = 900 } = {}) {
  const data = await browserPage.evaluate(([name, sum, kind, w]) => {
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = Math.round(w * 1.5);
    const g = canvas.getContext('2d'), u = w / 30; g.fillStyle = '#fbfaf7'; g.fillRect(0, 0, w, canvas.height); g.fillStyle = '#222'; g.textAlign = 'center';
    g.font = 'bold ' + u * 2 + 'px monospace'; g.fillText(name, w / 2, u * 5); g.font = u * 1.1 + 'px monospace'; g.fillText('Musterweg 1, 12345 Musterstadt', w / 2, u * 8);
    g.textAlign = 'left'; ['Artikel A', 'Artikel B', 'MwSt 19 %'].forEach((line, i) => g.fillText(line, u * 3, u * (14 + i * 3)));
    g.font = 'bold ' + u * 1.6 + 'px monospace'; g.fillText('SUMME', u * 3, u * 28); g.textAlign = 'right'; g.fillText(sum, w - u * 3, u * 28); g.font = u * .8 + 'px monospace'; g.fillText(String(Math.random()), w - u * 3, u * 40);
    return canvas.toDataURL('image/' + kind).split(',')[1];
  }, [vendor, amount, type, width]);
  return Buffer.from(data, 'base64');
}

/** Foto eines Bons, der leicht schräg auf einem dunklen Tisch liegt. corners: seine Ecken im Foto. empty: nur der Tisch. */
export async function photographReceipt(browserPage, { width = 3024, height = 4032, turn = 7, empty = false } = {}) {
  const { data, corners } = await browserPage.evaluate(([w, h, degrees, bare]) => {
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; const g = canvas.getContext('2d'), rad = degrees * Math.PI / 180, pw = w * .5, ph = h * .7, u = pw / 30;
    g.fillStyle = '#5b3a24'; g.fillRect(0, 0, w, h); g.strokeStyle = '#4c301d'; g.lineWidth = u / 3; for (let y = 0; y < h; y += u * 5) { g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w / 3, y + u, w / 2, y - u, w, y + u / 2); g.stroke(); }
    if (bare) return { data: canvas.toDataURL('image/jpeg', .9).split(',')[1] };
    g.translate(w / 2, h / 2); g.rotate(rad); g.shadowColor = '#000'; g.shadowBlur = u; g.fillStyle = '#f6f4ee'; g.fillRect(-pw / 2, -ph / 2, pw, ph); g.shadowBlur = 0; g.fillStyle = '#222'; g.textAlign = 'center'; g.font = 'bold ' + u * 2.4 + 'px monospace'; g.fillText('Papierladen', 0, -ph / 2 + u * 5);
    g.font = u * 1.3 + 'px monospace'; for (let i = 0; i < 12; i++) g.fillText('Artikel ' + (i + 1) + ' ............ 1,00', 0, -ph / 2 + u * (10 + i * 2.6)); g.font = 'bold ' + u * 2 + 'px monospace'; g.fillText('SUMME 12,00 EUR', 0, -ph / 2 + u * 45);
    const at = (x, y) => ({ x: w / 2 + x * Math.cos(rad) - y * Math.sin(rad), y: h / 2 + x * Math.sin(rad) + y * Math.cos(rad) });
    return { data: canvas.toDataURL('image/jpeg', .9).split(',')[1], corners: [at(-pw / 2, -ph / 2), at(pw / 2, -ph / 2), at(pw / 2, ph / 2), at(-pw / 2, ph / 2)] };
  }, [width, height, turn, empty]);
  return { bytes: Buffer.from(data, 'base64'), corners };
}

/** Kleines gültiges PDF mit einer Zeile Text. */
export function makePdf(text) {
  const stream = 'BT /F1 22 Tf 60 740 Td (' + text + ') Tj ET', parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  parts.forEach((part, i) => { at.push(out.length); out += (i + 1) + ' 0 obj\n' + part + '\nendobj\n'; });
  const xref = out.length; out += 'xref\n0 6\n0000000000 65535 f \n' + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  return Buffer.from(out, 'latin1');
}

/** Lädt einen Beleg über die API hoch und wartet, bis er gelesen ist. */
export async function upload(api, ai, name, bytes, answer, { scan = false, comment = '' } = {}) {
  if (answer) ai.answers.push(answer);
  const form = new FormData(); form.set('file', new File([bytes], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' })); if (scan) { form.set('scan', '1'); form.set('comment', comment); }
  const { id } = await api('/api/local/receipt-ai/upload', form);
  for (let i = 0; i < 100; i++) { const item = (await api('/api/local/receipt-ai')).drafts.find(draft => draft.id === id); if (item?.status !== 'pending') return id; await new Promise(done => setTimeout(done, 50)); }
  throw Error('Beleg wurde nicht gelesen');
}
