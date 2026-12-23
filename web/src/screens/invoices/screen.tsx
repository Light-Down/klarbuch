// Rechnungen: Liste, Einzelansicht und Editor. Adressen: invoices, invoices/<id>, invoices/new, invoices/<id>/edit.
import { lazy } from 'react';
import type { ScreenProps } from '..';

const List = lazy(() => import('./List')), Detail = lazy(() => import('./Detail')), Editor = lazy(() => import('./editor/Editor'));

export default function Invoices({ rest: [id, action], query }: ScreenProps) {
  if (id === 'new') return <Editor id={null} query={query} />;
  if (id && action === 'edit') return <Editor key={id} id={id} query={query} />;
  return id ? <Detail key={id} id={id} /> : <List query={query} />;
}
