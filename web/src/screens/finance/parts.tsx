// Gemeinsames aller vier Finanzseiten: Daten laden, Kopf mit Reitern, Monatswechsel, Rückfragen.
import { useQueryClient } from '@tanstack/react-query';
import type { Finance, Item, Question } from '../../../../server/finance/calc.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, month as monthName } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Link, Loaded, PageHead, ScreenTabs, useWide } from '../../ui';
import { act, answer } from './actions';
import { Icon } from '../entries/icons';
import './finance.css';

export const monthLong = (ym: string) => new Date(ym.slice(0, 7) + '-15T12:00:00').toLocaleDateString('de-DE', { month: 'long' });
export const monthShort = (day: string) =>
  new Date(day.slice(0, 7) + '-15T12:00:00').toLocaleDateString('de-DE', { month: 'short' }).replace('.', '');
export const initial = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}]/gu, '')
    .slice(0, 1)
    .toUpperCase() || '?';

// Lange Buchungstexte: Die KI schreibt im Hintergrund kurze Zeilen dazu, höchstens drei Runden je Seitenaufruf.
let labelRounds = 0,
  labelBusy = false;
function useShortLabels(open: number) {
  const client = useQueryClient();
  useEffect(() => {
    if (!open || labelBusy || labelRounds >= 3) return;
    labelBusy = true;
    labelRounds++;
    api<{ labelled: number; unavailable?: boolean; busy?: boolean }>('local/finance/labels', { body: {} }).then(
      result => {
        if (result.unavailable || result.busy) labelRounds = 3;
        labelBusy = false;
        if (result.labelled) void client.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith('local/finance') });
      },
      () => {
        labelBusy = false;
        labelRounds = 3;
      },
    );
  }, [open, client]);
}

type Tab = 'overview' | 'fixed' | 'plan' | 'tx';
/** name: Reiter und Titel am Handy, full: Titel am Rechner. */
const tabs: { id: Tab; name: string; full?: string }[] = [
  { id: 'overview', name: 'Überblick' },
  { id: 'fixed', name: 'Abos', full: 'Abos & feste Zahlungen' },
  { id: 'plan', name: 'Planung' },
  { id: 'tx', name: 'Umsätze' },
];

/** Rahmen einer Finanzseite. Ein Monat in der Adresse (monat=JJJJ-MM) gilt nur für Überblick und Umsätze. */
export function FinancePage({
  tab,
  query,
  action,
  children,
}: {
  tab: Tab;
  query: URLSearchParams;
  action?: ReactNode;
  children: (data: Finance) => ReactNode;
}) {
  const month = query.get('monat'),
    monthly = tab === 'overview' || tab === 'tx';
  const finance = useApi<Finance>('local/finance' + (monthly && month ? '?month=' + encodeURIComponent(month) : ''), {
    placeholderData: before => before,
  });
  const data = finance.data,
    asks = data?.questions.length ?? 0,
    wide = useWide(),
    here = tabs.find(item => item.id === tab)!;
  useShortLabels(data?.labelsOpen ?? 0);
  return (
    <div className="fin">
      <PageHead
        title={wide && here.full ? here.full : here.name}
        lead={
          data?.hasBank
            ? 'Kontoumsätze vom ' +
              date(data.firstDate) +
              ' bis ' +
              date(data.lastDate) +
              (data.accounts > 1 ? ' · ' + data.accounts + ' Konten' : '')
            : undefined
        }
      >
        {action}
      </PageHead>
      <ScreenTabs
        label="Finanzen"
        current={tab}
        tabs={tabs.map(({ id, name, full }) => ({
          id,
          name,
          to: 'finance/' + id + (month ? '?monat=' + month : ''),
          ...(id === 'fixed' && asks > 0
            ? { count: asks, full: full + ', ' + (asks === 1 ? 'eine offene Frage' : asks + ' offene Fragen') }
            : full && { full }),
        }))}
      />
      {finance.isRefetchError && data && (
        <Callout tone="warn">
          <p>Aktualisieren hat nicht geklappt: {finance.error.message}</p>
          <Button small busy={finance.isFetching} onClick={() => void finance.refetch()}>
            Erneut versuchen
          </Button>
        </Callout>
      )}
      {data && !data.hasBank && (
        <Callout>
          <p>Noch keine Kontoumsätze. Verbinde dein Konto, dann füllt sich diese Seite von selbst.</p>
          <Link to="bank" kind="secondary" small>
            Zum Bankkonto
          </Link>
        </Callout>
      )}
      <Loaded query={finance} lines={8}>
        {loaded => (
          <div className="fin-body" aria-busy={finance.isPlaceholderData || undefined}>
            {children(loaded)}
          </div>
        )}
      </Loaded>
    </div>
  );
}

export function MonthNav({ data }: { data: Finance }) {
  const at = data.months.indexOf(data.month),
    step = (by: number) => {
      const next = data.months[at + by];
      if (next) setQuery({ monat: next === data.today.slice(0, 7) ? null : next });
    };
  return (
    <div className="fin-monthnav" role="group" aria-label="Monat">
      <button type="button" aria-label="Vorheriger Monat" disabled={at <= 0} onClick={() => step(-1)}>
        <Icon d="m15 6-6 6 6 6" />
      </button>
      <h2 aria-live="polite">{monthName(data.month)}</h2>
      <button type="button" aria-label="Nächster Monat" disabled={at >= data.months.length - 1} onClick={() => step(1)}>
        <Icon d="m9 6 6 6-6 6" />
      </button>
    </div>
  );
}

type Choice = readonly [action: string, label: string];
function choicesOf(question: Question, item: Item | undefined): readonly Choice[] {
  if (question.kind === 'neu')
    return question.item_key.startsWith('mail:')
      ? [
          ['add', 'In die Vorschau nehmen'],
          ['ok', 'Nein'],
        ]
      : [
          ['confirm', 'Ja, läuft weiter'],
          ['onetime', 'Nein, einmalig'],
        ];
  if (question.kind === 'fehlt')
    return [
      ['cancel', item?.direction === 'in' ? 'Kommt nicht mehr' : 'Gekündigt'],
      ['wait', 'Kommt noch'],
      ['onetime', 'War einmalig'],
    ];
  if (question.kind === 'trotzdem')
    return [
      ['confirm', 'Läuft doch weiter'],
      ['ok', 'Ich kümmere mich'],
    ];
  return [['ok', 'Verstanden']];
}
const itemAnswers = new Set(['cancel', 'wait', 'onetime', 'confirm']);

function QuestionCard({ question, item, onDone }: { question: Question; item: Item | undefined; onDone: () => void }) {
  const [chosen, setChosen] = useState('');
  const reply = useAction(
    (action: string) => (question.item && itemAnswers.has(action) ? act(question.item, { action }) : answer(question.id, action)),
    { success: 'Danke, gemerkt.', onDone },
  );
  return (
    <article className="ko-question">
      <div className="fin-question-head">
        <span className="ko-badge ko-badge--ai">Klarbuch fragt</span>
        <h3>{question.title}</h3>
      </div>
      <p>{question.text}</p>
      <div className="fin-choices">
        {choicesOf(question, item).map(([action, label]) => (
          <Button
            key={action}
            busy={reply.busy && chosen === action}
            disabled={reply.busy}
            onClick={() => {
              setChosen(action);
              void reply.run(action);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
    </article>
  );
}
/** Offene Rückfragen. Mit single erscheint immer nur die nächste, damit der Überblick am Handy nicht nach unten rutscht. */
export function Questions({ data, single }: { data: Finance; single?: boolean }) {
  // Beantwortetes sofort ausblenden, nicht erst wenn die Daten neu geladen sind.
  const [done, setDone] = useState<string[]>([]),
    open = data.questions.filter(question => !done.includes(question.id));
  if (!open.length) return null;
  return (
    <section className="fin-questions" aria-label="Fragen an dich">
      <div className="fin-section-head">
        <h2>
          Fragen an dich <span className="ko-count">{open.length}</span>
        </h2>
        {single && open.length > 1 && (
          <Link className="fin-link" to="finance/fixed">
            Alle ansehen
          </Link>
        )}
      </div>
      {(single ? open.slice(0, 1) : open).map(question => (
        <QuestionCard
          key={question.id}
          question={question}
          item={data.items.find(item => item.id === question.item)}
          onDone={() => setDone(list => [...list, question.id])}
        />
      ))}
    </section>
  );
}
