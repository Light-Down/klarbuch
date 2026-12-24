// Regeln und Texte der Einstellungen ohne React, geprüft in tests/neu/einstellungen.mjs.
import type { Brand, FullStatus, LinkPayment, OnlineObject, StripeRow, TemplateKind, Templates } from './types.ts';

/** Stripe-Konto nur gekürzt zeigen: acct_1ABC…WXYZ wird zu acct_…WXYZ. */
export const maskAccount = (account: string | null | undefined) => { const text = account ?? ''; return text.length > 12 ? text.slice(0, 5) + '…' + text.slice(-4) : text; };

export interface Problem { title: string; text: string }
/** Alles, was bei Sicherung, Ablage und den Nacharbeiten zu prüfen ist. */
export function backupProblems(status: Pick<FullStatus, 'backupError' | 'archiveError' | 'driveError' | 'driveRoot' | 'driveArchive' | 'automations' | 'yearArchive'>): Problem[] {
  const out: Problem[] = [], add = (title: string, text: string | null | undefined) => { if (text) out.push({ title, text }); };
  add('Die letzte Sicherung hat nicht geklappt', status.backupError);
  add('Dokumente konnten nicht abgelegt werden', status.archiveError);
  add('Das Jahresarchiv hat nicht geklappt', status.yearArchive?.error && status.yearArchive.error + ' Klarbuch versucht es stündlich noch einmal.');
  // Ohne eingerichteten Drive-Ordner meldet der Server denselben Fehler. Das ist dann kein Problem, sondern eine Einstellung.
  if (status.driveRoot) add('Die Kopie nach Google Drive hat nicht geklappt', status.driveError);
  if (status.driveRoot && status.driveArchive?.pending) add('Kopien nach Google Drive stehen aus', (status.driveArchive.pending === 1 ? '1 PDF wartet' : status.driveArchive.pending + ' PDFs warten') + ' auf die Kopie.');
  const group = (title: string, items: { error?: string }[], fallback: string) => { if (items.length) add(title + (items.length > 1 ? ' (' + items.length + ')' : ''), [...new Set(items.map(item => item.error || fallback))].join(' ')); };
  group('Zahlungsbestätigung nicht versendet', (status.automations?.paymentConfirmations ?? []).filter(item => ['pending', 'failed', 'unknown'].includes(item.state)), 'Bitte den Versandverlauf der Rechnung prüfen.');
  group('Gebührennachweis fehlt noch', (status.automations?.feeEvidence ?? []).filter(item => item.state === 'pending'), 'Klarbuch versucht es von selbst noch einmal.');
  return out;
}

const kinds: Record<TemplateKind, string> = { standard: 'Rechnung', advance: 'Anzahlungsrechnung', final: 'Schlussrechnung' };
export function defaultTemplates(name: string, design = 'classic'): Templates {
  const formal = design === 'olenberg-media-v1';
  const text = (kind: TemplateKind, stripe: boolean) => formal ? 'Guten Tag,\n\nIm Anhang finden Sie Ihre ' + kinds[kind] + '. ' + (stripe ? 'Den offenen Betrag können Sie über den Zahlungsbutton begleichen.' : 'Die Zahlungsangaben stehen in der Rechnung.') + '\n\nViele Grüße\n' + name : 'Hallo,\n\nIm Anhang findest du deine ' + kinds[kind] + '. ' + (stripe ? 'Den offenen Betrag kannst du über den Zahlungsbutton begleichen.' : 'Die Zahlungsinformationen findest du in der Rechnung.') + '\n\nViele Grüße\n' + name;
  const both = (kind: TemplateKind) => ({ pdf: text(kind, false), stripe: text(kind, true) });
  return { standard: both('standard'), advance: both('advance'), final: both('final') };
}
export const newBrand = (from: string): Brand => ({
  id: '', name: '', from, replyTo: '', color: '#315f54', logo: '', text: 'Hallo,\n\nanbei erhältst du deine Rechnung. Vielen Dank für deinen Auftrag!\n\nViele Grüße',
  invoiceDesign: 'classic', invoiceIntro: '', invoiceClosing: '', products: [], smtp: { host: '', port: 587, user: '' }, emailTemplates: defaultTemplates(''), passwordConfigured: false, smtpStatus: null
});
/** Vorlagen, die noch dem Standard entsprechen, ziehen mit Markennamen und Design (Du oder Sie) mit. Selbst geschriebene bleiben, wie sie sind. */
export function renameTemplates(templates: Templates, before: string, after: string, design = 'classic', nextDesign = design): Templates {
  const old = defaultTemplates(before, design), next = defaultTemplates(after, nextDesign), out = structuredClone(templates);
  for (const kind of ['standard', 'advance', 'final'] as const) for (const mode of ['pdf', 'stripe'] as const) if (templates[kind][mode] === old[kind][mode]) out[kind][mode] = next[kind][mode];
  return out;
}
type Access = Pick<Brand, 'from' | 'smtp' | 'passwordConfigured'>;
/** Nach einem Wechsel von Server, Login oder Absender gilt das gespeicherte Passwort nicht mehr (Regel des Servers). */
export const needsPassword = (before: Access, now: Access) => before.passwordConfigured && (before.from !== now.from.trim().toLowerCase() || before.smtp.host !== now.smtp.host.trim() || before.smtp.port !== now.smtp.port || before.smtp.user !== (now.smtp.user.trim() || now.from.trim()));

/** Marke mit eigenem Zugang statt eines Postfachs aus der Liste. */
export const ownAccess = (brand: Brand) => !brand.mailboxId && !!brand.smtp.host;

export const usd = (value: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' }).format(value);
/** Betrag in der kleinsten Einheit einer beliebigen Währung. */
export function stripeAmount(amount: number, currency: string) {
  try { const format = new Intl.NumberFormat('de-DE', { style: 'currency', currency }); return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)); }
  catch { return amount + ' kleinste Einheiten ' + currency.toUpperCase(); }
}
export const stripeKind: Record<StripeRow['kind'], string> = { receipt: 'Zahlung', refund: 'Rückzahlung', fee: 'Gebühr', payout: 'Auszahlung', unsupported: 'Bitte selbst prüfen' };
export const maxImport = 50;
export const linkState: Record<string, { name: string; tone: 'ok' | 'warn' | 'bad' | 'info' }> = {
  ready: { name: 'Bereit zum Übernehmen', tone: 'info' }, pending: { name: 'Zahlung wird bestätigt', tone: 'info' }, pending_balance: { name: 'Gebühr noch nicht abgerechnet', tone: 'info' },
  failed: { name: 'Zahlung fehlgeschlagen', tone: 'bad' }, review: { name: 'Bitte selbst prüfen', tone: 'warn' }, imported: { name: 'Übernommen', tone: 'ok' }
};
export const openPayments = (payments: LinkPayment[]) => payments.filter(payment => payment.state !== 'imported');

export interface OnlinePayment { id: string; kind?: string; method?: string; date: string; amount: number; fee?: number | null; chargeId?: string; transactionId?: string }
export interface OnlineContract {
  id: string; customer: string; reference: string; acceptedAt: string; documentId: string;
  invoice: { id: string; number: string; total: number; status: string } | null;
  payments: OnlinePayment[]; paid: number; remaining: number; deliveries: { id: string; text: string; bad: boolean }[];
}
const deliveryKind: Record<string, string> = { contract: 'Vertragsbestätigung', billing_invoice: 'Anzahlungsrechnung', payment_received: 'Zahlungsbestätigung' };
const deliveryState: Record<string, string> = { spooled: 'als Testmail gespeichert', smtp_accepted: 'vom Mailserver angenommen', queued: 'zum Versand vorbereitet', sending: 'Versand läuft', uncertain: 'Versand unklar, bitte prüfen', failed: 'Versand fehlgeschlagen' };
/** Verträge aus dem Online-Abgleich mit ihrer Rechnung, den Zahlungen und E-Mails. Neueste zuerst. */
export function onlineContracts(objects: OnlineObject[]): OnlineContract[] {
  const of = (kind: string) => objects.filter(item => item.key.startsWith('online/object/' + kind + '/')) as (OnlineObject & Record<string, any>)[];
  const invoices = of('invoice'), payments = of('payment'), deliveries = of('delivery');
  return of('contract').sort((a, b) => b.acceptedAt - a.acceptedAt).map(contract => {
    const invoice = invoices.find(item => item.contractId === contract.id), own = invoice ? payments.filter(item => item.invoiceId === invoice.id) : [];
    const paid = own.reduce((sum, item) => sum + (item.kind === 'refund' ? -item.amount : item.amount), 0);
    return {
      id: contract.id, customer: contract.customer?.name ?? '', reference: contract.reference, acceptedAt: new Date(contract.acceptedAt * 1000).toISOString(), documentId: contract.localDocumentId,
      invoice: invoice ? { id: invoice.id, number: invoice.row.number, total: invoice.row.total, status: invoice.row.status } : null,
      payments: own as unknown as OnlinePayment[], paid, remaining: invoice && invoice.row.status !== 'cancelled' ? Math.max(0, invoice.row.total - paid) : 0,
      deliveries: invoice ? deliveries.filter(item => item.invoiceId === invoice.id).map(item => ({ id: item.key, bad: ['uncertain', 'failed'].includes(item.state), text: (deliveryKind[item.kind] ?? item.kind) + (item.recipientRole === 'admin' ? ' an mich' : '') + ': ' + (deliveryState[item.state] ?? item.state) + (item.includesPaymentLink ? ', mit Zahlungslink' : '') })) : []
    };
  });
}
export const onlineWarnings = (objects: OnlineObject[], conflicts: { reason?: string; message?: string; type?: string }[]) =>
  [...conflicts, ...objects.filter(item => /^online\/object\/(payment_review|sync_warning|dispute|customer_review)\//.test(item.key)) as { reason?: string; message?: string; type?: string }[]].map(item => item.reason || item.message || item.type || 'Zuordnung prüfen');

/** Heute nur die Uhrzeit, sonst das Datum. */
export function shortTime(iso: string, now = new Date()) {
  const day = (value: Date) => value.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }), at = new Date(iso);
  return day(at) === day(now) ? 'Heute ' + at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) : day(at);
}
