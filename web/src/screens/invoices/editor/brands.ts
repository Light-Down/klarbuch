// Marken (Absenderprofile) mit Texten, Paketen und Postfach. Gepflegt werden sie in den Einstellungen.
import { useApi } from '../../../api/client.ts';

export interface Product { id: string; name: string; description: string; unit: string; price: number }
export type InvoiceKind = 'standard' | 'advance' | 'final';

export interface Brand {
  id: string;
  name: string;
  from: string;
  replyTo: string;
  color: string;
  logo: string;
  invoiceDesign: 'classic' | 'matchmaker-v1' | 'true-love-v1' | 'olenberg-media-v1';
  invoiceIntro: string;
  invoiceClosing: string;
  products?: Product[];
  text: string;
  emailTemplates?: Partial<Record<InvoiceKind, { pdf: string; stripe: string }>>;
  passwordConfigured: boolean;
}

export const useBrands = () => useApi<{ profiles: Brand[] }>('local/invoice-profiles');

const kindTitles: Record<string, string> = { advance: 'Anzahlungsrechnung', final: 'Schlussrechnung', cancellation: 'Stornorechnung' };
export const kindTitle = (kind: string) => kindTitles[kind] ?? 'Rechnung';

/** Vorschläge je Rechnungsdesign. Ohne eigene Einleitung gilt der Text der Marke. */
interface Wording { placeholder: string; advance: string; intro?: Partial<Record<InvoiceKind, string>> }
const wordings: Record<Brand['invoiceDesign'], Wording> = {
  classic: { placeholder: 'z. B. Shooting oder Bildbearbeitung', advance: 'Anzahlung für den vereinbarten Foto-Walk' },
  'matchmaker-v1': {
    placeholder: 'z. B. Foto-Walk · 90 Minuten inkl. 15 bearbeiteter Fotos', advance: 'Anzahlung für den vereinbarten Foto-Walk',
    intro: {
      advance: 'Vielen Dank für deine Buchung. Wie vereinbart berechne ich dir folgende Anzahlung.',
      final: 'Vielen Dank für dein Vertrauen. Hier findest du die Abrechnung der vereinbarten Leistungen. Bereits bezahlte Anzahlungen werden unten berücksichtigt.'
    }
  },
  'true-love-v1': {
    placeholder: 'z. B. Hochzeitsbegleitung · 8 Stunden inkl. Bildbearbeitung', advance: 'Anzahlung für die vereinbarte Hochzeitsbegleitung',
    intro: {
      advance: 'Vielen Dank für euer Vertrauen. Wie vereinbart berechne ich euch folgende Anzahlung für eure Hochzeitsbegleitung.',
      final: 'Vielen Dank für euer Vertrauen. Hier findet ihr die Abrechnung eurer Hochzeitsbegleitung. Eure bereits bezahlte Anzahlung wird unten berücksichtigt.'
    }
  },
  'olenberg-media-v1': {
    placeholder: 'z. B. Fotoshooting · halber Tag, 20 bearbeitete Fotos', advance: 'Anzahlung für den vereinbarten Auftrag',
    intro: {
      advance: 'Guten Tag,\nvielen Dank für Ihren Auftrag. Wie vereinbart berechne ich vorab eine Anzahlung.',
      final: 'Guten Tag,\nhier ist die Abrechnung des gesamten Auftrags. Ihre bezahlte Anzahlung ist unten abgezogen.'
    }
  }
};
export const wordingOf = (brand: Brand | undefined) => wordings[brand?.invoiceDesign ?? 'classic'] ?? wordings.classic;
