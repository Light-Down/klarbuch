// Belege zuweisen: je Beleg ein Vorschlag (Buchung, Dokumente, warten …), ein Knopf für alle. Steht unter Belege → Einlesen
// und im Gespräch mit „Frag Klarbuch“. Was passt, rechnet der Server für alle zusammen aus: server/receipts/batch.ts.
import { useState, useSyncExternalStore } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, euro, plural } from '../../lib/format';
import { Button, Link, toast, Toggle } from '../../ui';
import { money } from './logic';
import { prepareFile } from './image';
import type { BatchAnswer, BatchItem, BatchResult } from '../../../../server/receipts/types.ts';
import './assign.css';

/** Ohne ids: alles, was noch auf eine Bestätigung wartet. */
export const useBatch = (ids?: string[]) => useApi<BatchAnswer>('local/receipt-ai/batch' + (ids ? '?ids=' + ids.join(',') : ''), {
  enabled: !ids || ids.length > 0, placeholderData: before => before,
  refetchInterval: query => query.state.data?.items.some(item => item.state === 'working') ? 1500 : false,
});
/** Lädt eine Datei zum Zuweisen hoch und liefert ihre Kennung. */
export async function uploadToAssign(file: File) {
  const form = new FormData(); form.set('batch', '1'); form.set('file', await prepareFile(file));
  return (await api<{ id: string }>('local/receipt-ai/upload', { body: form })).id;
}

/** Eigene Auswahl je Beleg. Bleibt beim Schließen des Fensters und beim Wechsel des Bildschirms erhalten. */
const chosen = new Map<string, string>();
/** Gilt für alle Listen zugleich, auch wenn im Gespräch mehrere untereinander stehen. */
let renameEntries = true;
const listeners = new Set<() => void>();
const setRename = (on: boolean) => { renameEntries = on; listeners.forEach(listener => listener()); };
const useRename = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => renameEntries);

/** Der Server nimmt höchstens 50 auf einmal. Scheitert ein späterer Teil, steht der Grund bei seinen Belegen. */
async function send(items: { id: string; version: number; choice: string | undefined }[], rename: boolean) {
  const all: BatchResult = { settled: 0, errors: [] };
  for (let from = 0; from < items.length; from += 50) {
    try {
      const { settled, errors } = await api<BatchResult>('local/receipt-ai/batch', { body: { rename, items: items.slice(from, from + 50) } });
      all.settled += settled; all.errors.push(...errors);
    } catch (error) {
      if (!from) throw error;
      all.errors.push(...items.slice(from).map(({ id }) => ({ id, error: (error as Error).message })));
      break;
    }
  }
  return all;
}

function options(item: BatchItem, taken: Set<string>): [string, string][] {
  return [
    ...item.entries.filter(entry => !taken.has('entry:' + entry.id)).map(entry => ['entry:' + entry.id, `${date(entry.date)} · ${euro(entry.amount)} · ${entry.description}`] as [string, string]),
    ['wait', 'Auf die Abbuchung warten, dann buchen'], ['later', 'Als neuen Beleg prüfen'], ['document', 'Nur zu den Dokumenten legen'], ['private', 'Privat ablegen'], ['discard', 'Nicht übernehmen'],
  ];
}

export function Assign({ items, onSettled }: { items: BatchItem[]; onSettled?: () => void }) {
  const [, redraw] = useState(0), [failed, setFailed] = useState<Record<string, string>>({}), again = () => redraw(count => count + 1), rename = useRename();
  const open = items.filter(item => item.state === 'open'), working = items.filter(item => item.state === 'working').length;
  const choiceOf = (item: BatchItem) => {
    const own = chosen.get(item.id);
    return own && (!own.startsWith('entry:') || item.entries.some(entry => 'entry:' + entry.id === own)) ? own : item.choice;
  };
  const picks = new Map(open.map(item => [item.id, choiceOf(item)])), inUse = [...picks.values()].filter(choice => choice.startsWith('entry:'));
  const double = new Set(inUse.filter((choice, index) => inUse.indexOf(choice) !== index));
  const confirm = useAction(() => send(open.map(item => ({ id: item.id, version: item.version, choice: picks.get(item.id) })), rename), {
    onDone: ({ settled, errors }) => {
      setFailed(Object.fromEntries(errors.map(({ id, error }) => [id, error])));
      if (settled) toast(settled === 1 ? 'Beleg erledigt' : settled + ' Belege erledigt');
      if (errors.length) toast(plural(errors.length, 'Beleg hat', 'Belege haben') + ' nicht geklappt. Der Grund steht dabei.', 'error');
      if (!errors.length) onSettled?.();
    },
  });
  return (
    <div className="assign">
      <ul className="plain-list">{items.map(item => {
        const pick = picks.get(item.id) ?? '', entry = item.entries.find(one => 'entry:' + one.id === pick), name = item.title || item.fileName;
        const note = failed[item.id] || (double.has(pick) ? 'Diese Buchung ist zweimal gewählt.' : pick === item.choice || item.state !== 'open' ? item.hint : '');
        const amount = item.currency !== 'EUR' && item.original ? money(item.original, item.currency) : item.gross ? euro(item.gross) : '';
        return (
          <li key={item.id} className={'assign-item is-' + item.state}>
            <div className="assign-head">
              {item.state === 'working' ? <><span className="ko-spinner" aria-hidden="true" /><span className="assign-name">{item.fileName}</span></>
                : !item.hasFile ? <span className="assign-name">{name}</span>
                : <a className="assign-name" href={'/api/local/receipt-ai/' + item.id + '/file'} target="_blank" rel="noopener">{name}</a>}
              {amount && item.state !== 'working' && <strong className="num">{amount}</strong>}
            </div>
            {item.state === 'working' && <p className="ko-muted">Wird gelesen …</p>}
            {item.date && item.state === 'open' && <p className="ko-muted">Rechnung vom {date(item.date)}</p>}
            {item.state === 'open' && <select className="ko-input" aria-label={'Wohin mit „' + name + '“?'} value={pick} disabled={confirm.busy} onChange={event => { chosen.set(item.id, event.target.value); again(); }}>
              {options(item, new Set(inUse.filter(choice => choice !== pick))).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select>}
            {entry && rename && item.title && entry.description !== item.title && <p className="ko-muted">Die Buchung heißt dann „{item.title}“.</p>}
            {note && <p className={failed[item.id] || double.has(pick) || item.state === 'error' ? 'assign-bad' : item.state === 'done' ? 'assign-ok' : 'assign-note'}>{note}</p>}
            {item.state === 'error' && <Link to={'receipts/' + item.id}>Unter Belege ansehen</Link>}
          </li>
        );
      })}</ul>
      {open.length > 0 && <div className="assign-foot">
        {inUse.length > 0 && <Toggle checked={rename} disabled={confirm.busy} onValue={setRename}>Buchungen nach dem Beleg benennen</Toggle>}
        <Button kind="primary" busy={confirm.busy} disabled={working > 0 || double.size > 0} onClick={() => void confirm.run()}>{open.length === 1 ? 'Bestätigen' : 'Alle ' + open.length + ' bestätigen'}</Button>
      </div>}
    </div>
  );
}
