// Anleitung: Kapitel als Liste mit Suche, jedes Kapitel für sich (guide?kapitel=5&q=suche).
import { useQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode } from 'react';
import type { ScreenProps } from '..';
import { setQuery } from '../../lib/router';
import { Card, Empty, Link, Loaded, PageHead, SearchField } from '../../ui';
import { PaneHead, Panes, useBoth } from '../../ui/panes';
import { excerpt, parseGuide, type Block, type Chapter, type Guide as GuideData } from './guide';
import './guide.css';

async function loadGuide(): Promise<GuideData> {
  const response = await fetch('/anleitung.txt').catch(() => null);
  if (!response?.ok) throw new Error('Die Anleitung lässt sich gerade nicht laden.');
  return parseGuide(await response.text());
}
const address = (chapter: string | null, search: string) => { const query = new URLSearchParams({ ...(chapter && { kapitel: chapter }), ...(search && { q: search }) }).toString(); return 'guide' + (query ? '?' + query : ''); };
const downloads = [{ name: 'Als PDF', href: '/anleitung.pdf', download: 'Klarbuch-Anleitung.pdf' }, { name: 'Als Text', href: '/anleitung.txt', download: 'Klarbuch-Anleitung.txt' }];
const Downloads = () => <>{downloads.map(({ name, ...link }) => <a key={name} className="ko-btn ko-btn--secondary" {...link}>{name}</a>)}</>;

export default function Guide({ query }: ScreenProps) {
  const guide = useQuery({ queryKey: ['anleitung'], queryFn: loadGuide, staleTime: Infinity }), wide = useBoth(), asked = query.get('kapitel'), search = query.get('q')?.trim() ?? '';
  return (
    <Loaded query={guide} lines={8}>{data => {
      const found = data.chapters.map(chapter => ({ chapter, text: search ? excerpt(chapter, search) : '' })).filter(item => item.text !== null);
      const chapter = data.chapters.find(item => item.id === asked), list = <Chapters found={found} current={chapter?.id} search={query.get('q') ?? ''} />;
      if (!chapter) return (
        <>
          <PageHead title="Anleitung" lead={data.lead.join(' · ')} more={downloads} />
          <div className="guide-start"><div className="stack">{!search && <Text blocks={data.intro} search="" />}{list}</div></div>
        </>
      );
      const at = data.chapters.indexOf(chapter), before = data.chapters[at - 1], after = data.chapters[at + 1];
      return (
        <Panes label="Kapitel" list={list}>
          <PaneHead title={chapter.title} lead={chapter.number && 'Kapitel ' + chapter.number + ' von ' + data.chapters.filter(item => item.number).length} back={address(null, search)} backName="Anleitung">{wide && <Downloads />}</PaneHead>
          <Card><Text blocks={chapter.blocks} search={search} /></Card>
          <nav className="guide-turn" aria-label="Blättern">
            {before ? <Link to={address(before.id, search)} kind="secondary">Zurück: {before.title}</Link> : <span />}
            {after && <Link to={address(after.id, search)} kind="primary">Weiter: {after.title}</Link>}
          </nav>
        </Panes>
      );
    }}</Loaded>
  );
}

function Chapters({ found, current, search }: { found: { chapter: Chapter; text: string | null }[]; current: string | undefined; search: string }) {
  return (
    <div className="stack" style={{ gap: 'var(--space-4)' }}>
      <SearchField label="Anleitung durchsuchen" placeholder="Anleitung durchsuchen …" value={search} onValue={value => setQuery({ q: value })} />
      {!found.length ? <Empty title="Nichts gefunden"><p>Versuch es mit einem anderen Wort.</p></Empty> : (
        <Card flush>{found.map(({ chapter, text }) => (
          <Link key={chapter.id} to={address(chapter.id, search.trim())} className="row guide-row" aria-current={chapter.id === current ? 'page' : undefined}>
            <span className="guide-number" aria-hidden="true">{chapter.number || '§'}</span>
            <span className="row-main"><span className="row-title">{chapter.title}</span>{text && <span className="row-meta"><Marked text={text} search={search.trim()} /></span>}</span>
          </Link>
        ))}</Card>
      )}
    </div>
  );
}

/** Hebt Treffer der Suche und Namen in „…“ hervor. */
function Marked({ text, search }: { text: string; search: string }): ReactNode {
  const parts = search ? text.split(new RegExp('(' + search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i')) : [text];
  return parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part.split(/(„[^“]{1,60}“)/).map((piece, at) => at % 2 ? <strong key={at}>{piece}</strong> : piece)}</Fragment>);
}

const Text = ({ blocks, search }: { blocks: Block[]; search: string }) => (
  <div className="guide-text">{blocks.map((block, index) =>
    block.kind === 'text' ? <p key={index}><Marked text={block.text} search={search} /></p>
      : block.kind === 'list' ? <Fragment key={index}>{block.intro && <p><Marked text={block.intro} search={search} /></p>}<ul>{block.items.map((item, at) => <li key={at}><Marked text={item} search={search} /></li>)}</ul></Fragment>
        : <ul key={index} className="guide-links">{block.urls.map(link => <li key={link}><a href={link} target="_blank" rel="noopener noreferrer">{link.replace(/^https?:\/\/(www\.)?/, '')}</a></li>)}</ul>
  )}</div>
);
