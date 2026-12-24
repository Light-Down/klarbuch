// Texte und Regeln rund um den Versand: Nachrichtenvorlagen je Marke und Rechnungsart. Ohne Node-Module, die Oberfläche nutzt sie mit.
import { MEDIA_DESIGN } from './format.ts';

const kinds = ['standard', 'advance', 'final'] as const, modes = ['pdf', 'stripe'] as const;
export type InvoiceKind = (typeof kinds)[number];
export type Templates = Record<InvoiceKind, Record<(typeof modes)[number], string>>;
interface Profile { name: string; invoiceDesign?: string; emailTemplates?: Partial<Record<InvoiceKind, { pdf?: string; stripe?: string }>> }

/** Wie eine Marke ihre Kunden anspricht: „du“, für Hochzeitspaare „ihr“, für Geschäftskunden „Sie“. */
const voices = {
  you: {
    start: 'Hallo,\n\nvielen Dank für dein Vertrauen. ',
    standard: 'Im Anhang findest du deine Rechnung für die vereinbarten Leistungen.',
    advance: 'Im Anhang findest du deine Anzahlungsrechnung für die vereinbarten Leistungen.',
    final: 'Im Anhang findest du deine Schlussrechnung. Deine bereits bezahlte Anzahlung ist berücksichtigt.',
    stripe: 'Den offenen Betrag kannst du bequem über den Zahlungsbutton begleichen.', pdf: 'Die Zahlungsinformationen findest du in der Rechnung.',
    end: '\n\nBei Fragen melde dich gern bei mir.\n\nViele Grüße\n',
    finalIntro: 'Vielen Dank für dein Vertrauen. Hier findest du die Abrechnung der vereinbarten Leistungen. Bereits bezahlte Anzahlungen werden unten berücksichtigt.',
    paid: ['Hallo,\n\ndeine ', 'Die Rechnung findest du noch einmal im Anhang.\n\nViele Grüße'],
  },
  couple: {
    start: 'Hallo ihr beiden,\n\nvielen Dank für euer Vertrauen. ',
    standard: 'Im Anhang findet ihr eure Rechnung für die vereinbarte Hochzeitsbegleitung.',
    advance: 'Im Anhang findet ihr eure Anzahlungsrechnung für die vereinbarte Hochzeitsbegleitung.',
    final: 'Im Anhang findet ihr eure Schlussrechnung für eure Hochzeitsbegleitung. Eure bereits bezahlte Anzahlung ist berücksichtigt.',
    stripe: 'Den offenen Betrag könnt ihr bequem über den Zahlungsbutton begleichen.', pdf: 'Die Zahlungsinformationen findet ihr in der Rechnung.',
    end: '\n\nBei Fragen meldet euch gern bei mir.\n\nLiebe Grüße\nMark\nTrue Love · Hochzeitsfotografie',
    finalIntro: 'Vielen Dank für euer Vertrauen. Hier findet ihr die Abrechnung eurer Hochzeitsbegleitung. Eure bereits bezahlte Anzahlung wird unten berücksichtigt.',
    paid: ['Hallo ihr beiden,\n\neure ', 'Die Rechnung findet ihr noch einmal im Anhang.\n\nLiebe Grüße\nMark\nTrue Love · Hochzeitsfotografie'],
  },
  formal: {
    start: 'Guten Tag,\n\nvielen Dank für Ihren Auftrag. ',
    standard: 'Im Anhang finden Sie Ihre Rechnung.',
    advance: 'Im Anhang finden Sie die vereinbarte Anzahlungsrechnung.',
    final: 'Im Anhang finden Sie Ihre Schlussrechnung. Ihre Anzahlung ist bereits abgezogen.',
    stripe: 'Den offenen Betrag können Sie bequem über den Zahlungsbutton begleichen.', pdf: 'Die Zahlungsangaben stehen in der Rechnung.',
    end: '\n\nBei Fragen melden Sie sich gern bei mir.\n\nViele Grüße\n',
    finalIntro: 'Guten Tag,\nhier ist die Abrechnung des gesamten Auftrags. Ihre bezahlte Anzahlung ist unten abgezogen.',
    paid: ['Guten Tag,\n\nIhre ', 'Die Rechnung finden Sie noch einmal im Anhang.\n\nViele Grüße\n'],
  },
} as const;
const voiceOf = (design?: string) => design === 'true-love-v1' ? voices.couple : design === MEDIA_DESIGN ? voices.formal : voices.you;

/** Einleitung einer Schlussrechnung, zu der es eine bezahlte Anzahlung gibt. */
export const finalIntro = (design?: string) => voiceOf(design).finalIntro;
/** Text der automatischen Zahlungsbestätigung. what: „Zahlung über … für Rechnung …“. */
export function paidText(design: string | undefined, name: string, what: string) {
  const voice = voiceOf(design), [start, end] = voice.paid;
  return start + what + ' wurde von Stripe erfolgreich bestätigt. Vielen Dank!\n\n' + end + (voice === voices.formal ? name : '');
}

/** Alle Nachrichtenvorlagen einer Marke. Eigene Texte gehen vor. */
export function emailTemplates(profile: Profile) {
  const voice = voiceOf(profile.invoiceDesign), end = voice.end + (voice === voices.couple ? '' : profile.name);
  return Object.fromEntries(kinds.map(kind => [kind, Object.fromEntries(modes.map(mode =>
    [mode, profile.emailTemplates?.[kind]?.[mode] || voice.start + voice[kind] + '\n\n' + voice[mode] + end]))])) as Templates;
}
export function validateEmailTemplates(input: Profile['emailTemplates'], profile: Profile) {
  const templates = emailTemplates({ ...profile, emailTemplates: input });
  for (const text of Object.values(templates).flatMap(group => Object.values(group)))
    if (typeof text !== 'string' || !text.trim() || text.length > 5000) throw Error('Bitte Nachrichtenvorlagen bis 5.000 Zeichen prüfen.');
  return templates;
}

export function deliveryMode(input: { mode?: string; includeLink?: boolean }) {
  if (input.mode !== undefined && !['pdf-email', 'stripe-email'].includes(input.mode)) throw Error('Bitte einen gültigen Versandweg wählen.');
  const mode = input.mode || (input.includeLink ? 'stripe-email' : 'pdf-email');
  if (input.mode && input.includeLink !== undefined && !!input.includeLink !== (mode === 'stripe-email')) throw Error('Versandweg und Zahlungslink widersprechen sich.');
  return mode;
}
