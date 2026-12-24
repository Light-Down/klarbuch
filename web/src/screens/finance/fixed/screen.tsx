// Abos und feste Zahlungen: Rückfragen, laufende, unklare und beendete Posten, Hinweise aus E-Mails.
import { useState } from 'react';
import type { Finance, Item } from '../../../../../server/finance/calc.ts';
import type { ScreenProps } from '../..';
import { dateShort, euro, euroWhole, plural } from '../../../lib/format';
import { setQuery } from '../../../lib/router';
import { Button, Card, Empty, Row, Segment } from '../../../ui';
import { groupOf, itemsOf, perMonthSum, type Group } from '../calc';
import { askChoices, ItemButtons, ItemDialog, ItemRow, NewItemDialog } from '../Items';
import { FinancePage, initial, Questions } from '../parts';

const nothing: Record<Group, string> = {
  active: 'Noch keine wiederkehrenden Zahlungen erkannt.',
  ask: 'Nichts zu klären.',
  off: 'Nichts Beendetes.',
};
const signalNames: Record<string, string> = {
  neu: 'neues Abo',
  gekuendigt: 'gekündigt',
  verlaengert: 'verlängert',
  preis: 'Preisänderung',
};

function List({ title, items, group, noun }: { title: string; items: Item[]; group: Group; noun: [string, string] }) {
  const total = perMonthSum(items);
  return (
    <Card
      title={title}
      flush
      action={
        group === 'active' &&
        items.length > 0 && (
          <span className="fin-total">
            <b className="num">{euro(total)}</b> im Monat
          </span>
        )
      }
    >
      {items.length ? (
        <ul className="fin-list">
          {items.map(item => (
            <li key={item.id}>
              <ItemRow item={item} onClick={() => setQuery({ posten: item.id })} />
              {group === 'ask' && (
                <div className="fin-row-actions">
                  <ItemButtons item={item} choices={askChoices(item)} />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={nothing[group]} />
      )}
      {group === 'active' && items.length > 0 && (
        <p className="fin-foot">
          {plural(items.length, ...noun)} · {euroWhole(total * 12)} im Jahr
        </p>
      )}
    </Card>
  );
}

function Fixed({ data, query }: { data: Finance; query: URLSearchParams }) {
  const count = (group: Group) => data.items.filter(item => groupOf(item) === group).length,
    wanted = query.get('zeige');
  const group: Group =
    wanted === 'active' || wanted === 'ask' || wanted === 'off' ? wanted : !count('active') && count('ask') ? 'ask' : 'active';
  const income = itemsOf(data.items, 'in', group),
    open = data.items.find(item => item.id === query.get('posten'));
  const name = (id: Group, text: string) =>
    [
      id,
      <>
        {text}
        {count(id) > 0 && (
          <>
            {' '}
            <span className="ko-count">{count(id)}</span>
          </>
        )}
      </>,
    ] as const;
  return (
    <>
      <Questions data={data} />
      <Segment
        label="Auswahl"
        value={group}
        onValue={next => setQuery({ zeige: next })}
        options={[name('active', 'Laufend'), name('ask', 'Zu klären'), name('off', 'Beendet')]}
      />
      <div className={income.length ? 'two-columns' : undefined}>
        <List title="Abbuchungen" items={itemsOf(data.items, 'out', group)} group={group} noun={['laufender Posten', 'laufende Posten']} />
        {income.length > 0 && <List title="Regelmäßige Eingänge" items={income} group={group} noun={['Eingang', 'Eingänge']} />}
      </div>
      {data.signals.length > 0 && (
        <Card title="Hinweise aus E-Mails" action={<span className="ko-subtle">von Haiku gelesen</span>} flush>
          <ul className="fin-list">
            {data.signals.map(signal => (
              <li key={signal.at + signal.provider}>
                <Row
                  icon={initial(signal.provider)}
                  title={signal.provider + ': ' + (signalNames[signal.kind] ?? signal.kind)}
                  meta={signal.summary}
                  right={<span className="ko-subtle">{dateShort(signal.at)}</span>}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="fin-note">
        Klarbuch erkennt wiederkehrende Abbuchungen am Rhythmus und bekannte Abo-Anbieter schon bei der ersten Zahlung. Bleibt eine Zahlung
        aus, fällt der Posten aus der Vorschau und landet unter „Zu klären“. Kündigungs- und Abo-Mails liest Haiku mit.
      </p>
      {open && <ItemDialog key={open.id} item={open} onClose={() => setQuery({ posten: null })} />}
    </>
  );
}

export default function Screen({ query }: ScreenProps) {
  const [adding, setAdding] = useState(false);
  return (
    <FinancePage
      tab="fixed"
      query={query}
      action={
        <Button kind="primary" onClick={() => setAdding(true)}>
          Posten hinzufügen
        </Button>
      }
    >
      {data => (
        <>
          <Fixed data={data} query={query} />
          {adding && <NewItemDialog data={data} onClose={() => setAdding(false)} />}
        </>
      )}
    </FinancePage>
  );
}
