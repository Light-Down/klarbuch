// Zerlegt Anleitung.txt in Kapitel. Ohne React, geprüft in tests/neu/einstellungen.mjs.
export type Block = { kind: 'text'; text: string } | { kind: 'list'; intro: string; items: string[] } | { kind: 'links'; urls: string[] };
export interface Chapter { id: string; number: string; title: string; blocks: Block[] }
export interface Guide { lead: string[]; intro: Block[]; chapters: Chapter[] }

const url = /^https?:\/\/\S+$/, numbered = /^(\d+)\.\s+(.*)$/;
/** Pfade wie „Einstellungen“ → „Absender“ als Satz: „Einstellungen“, dann „Absender“. */
const plain = (text: string) => text.replace(/“ → „/g, '“, dann „').replace(/\s*→\s*/g, ', dann ');

function blockOf(lines: string[]): Block {
  if (lines.every(line => url.test(line))) return { kind: 'links', urls: lines };
  const first = lines[0]!, intro = first.startsWith('- ') ? '' : first, rest = intro ? lines.slice(1) : lines;
  if (rest.length && rest.every(line => line.startsWith('- '))) return { kind: 'list', intro: plain(intro), items: rest.map(line => plain(line.slice(2))) };
  return { kind: 'text', text: plain(lines.join('\n')) };
}

export function parseGuide(source: string): Guide {
  const guide: Guide = { lead: [], intro: [], chapters: [] };
  source.replace(/\r/g, '').trim().split(/\n{2,}/).forEach((part, index) => {
    const lines = part.split('\n');
    if (index === 0) { guide.lead = lines.slice(1); return; }
    const match = lines.length === 1 ? numbered.exec(part) : null;
    if (match) { guide.chapters.push({ id: match[1]!, number: match[1]!, title: match[2]!, blocks: [] }); return; }
    if (lines.length === 1 && part.length < 70 && !/[.:!?]$/.test(part) && !url.test(part)) { guide.chapters.push({ id: 'quellen', number: '', title: part, blocks: [] }); return; }
    (guide.chapters.at(-1)?.blocks ?? guide.intro).push(blockOf(lines));
  });
  return guide;
}

export const chapterText = (chapter: Chapter) => [chapter.title, ...chapter.blocks.flatMap(block => block.kind === 'text' ? [block.text] : block.kind === 'list' ? [block.intro, ...block.items] : [])].join(' ');
/** Fundstelle mit etwas Text drum herum, oder null. */
export function excerpt(chapter: Chapter, search: string): string | null {
  const text = chapterText(chapter), at = text.toLocaleLowerCase('de').indexOf(search.toLocaleLowerCase('de'));
  if (at < 0) return null;
  const from = Math.max(0, at - 40), to = Math.min(text.length, at + search.length + 60);
  return (from ? '… ' : '') + text.slice(from, to).trim() + (to < text.length ? ' …' : '');
}
