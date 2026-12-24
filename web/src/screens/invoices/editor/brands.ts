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

export const kindTitle = (kind: string) => ({ standard: 'Rechnung', advance: 'Anzahlungsrechnung', final: 'Schlussrechnung' }[kind] ?? 'Rechnung');
