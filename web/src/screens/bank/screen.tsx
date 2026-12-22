// Bankkonto: offene Umsätze prüfen, erledigte nachschlagen, Verbindung zur Bank.
import { useMemo, useState } from 'react';
import { useApi } from '../../api/client';
import { euro, plural } from '../../lib/format';
import { setQuery } from '../../lib/router';
import type { ScreenProps } from '..';
import { Button, Callout, Card, confirm, Dialog, Empty, Loaded, PageHead, Row, SearchField, Segment, Skeleton, toast } from '../../ui';
import './bank.css';
import { useBook, useReopen, type Item } from './booking';
import { ManageDialog, Setup, StatusCard } from './Connection';
import { isChanged, isIgnored, isSure, matches, missing, suggested, type Decision } from './decision';
import { Receipt, DoneDialog } from './DoneDialog';
import { DoneRow, DoneTab } from './DoneTab';
import { OpenDialog } from './OpenDialog';
import { Amount, dayName, initial, nameOf, shortPlan } from './parts';
import { TxCard } from './TxCard';
import type { BankState, BookResult, Tx, TxDetail } from './types';

const PIECE = 50;
const filters = [['alle', 'Alle'], ['ausgaben', 'Ausgaben'], ['eingaenge', 'Eingänge']] as const;

/** Was beim Durchgehen zuletzt passiert ist, mit dem passenden nächsten Schritt. */
function LastStep({ item, onUndo, undoing }: { item: Item; onUndo: (id: string) => void; undoing: boolean }) {
  const ignored = !('category' in item.decision) || isIgnored(item.decision);
  const detail = useApi<TxDetail>('local/bank/umsatz/' + item.tx.id, { enabled: !ignored }), entry = detail.data?.entry;
  return (
    <div className="bank-last" role="status"><span>{nameOf(item.tx)}: {ignored ? 'aussortiert' : 'gebucht'}</span>
      {ignored ? <Button kind="ghost" busy={undoing} onClick={() => onUndo(item.tx.id)}>Rückgängig</Button> : entry?.type === 'expense' && <Receipt key={entry.version} entry={entry} />}</div>
  );
}

/** Geänderte, noch nicht gebuchte Auswahl. Sie bleibt auch, wenn man zwischendurch bei den Belegen nachsieht. */
let kept: Record<string, Decision> = {};
function useDrafts(state: BankState) {
  const [drafts, show] = useState(() => {
    const open = new Set(state.transactions.filter(tx => tx.status === 'open').map(tx => tx.id));
    return kept = Object.fromEntries(Object.entries(kept).filter(([id]) => open.has(id)));
  });
  return [drafts, (change: (all: Record<string, Decision>) => Record<string, Decision>) => { kept = change(kept); show(kept); }] as const;
}

function Screen({ state, query }: { state: BankState; query: URLSearchParams }) {
  const [drafts, setDrafts] = useDrafts(state), [gone, setGone] = useState<Record<string, number>>({});
  const [manage, setManage] = useState(false), [limit, setLimit] = useState(PIECE);
  // Nacheinander prüfen: die Reihenfolge steht beim Start fest, damit nichts springt.
  const [walk, setWalk] = useState<{ ids: string[]; last: Item | null } | null>(null);
  const id = query.get('id'), search = query.get('q') ?? '', done = query.get('tab') === 'erledigt', kind = filters.find(([name]) => name === query.get('art'))?.[0] ?? 'alle';

  const open = useMemo(() => state.transactions.filter(tx => tx.status === 'open' && !((gone[tx.id] ?? -1) >= tx.version)), [state.transactions, gone]);
  const recent = useMemo(() => state.transactions.filter(tx => tx.status === 'booked' || tx.status === 'ignored').slice(0, 8), [state.transactions]);
  const decide = (tx: Tx) => drafts[tx.id] ?? suggested(tx);
  const shown = open.filter(tx => (kind === 'alle' || (kind === 'ausgaben') === tx.amount < 0) && (!search.trim() || matches(tx, search.trim())));
  const easy = shown.filter(tx => { const d = decide(tx); return isSure(tx) && !isChanged(tx, d) && !missing(d); }), check = shown.filter(tx => !easy.includes(tx));

  const known = state.transactions.find(tx => tx.id === id), detail = useApi<TxDetail>('local/bank/umsatz/' + id, { enabled: !!id && known?.status !== 'open', retry: false });
  const current = known?.status === 'open' ? known : detail.data?.transaction ?? known, step = walk && id ? walk.ids.indexOf(id) : -1;

  const forget = (ids: string[]) => setDrafts(all => Object.fromEntries(Object.entries(all).filter(([key]) => !ids.includes(key))));
  const close = () => { setWalk(null); setQuery({ id: null }); };
  const goOn = (from: string, last: Item | null) => {
    if (!walk) return;
    const next = walk.ids.slice(walk.ids.indexOf(from) + 1).find(other => open.some(tx => tx.id === other));
    if (next) { setWalk({ ...walk, last }); setQuery({ id: next }); return; }
    close();
    if (last) announce(last);
  };
  const reopen = useReopen();
  const undo = (txId: string) => void reopen.run(txId).then(() => setWalk(now => now && now.last?.tx.id === txId ? { ...now, last: null } : now));
  const announce = ({ tx, decision }: Item) => {
    if (!('category' in decision) || isIgnored(decision)) toast(nameOf(tx) + ' aussortiert.', 'ok', { name: 'Rückgängig', run: () => undo(tx.id) });
    else toast(nameOf(tx) + ' gebucht.', 'ok', { name: decision.kind === 'expense' ? 'Beleg anhängen' : 'Ansehen', run: () => setQuery({ id: tx.id }) });
  };
  const booked = (items: Item[], result: BookResult) => {
    // Sofort ausblenden, statt auf das Neuladen zu warten. Bei Teilfehlern zeigt erst der Server, was offen blieb.
    if (!result.errors.length) setGone(all => ({ ...all, ...Object.fromEntries(items.map(({ tx }) => [tx.id, tx.version])) }));
    forget(items.map(({ tx }) => tx.id));
    const only = items.length === 1 ? items[0] : undefined;
    if (!only) { toast([result.booked && result.booked + ' gebucht', result.ignored && result.ignored + ' aussortiert'].filter(Boolean).join(', ') + '.'); return; }
    if (walk && step >= 0 && only.tx.id === id) { goOn(only.tx.id, only); return; }
    if (only.tx.id === id) setQuery({ id: null });
    announce(only);
  };
  const all = useBook(booked);
  const takeAll = async () => {
    const items = easy.map(tx => ({ tx, decision: decide(tx) })), ignored = items.filter(({ decision }) => isIgnored(decision)).length, sum = (income: boolean) => items.filter(({ tx, decision }) => !isIgnored(decision) && tx.amount > 0 === income).reduce((total, { tx }) => total + Math.abs(tx.amount), 0);
    const parts = [sum(true) && 'Eingänge über ' + euro(sum(true)), sum(false) && 'Ausgaben über ' + euro(sum(false)), ignored && plural(ignored, 'Umsatz wird aussortiert', 'Umsätze werden aussortiert')].filter(Boolean);
    if (await confirm({ title: plural(items.length, 'Vorschlag', 'Vorschläge') + ' übernehmen?', text: parts.join(', ') + '.', action: 'Übernehmen' })) void all.run(items);
  };
  const start = () => { const first = check[0]; if (first) { setWalk({ ids: check.map(tx => tx.id), last: null }); setQuery({ id: first.id }); } };

  const ready = state.keyStored && state.connected, filtered = kind !== 'alle' || !!search.trim();
  return (
    <>
      <PageHead title="Bankkonto" lead={open.length ? plural(open.length, 'Umsatz wartet', 'Umsätze warten') + ' auf dich.' : undefined} />
      <div className={ready || state.bankOff || state.mirrored ? 'bank-layout bank-layout-side' : 'bank-layout'}>
        <aside className="bank-side stack">
          {ready ? <StatusCard state={state} onManage={() => setManage(true)} /> : <Setup state={state} />}
          {!done && recent.length > 0 && <div className="bank-recent"><Card flush title="Zuletzt erledigt" action={<Button kind="ghost" small onClick={() => setQuery({ tab: 'erledigt', q: null, art: null })}>Alle</Button>}><ul className="bank-rows">{recent.map(tx => <DoneRow key={tx.id} tx={tx} />)}</ul></Card></div>}
        </aside>
        <div className="bank-main stack">
          <Segment label="Umsätze" value={done ? 'erledigt' : 'offen'} options={[['offen', <>Zu prüfen <span className="ko-count">{open.length}</span></>], ['erledigt', 'Erledigt']]} onValue={tab => setQuery({ tab: tab === 'erledigt' ? tab : null, q: null, art: null })} />
          {done ? <DoneTab search={search} kind={query.get('art') ?? 'alle'} /> : !open.length
            ? <Card><Empty title="Nichts zu klären."><span>{!ready ? 'Sobald Umsätze da sind, erscheinen sie hier.' : state.mirrored ? 'Neue Umsätze kommen mit dem nächsten Abgleich aus der Buchhaltung.' : 'Die Bank wird mehrmals täglich abgerufen. Neues erscheint hier.'}</span></Empty></Card>
            : <>
              {(open.length > 5 || filtered) && <div className="bank-filter">
                <Segment label="Richtung" value={kind} options={filters} onValue={art => setQuery({ art: art === 'alle' ? null : art })} />
                <SearchField label="Offene Umsätze durchsuchen" placeholder="Name, Zweck oder Betrag" value={search} onValue={q => setQuery({ q })} />
              </div>}
              {!shown.length && <Card><Empty title="Nichts gefunden."><Button onClick={() => setQuery({ q: null, art: null })}>Filter zurücksetzen</Button></Empty></Card>}
              {check.length > 0 && <section className="bank-group" aria-labelledby="bank-check">
                <div className="bank-group-head"><div><h2 id="bank-check">Bitte ansehen <span className="ko-count">{check.length}</span></h2><p className="ko-muted">Hier ist sich Klarbuch nicht sicher.</p></div>{check.length > 1 && <Button onClick={start}>Nacheinander prüfen</Button>}</div>
                <ul className="bank-cards">{check.slice(0, limit).map(tx => <TxCard key={tx.id} tx={tx} d={decide(tx)} state={state} onBooked={booked} />)}</ul>
                {check.length > limit && <p className="bank-more"><span className="ko-muted">{limit} von {check.length}</span><Button onClick={() => setLimit(limit + PIECE)}>Mehr anzeigen</Button></p>}
              </section>}
              {easy.length > 0 && <section className="bank-group" aria-labelledby="bank-easy">
                <div className="bank-group-head"><div><h2 id="bank-easy">Vorschlag passt <span className="ko-count">{easy.length}</span></h2><p className="ko-muted">Eindeutig erkannt. Kurz drüberschauen, dann alle auf einmal.</p></div><Button kind="primary" busy={all.busy} onClick={() => void takeAll()}>{all.busy ? 'Wird gebucht …' : easy.length === 1 ? 'Übernehmen' : 'Alle ' + easy.length + ' übernehmen'}</Button></div>
                <Card flush><ul className="bank-rows">{easy.map(tx => <li key={tx.id} data-id={tx.id}><Row icon={initial(tx)} title={nameOf(tx)} meta={dayName(tx.date) + ' · ' + shortPlan(decide(tx), tx)} right={<Amount tx={tx} />} onClick={() => setQuery({ id: tx.id })} /></li>)}</ul></Card>
              </section>}
            </>}
        </div>
      </div>
      {manage && <ManageDialog state={state} onClose={() => setManage(false)} onSuggested={() => setDrafts(() => ({}))} />}
      {id && (current?.status === 'open'
        ? <OpenDialog key={id} tx={current} d={decide(current)} state={state} onBooked={booked} onClose={close}
          onChange={d => d ? setDrafts(old => ({ ...old, [id]: d })) : forget([id])}
          step={walk && step >= 0 ? { position: step + 1, count: walk.ids.length, onLater: () => goOn(id, null), note: walk.last && <LastStep key={walk.last.tx.id} item={walk.last} undoing={reopen.busy} onUndo={undo} /> } : undefined} />
        : current ? <DoneDialog key={id} tx={current} detail={detail.data} error={detail.error} onClose={close} onReopened={close} />
          : <Dialog title="Umsatz" onClose={close}>{detail.error ? <Callout tone="bad">{detail.error.message}</Callout> : <Skeleton lines={3} />}</Dialog>)}
    </>
  );
}

export default function Bank({ query }: ScreenProps) {
  const bank = useApi<BankState>('local/bank', { refetchInterval: ({ state }) => state.data?.fetching ? 3000 : false });
  return bank.data ? <Screen state={bank.data} query={query} /> : <><PageHead title="Bankkonto" /><Loaded query={bank} lines={6}>{() => null}</Loaded></>;
}
