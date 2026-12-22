// Belege: Prüfen, Belegsammlung, fehlende Belege, Verträge und Dokumente. Adressen: receipts?tab=…, receipts/<entwurf>.
import { lazy, Suspense } from 'react';
import { useApi, useRead } from '../../api/client';
import { today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { PageHead, Segment, Skeleton } from '../../ui';
import type { ScreenProps } from '..';
import { Inbox } from './Inbox';
import { groupDrafts } from './logic';
import type { ReceiptState } from './types';
import './receipts.css';

const Review = lazy(() => import('./Review')), Library = lazy(() => import('./Library')), Missing = lazy(() => import('./Missing')), Documents = lazy(() => import('./Documents'));
const tabs = ['inbox', 'library', 'missing', 'documents'] as const;
type Tab = typeof tabs[number];

const Named = ({ name, count, warn }: { name: string; count?: number | undefined; warn?: boolean }) => <>{name}{!!count && <> <span className={warn ? 'ko-count tab-warn' : 'ko-count'}>{count}</span></>}</>;

function Overview({ query }: { query: URLSearchParams }) {
  const wanted = query.get('tab') as Tab | null, tab: Tab = wanted && tabs.includes(wanted) ? wanted : 'inbox', year = query.get('jahr') || today().slice(0, 4);
  const drafts = useApi<ReceiptState>('local/receipt-ai').data, entries = useRead('entries').data, groups = drafts && groupDrafts(drafts.drafts);
  const missing = entries?.filter(entry => (year === 'alle' || entry.date.startsWith(year)) && entry.classification !== 'private' && !entry.file_name).length;
  return (
    <>
      <PageHead title="Belege" />
      <div className="stack">
        <Segment<Tab> label="Bereiche der Belege" value={tab} onValue={next => setQuery({ tab: next === 'inbox' ? null : next, q: null, art: null })} options={[
          ['inbox', <Named key="i" name="Prüfen" count={groups && groups.look.length + groups.ready.length} />],
          ['library', 'Sammlung'],
          ['missing', <Named key="m" name="Fehlt" count={missing} warn />],
          ['documents', 'Dokumente']
        ]} />
        <Suspense fallback={<Skeleton lines={6} />}>
          {tab === 'inbox' ? <Inbox /> : tab === 'library' ? <Library query={query} year={year} /> : tab === 'missing' ? <Missing year={year} /> : <Documents />}
        </Suspense>
      </div>
    </>
  );
}

export default function Receipts({ rest: [id], query }: ScreenProps) {
  return id ? <Review key={id} id={id} /> : <Overview query={query} />;
}
