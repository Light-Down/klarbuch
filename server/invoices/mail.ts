// Die E-Mail selbst: Text und Aussehen, fertige Nachricht mit Anhängen und die Übergabe an den Mailserver.
import nodemailer, { type SentMail, type Transport } from 'nodemailer';
import { errorInfo, now } from '../app/common.ts';
import { owner } from '../app/owner.ts';
import type { Row } from '../store/storage.ts';
import { credited, dataOf, esc, eur, invoiceTitle, MEDIA_DESIGN, type Brand } from './format.ts';

/** Adresse, die jede E-Mail als Blindkopie bekommt, oder ''. */
export const ARCHIVE_BCC = String(owner.archiveBcc || '').toLowerCase();
const unique = (addresses: string[]) => [...new Map(addresses.filter(Boolean).map(address => [address.toLowerCase(), address])).values()];

interface Look { ink: string; muted: string; page: string; line: string; warning: string; warningInk: string }
const modern: Look = { ink: '#18181b', muted: '#52525b', page: '#f4f4f5', line: '#e4e4e7', warning: '#fef2f2', warningInk: '#991b1b' };
const classic: Look = { ink: '#24332d', muted: '#52645c', page: '#f3f5f4', line: '#e4e9e6', warning: '#fff3d6', warningInk: '#70520d' };
const looks: Record<string, Look> = {
  'matchmaker-v1': modern,
  'true-love-v1': { ...modern, page: '#f7f5f2' },
  [MEDIA_DESIGN]: { ...modern, ink: '#1b1815', muted: '#655f59', page: '#faf5f0', line: '#dddad6' },
};

export interface MailInput {
  row: Row; profile: Brand; subject: string; text: string; to?: string; link?: { url?: string } | null;
  confirmation?: { amount: number } | Row; statement?: boolean; testing?: boolean;
}
export function emailContent({ row, profile, subject, text, link, confirmation, statement = false, testing = true }: MailInput) {
  const d = dataOf(row), brand = d.brandSnapshot || profile, advances = credited(d);
  const wedding = brand.invoiceDesign === 'true-love-v1', media = brand.invoiceDesign === MEDIA_DESIGN;
  const { ink, muted, page, line, warning, warningInk } = looks[brand.invoiceDesign] ?? classic;
  const accent = media && brand.color.toLowerCase() === '#f2590d' ? '#b63c00' : brand.color; // Markenorange ist für kleine Schrift zu hell
  const heading = confirmation ? 'Zahlungsbestätigung' : statement ? 'Zahlungsübersicht zu Rechnung' : invoiceTitle(row.kind);
  const balance = confirmation ? `Bestätigte ${testing ? 'Testzahlung' : 'Zahlung'}: ${eur(confirmation.amount)}`
    : 'Offener Betrag: ' + eur(row.remaining ?? row.total);
  const lines = (value: string) => esc(value).replace(/\n/g, '<br>'), document = statement ? 'Die Zahlungsübersicht' : 'Die Rechnung';
  const table = (style: string, content: string) => `<table role="presentation" style="${style}"><tr>${content}</tr></table>`;
  const button = link && table('margin:24px 0;border-collapse:collapse', `<td style="background:${accent};padding:14px 22px;border-radius:6px">`
    + `<a href="${esc(link.url)}" style="color:#fff;font-weight:bold;text-decoration:none">`
    + `${testing ? 'Testzahlung mit Stripe öffnen' : 'Mit Stripe bezahlen'}</a></td>`)
    + `<p style="font-size:12px;line-height:1.5">${media ? 'Alternativ können Sie' : 'Alternativ kannst du'} den Link kopieren:<br>`
    + `<a href="${esc(link.url)}" style="color:${accent};word-break:break-all">${esc(link.url)}</a></p>`;
  const body = [
    brand.logo ? `<img src="cid:klarbuch-brand" alt="${esc(brand.name)}" style="max-width:${wedding ? 220 : 180}px;max-height:80px;`
      + 'display:block;margin-bottom:18px">' : '',
    `<p style="margin:0;font-weight:bold;font-size:18px">${esc(brand.name)}</p>`,
    testing ? `<p style="padding:10px;background:${warning};color:${warningInk};font-size:12px">TESTUMGEBUNG · Dies ist eine Testrechnung. `
      + 'Stripe-Links führen ausschließlich zu Testzahlungen.</p>' : '',
    `<h1 style="${wedding ? 'font-family:Georgia,Times,serif;font-weight:400;' : ''}font-size:25px;margin:25px 0 8px">`,
    `${esc(heading)} ${esc(row.number)}</h1><p style="font-size:14px;color:${muted}">${esc(d.customer)} · `,
    `${row.kind === 'final' ? 'Gesamtbetrag ' : 'Rechnungsbetrag '}${eur(row.total)}${advances ? ' · Anzahlung ' + eur(advances) : ''}`,
    `<br><strong>${balance}</strong></p><p style="font-size:15px;line-height:1.7">${lines(text)}</p>${button || ''}`,
    `<p style="font-size:13px;line-height:1.6">${document} ${media ? 'finden Sie' : 'findest du'} als PDF im Anhang.</p>`,
    `<hr style="border:0;border-top:1px solid ${line};margin:25px 0"><p style="font-size:11px;color:${muted};line-height:1.6">`,
    `${esc(d.sender)}<br>${lines(d.address)}<br>${esc(profile.replyTo || profile.from)}</p>`,
  ].join('');
  const html = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + `<body style="margin:0;background:${page};font-family:Arial,sans-serif;color:${ink}">`
    + table('width:100%;border-collapse:collapse', '<td style="padding:24px 12px">'
      + table('width:100%;max-width:600px;margin:auto;border-collapse:collapse;background:#fff',
        `<td style="padding:28px;border-top:5px solid ${brand.color}">${body}</td>`) + '</td>') + '</body></html>';
  const plain = [
    testing ? 'TESTUMGEBUNG · Testrechnung / ausschließlich Stripe-Testzahlungen\n' : null,
    brand.name, `${heading} ${row.number} · ${eur(row.total)}`, advances ? 'Verrechnete Anzahlung: ' + eur(advances) : null, balance, '',
    text, '', document + ' ist als PDF angehängt.', link ? `${testing ? 'Testzahlungslink' : 'Zahlungslink'}: ${link.url}` : null, '',
    d.sender, d.address,
  ];
  return {
    subject: (testing ? '[TEST] ' : '') + subject.replace(/^\[TEST\]\s*/i, ''), html, text: plain.filter(part => part !== null).join('\n'),
  };
}

export interface Attachment { filename: string; bytes: Uint8Array }
/** Baut die vollständige Nachricht (.eml), so wie sie archiviert und verschickt wird. */
export async function buildMessage(
  profile: Brand, record: Row, content: { subject: string; html: string; text: string }, pdfs: Attachment[], logo?: string, date?: Date,
) {
  const attachments: object[] = pdfs.map(pdf => ({ filename: pdf.filename, content: pdf.bytes, contentType: 'application/pdf' }));
  if (logo) {
    const [type, extension] = logo.startsWith('data:image/png') ? ['image/png', 'png'] : ['image/jpeg', 'jpg'];
    attachments.push({
      filename: 'logo.' + extension, content: Buffer.from(logo.split(',')[1], 'base64'), contentType: type, cid: 'klarbuch-brand',
    });
  }
  const builder = nodemailer.createTransport({
    streamTransport: true, buffer: true, newline: 'windows', disableFileAccess: true, disableUrlAccess: true,
  });
  const { message } = await builder.sendMail({
    ...content, from: { name: profile.name, address: profile.from }, to: unique([record.to, record.to2]),
    replyTo: profile.replyTo || profile.from, messageId: record.messageId, date, attachments,
  });
  return message as Buffer;
}

/** Hält fest, wen der Mailserver angenommen hat. true, wenn mindestens ein Kunde dabei ist. */
function recordResult(record: Row, result: SentMail) {
  const accepted = (result.accepted || []).map(address => String(address).toLowerCase());
  delete record.bccStatus;
  delete record.archiveWarning;
  delete record.recipientWarning;
  if (ARCHIVE_BCC) {
    record.bccStatus = accepted.includes(ARCHIVE_BCC) ? 'accepted' : 'failed';
    if (record.bccStatus === 'failed') record.archiveWarning = 'Die BCC-Kopie wurde vom Mailserver nicht angenommen. '
      + 'Die Kunden-E-Mail bitte nicht deshalb erneut senden.';
  }
  const customers = unique([record.to, record.to2]), rejected = customers.filter(address => !accepted.includes(address.toLowerCase()));
  record.recipientStatus = customers.map(address => ({ address, state: rejected.includes(address) ? 'rejected' : 'accepted' }));
  if (rejected.length) record.recipientWarning = 'Nicht vom Mailserver angenommen: ' + rejected.join(', ')
    + '. Bereits angenommene Empfänger bitte nicht erneut anschreiben.';
  return rejected.length < customers.length;
}
/** Setzt den Endstand eines gescheiterten oder unklaren Versands, auch für die Blindkopie. */
export function markFailed(record: Row, state: 'failed' | 'unknown', error: string) {
  Object.assign(record, { state, error });
  if (record.bccStatus === 'pending') record.bccStatus = state === 'unknown' ? 'unknown' : 'not_sent';
}
/** Übergibt die Nachricht genau einmal und trägt das Ergebnis in record ein. Bleibt die Antwort aus, ist es „unknown“. */
export async function handOver(transport: Transport, from: string, record: Row, raw: Uint8Array, texts: { failed: string; unknown: string }) {
  try {
    const result = await transport.sendMail({ envelope: { from, to: unique([record.to, record.to2, ARCHIVE_BCC]) }, raw });
    if (!recordResult(record, result)) throw Object.assign(Error(), { code: 'EENVELOPE' });
    Object.assign(record, { state: 'sent', sentAt: now(), statusText: 'Vom Mailserver angenommen' });
    delete record.error;
    return result.messageId;
  } catch (e) {
    const { code } = errorInfo(e), response = Number((e as Row | null)?.responseCode);
    const state = code === 'EAUTH' || code === 'EENVELOPE' || (response >= 400 && response <= 599) ? 'failed' : 'unknown';
    markFailed(record, state, texts[state]);
  }
}
