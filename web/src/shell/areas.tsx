// Bereiche und Bildschirme in der Reihenfolge der Navigation.
// Die Namen sind zugleich die Sprungziele der alten Ansicht (alte-ansicht.js): /alt#seite=<name>.
import type { ReactNode } from 'react';

export type ScreenId =
  | 'overview' | 'invoices' | 'entries' | 'receipts' | 'report' | 'month' | 'taxes' | 'bank' | 'ki' | 'settings'
  | 'crm/leads' | 'crm/customers' | 'crm/contracts'
  | 'history' | 'assets' | 'guide'
  | 'finance/overview' | 'finance/fixed' | 'finance/plan' | 'finance/tx';

export interface NavItem { id: ScreenId; name: string; icon: ReactNode }
export interface Area { id: 'accounting' | 'crm' | 'finance'; name: string; groups: NavItem[][] }

const icons = {
  overview: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  invoices: <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8m-8 4h5" />,
  entries: <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />,
  receipts: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zm3 5h6m-6 4h6m-6 4h3" />,
  report: <path d="M4 3v18h17M9 16v-5m5 5V6m5 10v-8" />,
  month: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2" /></>,
  taxes: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6m-6 5h.01M15 13h.01M9 17h.01M15 17h.01" /></>,
  bank: <path d="m3 10 9-6 9 6M5 10v8m4.5-8v8m5-8v8m4.5-8v8M3 20h18" />,
  ki: <><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" /></>,
  settings: <path d="M4 7h9m5 0h2M4 17h2m5 0h9M13 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0zM6 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0z" />,
  people: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 7m2 4c2.5.8 4 2.8 4 6" />,
  inbox: <path d="M4 13 6.5 5h11L20 13v6H4zm0 0h5a3 3 0 0 0 6 0h5" />,
  repeat: <path d="M4 11a8 8 0 0 1 14-4l2 2m0-5v5h-5M20 13a8 8 0 0 1-14 4l-2-2m0 5v-5h5" />,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /></>
};

export const areas: Area[] = [
  {
    id: 'accounting', name: 'Buchhaltung', groups: [
      [
        { id: 'overview', name: 'Übersicht', icon: icons.overview },
        { id: 'invoices', name: 'Rechnungen', icon: icons.invoices },
        { id: 'entries', name: 'Buchungen', icon: icons.entries },
        { id: 'receipts', name: 'Belege', icon: icons.receipts }
      ],
      [
        { id: 'report', name: 'Jahresübersicht', icon: icons.report },
        { id: 'month', name: 'Monatsbericht', icon: icons.month },
        { id: 'taxes', name: 'Steuern', icon: icons.taxes },
        { id: 'bank', name: 'Bankkonto', icon: icons.bank },
        { id: 'ki', name: 'KI', icon: icons.ki }
      ]
    ]
  },
  {
    id: 'crm', name: 'CRM', groups: [[
      { id: 'crm/leads', name: 'Leads', icon: icons.inbox },
      { id: 'crm/customers', name: 'Kunden', icon: icons.people },
      { id: 'crm/contracts', name: 'Verträge', icon: icons.invoices }
    ]]
  },
  {
    id: 'finance', name: 'Finanzen', groups: [[
      { id: 'finance/overview', name: 'Überblick', icon: icons.overview },
      { id: 'finance/fixed', name: 'Abos & feste Zahlungen', icon: icons.repeat },
      { id: 'finance/plan', name: 'Planung', icon: icons.target },
      { id: 'finance/tx', name: 'Umsätze', icon: icons.entries }
    ]]
  }
];
export const settingsItem: NavItem = { id: 'settings', name: 'Einstellungen', icon: icons.settings };

/** Bildschirme ohne eigenen Platz in der Leiste. Am Handy stehen sie im Blatt „Mehr“, sonst sind sie über Berichte und Einstellungen verlinkt. */
export const moreItems: NavItem[] = [
  { id: 'history', name: 'Historie', icon: icons.month },
  { id: 'assets', name: 'Anlagen', icon: icons.overview },
  { id: 'guide', name: 'Anleitung', icon: icons.receipts }
];

export const allItems = [...areas.flatMap(area => area.groups.flat()), settingsItem, ...moreItems];
export const isScreen = (id: string): id is ScreenId => allItems.some(item => item.id === id);
/** Ordnet einen Pfad dem Bildschirm zu: 'invoices/123/edit' → invoices mit rest ['123', 'edit']. */
export function routeOf(path: string): { screen: ScreenId | null; rest: string[] } {
  const parts = path.split('/').filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
  for (let length = Math.min(2, parts.length); length > 0; length--) {
    const id = parts.slice(0, length).join('/');
    if (isScreen(id)) return { screen: id, rest: parts.slice(length) };
  }
  return { screen: null, rest: parts };
}
/** Feste Plätze in der unteren Leiste am Handy: zwei links und einer rechts vom Scannen, daneben „Mehr“. Alles andere steht im Blatt „Mehr“. */
export const mobileItems = (['overview', 'receipts', 'invoices'] as const).map(id => allItems.find(item => item.id === id)!);
// Beim Entwickeln läuft die alte Ansicht auf dem Klarbuch-Server, sonst unter derselben Adresse (vite.config.ts).
export const oldView = (id?: ScreenId) => OLD_VIEW_ORIGIN + '/alt' + (id ? '#seite=' + id : '');

export const Icon = ({ children }: { children: ReactNode }) => <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
