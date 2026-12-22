// „Zu erledigen“: was heute Aufmerksamkeit braucht. Fehlt eine Quelle, bleiben die übrigen Punkte sichtbar.
import type { UseQueryResult } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { BankNotes, Entry, Invoice } from '../../api/types';
import { Button, Card, Link, Skeleton } from '../../ui';
import { bankTodos, bills, invoiceTodos, receiptTodo, type Todo } from './figures';

const icons: Record<Todo['kind'] | 'done', ReactNode> = {
  invoice: <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M12 12v3m0 3h.01" />,
  bank: <path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18" />,
  ask: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .5-1.5 1-1.5 2m0 3h.01" /></>,
  receipt: <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6" />,
  draft: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  done: <path d="M5 12l5 5 9-10" />
};
const Mark = ({ kind }: { kind: keyof typeof icons }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[kind]}</svg>;
const visible = 4;

export function Todos({ entries, invoices, notes, year, day }: { entries: UseQueryResult<Entry[], Error>; invoices: UseQueryResult<Invoice[], Error>; notes: UseQueryResult<BankNotes, Error>; year: number; day: string }) {
  const [all, setAll] = useState(false);
  const { late, rest } = invoices.data ? invoiceTodos(bills(invoices.data, day), day) : { late: [], rest: [] };
  const items = [...late, ...notes.data ? bankTodos(notes.data) : [], ...entries.data ? receiptTodo(entries.data, year) : [], ...rest], shown = all ? items : items.slice(0, visible);
  const sources = [{ name: 'Rechnungen', query: invoices }, { name: 'Bankumsätze und Rückfragen', query: notes }], failed = sources.filter(({ query }) => query.isError && !query.data);
  const waiting = [entries, invoices, notes].some(query => query.isPending);
  return (
    <Card className="ov-todo" title={<>Zu erledigen {items.length > 0 && <span className="ko-count">{items.length}</span>}</>}>
      {items.length > 0 && <ul className="ko-todo">{shown.map(item => (
        <li key={item.key}><Link className="ov-todo-row" to={item.to}>
          <span className={'ko-todo__icon' + (item.tone ? ' ko-todo__icon--' + item.tone : '')}><Mark kind={item.kind} /></span>
          <span className="ko-todo__text">{item.text}<small>{item.sub}</small></span>
          <span className="ko-btn ko-btn--secondary ko-btn--sm">{item.action}</span>
          <svg className="ov-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </Link></li>
      ))}</ul>}
      {items.length > visible && <div className="ov-more"><Button kind="ghost" small aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Weniger anzeigen' : items.length - visible + ' weitere anzeigen'}</Button></div>}
      {failed.map(({ name, query }) => <div key={name} className="ov-failed" role="alert"><span>{name} konnten nicht geladen werden.</span><Button small busy={query.isFetching} onClick={() => void query.refetch()}>Erneut versuchen</Button></div>)}
      {waiting && !items.length && <Skeleton lines={3} />}
      {!waiting && !items.length && !failed.length && <div className="ko-empty ov-done"><span className="ko-empty__mark"><Mark kind="done" /></span><strong>Nichts zu klären</strong><span>Neue Rechnungen, Belege und Rückfragen erscheinen hier.</span></div>}
    </Card>
  );
}
