// E-Mails zerlegen (MIME) und die Teile finden, die als Beleg taugen.
const MAX_BYTES = 10 * 1024 * 1024;

export interface MailPart { type: string; name: string; disposition: string; charset: string; data: Buffer }
export interface ParsedMail {
  subject: string;
  from: string;
  date: string;
  messageId: string;
  listUnsubscribe: boolean;
  contentType: string;
  parts: MailPart[];
}
/** Beleg aus einer Mail: eine Datei oder der Mailtext als HTML, der noch zum PDF werden muss. */
export type ReceiptFile = { name: string; type: string; bytes: Uint8Array; html?: undefined } | { name: string; type: string; html: string };

const unhex = (text: string, pattern: RegExp) => Buffer.from(text.replace(pattern, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
const equalsHex = /=([0-9A-Fa-f]{2})/g, percentHex = /%([0-9A-Fa-f]{2})/g;
function decode(bytes: Buffer, charset = 'utf-8') {
  try { return new TextDecoder(charset.toLowerCase().replace(/^(us-)?ascii$/, 'utf-8')).decode(bytes); } catch { return bytes.toString('latin1'); }
}
const decodeWords = (text = '') => text.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, charset, encoding, word) =>
  decode(/b/i.test(encoding) ? Buffer.from(word, 'base64') : unhex(word.replace(/_/g, ' '), equalsHex), charset));

function headers(raw: string) {
  const out: Record<string, string | undefined> = {};
  for (const line of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) out[line.slice(0, colon).trim().toLowerCase()] ??= line.slice(colon + 1).trim();
  }
  return out;
}
/** Angabe aus einer Kopfzeile, auch in der Schreibweise name*0*=utf-8''…; (RFC 2231). */
function param(header = '', name: string) {
  const single = header.match(new RegExp(name + '\\*0?\\*?=([^;]+)', 'i'));
  if (single) {
    const pieces = [...header.matchAll(new RegExp(name + '\\*(\\d+)\\*?=("?)([^;"]*)\\2', 'gi'))].map(piece => piece[3]);
    const value = pieces.length ? pieces.join('') : single[1].replace(/^"|"$/g, ''), encoded = value.match(/^([^']*)'[^']*'(.*)$/);
    return encoded ? decode(unhex(encoded[2], percentHex), encoded[1] || 'utf-8') : value;
  }
  const plain = header.match(new RegExp('(?:^|;)\\s*' + name + '\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))', 'i'));
  return plain ? decodeWords((plain[1] ?? plain[2]).replace(/\\(.)/g, '$1')) : '';
}
function decodeBody(bytes: Buffer, encoding = '') {
  const text = () => bytes.toString('latin1');
  if (/^base64$/i.test(encoding)) return Buffer.from(text().replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  return /^quoted-printable$/i.test(encoding) ? unhex(text().replace(/=\r?\n/g, ''), equalsHex) : bytes;
}

export function parseMail(raw: Uint8Array, depth = 0): ParsedMail {
  const all = Buffer.from(raw), windows = all.indexOf('\r\n\r\n'), end = windows >= 0 ? windows : all.indexOf('\n\n');
  const h = headers((end < 0 ? all : all.subarray(0, end)).toString('latin1')), content = end < 0 ? Buffer.alloc(0) : all.subarray(end + (windows >= 0 ? 4 : 2));
  const kind = h['content-type'], disposition = h['content-disposition'], type = (kind || 'text/plain').split(';')[0].trim().toLowerCase();
  const mail: ParsedMail = {
    subject: decodeWords(h.subject), from: decodeWords(h.from), date: h.date || '', messageId: h['message-id'] || '',
    listUnsubscribe: !!h['list-unsubscribe'], contentType: type, parts: [],
  };
  const data = () => decodeBody(content, h['content-transfer-encoding']);
  if (type.startsWith('multipart/') && depth < 8) {
    const boundary = param(kind, 'boundary'), marker = Buffer.from('--' + boundary);
    for (let at = boundary ? content.indexOf(marker) : -1; at >= 0;) {
      const start = content.indexOf('\n', at) + 1, next = start > 0 ? content.indexOf(marker, start) : -1;
      if (next < 0) break;
      let stop = next;
      if (content[stop - 1] === 10) stop--;
      if (content[stop - 1] === 13) stop--;
      mail.parts.push(...parseMail(content.subarray(start, stop), depth + 1).parts);
      const after = next + marker.length;
      at = content.subarray(after, after + 2).toString() === '--' ? -1 : next;
    }
  } else if (type === 'message/rfc822' && depth < 8) mail.parts = parseMail(data(), depth + 1).parts;
  else mail.parts.push({
    type, name: param(disposition, 'filename') || param(kind, 'name'), disposition: (disposition || '').split(';')[0].trim().toLowerCase(),
    charset: param(kind, 'charset') || 'utf-8', data: data(),
  });
  return mail;
}

const escape = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? '&quot;');
function attachedReceipt({ type, name, disposition, data }: MailPart): ReceiptFile | null {
  if (data.length > MAX_BYTES || data.length < 200) return null;
  const ending = name.split('.').pop()!.toLowerCase();
  if ((type === 'application/pdf' || ending === 'pdf') && data.subarray(0, 5).toString() === '%PDF-')
    return { name: name || 'Rechnung.pdf', type: 'application/pdf', bytes: data };
  if ((/^(application|text)\/xml$/.test(type) || ending === 'xml') && /<(?:[\w.-]+:)?(?:Invoice|CrossIndustryInvoice)[\s>]/.test(decode(data)))
    return { name: name || 'E-Rechnung.xml', type: 'application/xml', bytes: data };
  if (disposition === 'attachment' && /^image\/(jpeg|png)$/.test(type) && data.length > 20000)
    return { name: name || 'Beleg.' + (type === 'image/png' ? 'png' : 'jpg'), type, bytes: data };
  return null;
}
/** Welche Teile einer Mail als Beleg taugen. Ohne Anhang wird der Mailtext selbst zum Beleg. */
export function receiptFiles(mail: ParsedMail): ReceiptFile[] {
  const files = mail.parts.map(attachedReceipt).filter(file => file !== null);
  if (files.length) return files;
  const shown = (type: string) => mail.parts.find(part => part.type === type && part.disposition !== 'attachment'), html = shown('text/html'), plain = shown('text/plain');
  if (!html && !plain) return [];
  const head = `<div style="font:12px system-ui,sans-serif;color:#555;border-bottom:1px solid #ccc;padding:0 0 8px;margin:0 0 12px">E-Mail-Beleg · Von: ${escape(mail.from)} · Betreff: ${escape(mail.subject)} · ${escape(mail.date)}</div>`;
  const text = html
    ? decode(html.data, html.charset).replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<img\b[^>]*>/gi, '').replace(/<head\b[\s\S]*?<\/head>/i, '')
    : `<pre style="white-space:pre-wrap;font:13px system-ui,sans-serif">${escape(decode(plain!.data, plain!.charset))}</pre>`;
  return [{
    name: (mail.subject || 'E-Mail-Beleg').replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80) + '.pdf', type: 'text/html',
    html: `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:24px">${head}${text}</body></html>`,
  }];
}
