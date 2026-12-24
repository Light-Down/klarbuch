// Zerlegt eine Antwort von „Frag Klarbuch“ in Kernzahl, Sätze, Liste, Quelle und Folgefragen (Form: siehe server/ai/ask.ts).
export type Block =
  | { kind: 'big'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: { name: string; value?: string }[] };

/** Ansichten, die der Server als Quelle nennt, und ihr Bildschirm in der neuen Oberfläche. */
export const sources = {
  rechnungen: ['invoices', 'Rechnungen'],
  buchungen: ['entries', 'Buchungen'],
  belege: ['receipts', 'Belege'],
  bankkonto: ['bank', 'Bankkonto'],
  'jahresübersicht': ['report', 'Jahresübersicht'],
  monatsbericht: ['month', 'Monatsbericht'],
  steuern: ['taxes', 'Steuern'],
  finanzen: ['finance/overview', 'Finanzen'],
  kunden: ['crm/customers', 'Kunden']
} as const;
export type Source = keyof typeof sources;

export interface Answer { blocks: Block[]; source: Source | null; follow: string[] }

const bare = (line: string) => line.trim().replace(/^\*+|\*+$/g, '');

export function parseAnswer(answer: string): Answer {
  const blocks: Block[] = [];
  let source: Source | null = null, follow: string[] = [], paragraph: string[] = [], list: { name: string; value?: string }[] = [], first = true;
  const endParagraph = () => { if (paragraph.length) { blocks.push({ kind: 'text', text: paragraph.join(' ') }); paragraph = []; } };
  const endList = () => { if (list.length) { blocks.push({ kind: 'list', items: list }); list = []; } };

  for (const raw of answer.split('\n')) {
    const line = raw.trim(), from = /^Quelle:\**\s*(.+)$/i.exec(bare(line)), next = /^Weiter:\**\s*(.+)$/i.exec(bare(line));
    if (from) { const name = from[1]!.trim().toLowerCase(); source = (Object.keys(sources) as Source[]).find(key => name.startsWith(key)) ?? null; continue; }
    if (next) { follow = next[1]!.split('|').map(text => text.trim().replace(/^[„"]|[“"]$/g, '')).filter(Boolean).slice(0, 3); continue; }
    if (!line) { endParagraph(); endList(); continue; }
    const plain = line.replace(/\*\*/g, '').replace(/^#+\s*/, '');
    if (first && /^[−\-+]?\s?[\d.]+(,\d+)?\s?(€|%|Tage?|Buchungen|Rechnungen)?$/.test(plain)) { blocks.push({ kind: 'big', text: plain }); first = false; continue; }
    first = false;
    const item = /^(?:[-*•]|\d+\.)\s+(.+)$/.exec(line);
    if (item) {
      endParagraph();
      const pair = /^(.*?)(?::|\s[–—-])\s+([^:]*\d[^:]*)$/.exec(item[1]!);
      list.push(pair ? { name: pair[1]!, value: pair[2]! } : { name: item[1]! });
      continue;
    }
    endList(); paragraph.push(line.replace(/^#+\s*/, ''));
  }
  endParagraph(); endList();
  return { blocks, source, follow };
}

/** Antwort ohne die Zeilen „Quelle:“ und „Weiter:“, so geht sie als Verlauf mit der nächsten Frage mit. */
export const withoutHints = (answer: string) => answer.split('\n').filter(line => !/^\**(Quelle|Weiter):/i.test(line.trim())).join('\n').trim();
