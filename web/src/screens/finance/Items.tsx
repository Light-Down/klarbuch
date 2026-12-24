// Abos und feste Zahlungen: Zeile, Knöpfe und Dialoge.
import { useState } from 'react';
import { INTERVALS, type Finance, type Item } from '../../../../server/finance/calc.ts';
import { useAction } from '../../api/client';
import { date, dateShort, euro, euroInput, today } from '../../lib/format';
import { Button, confirm, DateField, MoneyField, Row, Select, Status, TextField } from '../../ui';
import { Facts, FormDialog } from '../entries/parts';
import { act, addItem } from './actions';
import { groupOf } from './calc';
import { initial, monthShort } from './parts';

const intervals = Object.entries(INTERVALS).map(([id, { label }]) => [id, label] as const);

function ItemStatus({ item }: { item: Item }) {
  if (item.status === 'active')
    return !item.note ? null : item.note === 'neu' ? <Status tone="primary">Neu erkannt</Status> : <Status tone="warn">{item.note}</Status>;
  if (item.status === 'candidate') return <Status tone="warn">Abo?</Status>;
  if (item.status === 'lapsed')
    return <Status tone="warn">{item.direction === 'in' ? 'Nicht mehr eingegangen' : 'Nicht mehr abgebucht'}</Status>;
  if (item.status === 'ended')
    return <Status>{(item.direction === 'in' ? 'Beendet' : 'Gekündigt') + (item.ended ? ' ' + date(item.ended) : '')}</Status>;
  return <Status>{item.note || 'Einmalig'}</Status>;
}
function PriceChange({ item }: { item: Item }) {
  if (!item.previous || item.previous === item.amount) return null;
  const more = item.amount - item.previous;
  return (
    <Status tone={more > 0 && item.direction === 'out' ? 'warn' : 'neutral'}>
      {(more > 0 ? '+' : '') + euro(more)} seit {monthShort(item.last)}
    </Status>
  );
}

// Geschützte Leerzeichen: Der Termin soll nicht mitten im Datum umbrechen.
const nextText = (day: string) => ('nächste ' + dateShort(day)).replaceAll(' ', '\u00a0');

/** compact: nur Rhythmus und nächster Termin, für den Überblick. */
export function ItemRow({ item, onClick, compact }: { item: Item; onClick: () => void; compact?: boolean }) {
  const off = groupOf(item) === 'off';
  const meta = compact
    ? [item.intervalLabel, item.next && nextText(item.next)]
    : [
        item.intervalLabel,
        item.manual
          ? 'von Hand eingetragen'
          : item.count > 0 && item.count + '× seit ' + monthShort(item.first) + ' ' + item.first.slice(0, 4),
        item.label,
        item.business ? 'geschäftlich' : item.direction === 'out' && 'privat',
        off ? 'zuletzt ' + date(item.last) : item.next && nextText(item.next),
      ];
  return (
    <Row
      onClick={onClick}
      icon={initial(item.name)}
      title={
        <span className={off ? 'fin-name fin-muted' : 'fin-name'}>
          {item.name} <ItemStatus item={item} /> <PriceChange item={item} />
        </span>
      }
      meta={meta.filter(Boolean).join(' · ')}
      right={
        <>
          <span className={'fin-amount num' + (off ? ' fin-muted' : item.direction === 'in' ? ' num--pos' : '')}>
            {item.direction === 'in' ? '+' : ''}
            {euro(item.amount)}
          </span>
          {item.interval !== 'monthly' && <small className="ko-subtle num">{euro(item.perMonth)} im Monat</small>}
        </>
      }
    />
  );
}

const messages: Record<string, string> = {
  wait: 'bleibt in der Vorschau.',
  cancel: 'ist als gekündigt markiert.',
  onetime: 'zählt als einmalig.',
  confirm: 'läuft weiter.',
  reactivate: 'läuft wieder.',
  notsub: 'ist keine feste Zahlung mehr.',
  delete: 'ist gelöscht.',
};
/** Knöpfe, die ohne weitere Eingabe auskommen. */
export function ItemButtons({
  item,
  choices,
  onDone,
}: {
  item: Item;
  choices: readonly (readonly [action: string, label: string])[];
  onDone?: () => void;
}) {
  const [chosen, setChosen] = useState('');
  const change = useAction((action: string) => act(item.id, { action }), {
    success: () => item.name + ' ' + (messages[chosen] ?? 'ist geändert.'),
    ...(onDone && { onDone }),
  });
  const run = async (action: string) => {
    if (
      action === 'delete' &&
      !(await confirm({
        title: item.name + ' löschen?',
        text: 'Der von Hand eingetragene Posten verschwindet aus Vorschau und Ausblick.',
        action: 'Löschen',
        danger: true,
      }))
    )
      return;
    setChosen(action);
    await change.run(action);
  };
  return (
    <>
      {choices.map(([action, label]) => (
        <Button
          key={action}
          small
          kind={action === 'delete' ? 'danger' : 'secondary'}
          busy={change.busy && chosen === action}
          disabled={change.busy}
          onClick={() => void run(action)}
        >
          {label}
        </Button>
      ))}
    </>
  );
}
export const askChoices = (item: Item) =>
  item.status === 'candidate'
    ? ([
        ['confirm', 'Ist ein Abo'],
        ['onetime', 'Einmalig'],
      ] as const)
    : ([
        ['wait', 'Kommt noch'],
        ['cancel', item.direction === 'in' ? 'Kommt nicht mehr' : 'Gekündigt'],
        ['onetime', 'Einmalig'],
      ] as const);

function CancelDialog({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const [day, setDay] = useState(today());
  const cancel = useAction(() => act(item.id, { action: 'cancel', date: day }), {
    success: item.name + (day > today() ? ' läuft am ' + date(day) + ' aus.' : ' ist als gekündigt markiert.'),
    onDone,
  });
  return (
    <FormDialog
      title={item.name + ' gekündigt'}
      action="Als gekündigt markieren"
      onClose={onClose}
      busy={cancel.busy}
      valid={!!day}
      onSubmit={cancel.run}
    >
      <DateField
        label="Gekündigt zum"
        value={day}
        onValue={setDay}
        required
        hint="Liegt der Tag in der Zukunft, bleiben die Abbuchungen bis dahin in der Vorschau."
      />
      <p className="ko-subtle">Klarbuch merkt sich nur, dass du gekündigt hast. Beim Anbieter kündigst du selbst.</p>
    </FormDialog>
  );
}

/** Ein Posten mit allen Angaben und Aktionen. Betrag und Termin sind nur bei von Hand eingetragenen Posten änderbar. */
export function ItemDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const [name, setName] = useState(item.name),
    [interval, setInterval] = useState<string>(item.interval),
    [amount, setAmount] = useState<number | null>(item.amount),
    [next, setNext] = useState(item.next ?? ''),
    [cancelling, setCancelling] = useState(false);
  // Nur Geändertes senden: Ein mitgeschickter Rhythmus gilt sonst als von Hand festgelegt.
  const changes = {
    ...(name.trim() !== item.name && { name }),
    ...(interval !== item.interval && { interval }),
    ...(item.manual && amount !== item.amount && { amount: euroInput(amount) }),
    ...(item.manual && next !== (item.next ?? '') && { next }),
  };
  const dirty = Object.keys(changes).length > 0,
    valid = name.trim().length > 1 && (!item.manual || (!!amount && amount > 0 && !!next)),
    group = groupOf(item);
  const save = useAction(() => act(item.id, { action: 'edit', ...changes }), { success: 'Gespeichert.', onDone: onClose });
  if (cancelling) return <CancelDialog item={item} onClose={() => setCancelling(false)} onDone={onClose} />;
  const leaving = item.status === 'active' && !!item.ended,
    found = group === 'active' && !item.manual;
  return (
    <FormDialog
      title={item.name}
      action="Speichern"
      cancel={dirty ? 'Verwerfen' : 'Schließen'}
      onClose={onClose}
      busy={save.busy}
      dirty={dirty}
      valid={dirty && valid}
      onSubmit={save.run}
    >
      <Facts
        className="fin-facts"
        rows={[
          [
            'Betrag',
            <>
              {euro(item.amount)}
              {item.previous && item.previous !== item.amount ? ' (vorher ' + euro(item.previous) + ')' : ''}
            </>,
          ],
          ['Im Monat', euro(item.perMonth)],
          ['Im Jahr', euro(item.perMonth * 12)],
          ['Kategorie', item.label + (item.direction === 'in' ? '' : item.business ? ', geschäftlich' : ', privat')],
          !item.manual && ['Zuletzt', date(item.last)],
          item.next && [item.direction === 'in' ? 'Nächster Eingang' : 'Nächste Abbuchung', date(item.next)],
          item.note !== 'neu' && item.note && ['Hinweis', item.note],
        ]}
      />
      <div className="actions">
        {leaving && <ItemButtons item={item} choices={[['confirm', 'Läuft doch weiter']]} onDone={onClose} />}
        {found && item.direction === 'out' && (
          <Button small onClick={() => setCancelling(true)}>
            {leaving ? 'Kündigungstermin ändern' : 'Gekündigt'}
          </Button>
        )}
        <ItemButtons
          item={item}
          onDone={onClose}
          choices={[
            ...(group === 'ask' ? askChoices(item) : group === 'off' ? [['reactivate', 'Läuft wieder'] as const] : []),
            ...(found ? [['notsub', item.direction === 'out' ? 'Das ist kein Abo' : 'Kommt nicht mehr'] as const] : []),
            ...(item.manual ? [['delete', 'Löschen'] as const] : []),
          ]}
        />
      </div>
      <div className="form-grid">
        <TextField label="Name" value={name} onValue={setName} maxLength={60} required fieldClass="full" />
        <Select label="Rhythmus" value={interval} onValue={setInterval} options={intervals} />
        {item.manual && (
          <>
            <MoneyField label="Betrag" value={amount} onValue={setAmount} />
            <DateField label="Nächste Zahlung am" value={next} onValue={setNext} required />
          </>
        )}
      </div>
      {!item.manual && <p className="ko-subtle">Betrag und Termin kommen aus den Kontoumsätzen. Name und Rhythmus kannst du anpassen.</p>}
    </FormDialog>
  );
}

export function NewItemDialog({ data, onClose }: { data: Finance; onClose: () => void }) {
  const [name, setName] = useState(''),
    [amount, setAmount] = useState<number | null>(null),
    [interval, setInterval] = useState('monthly'),
    [next, setNext] = useState(''),
    [direction, setDirection] = useState('out'),
    [category, setCategory] = useState('abos');
  const save = useAction(() => addItem({ name, amount: euroInput(amount), interval, next, direction, category }), {
    success: name + ' ist eingetragen.',
    onDone: onClose,
  });
  const valid = name.trim().length > 1 && !!amount && amount > 0 && !!next;
  return (
    <FormDialog
      title="Posten hinzufügen"
      action="Hinzufügen"
      onClose={onClose}
      busy={save.busy}
      dirty={!!(name || amount || next)}
      valid={valid}
      onSubmit={save.run}
    >
      <p className="ko-muted">
        Für alles, was Klarbuch nicht selbst sieht, zum Beispiel eine Jahreszahlung, die noch aussteht, oder ein Abo über ein anderes Konto.
      </p>
      <div className="form-grid">
        <TextField label="Name" value={name} onValue={setName} maxLength={60} required fieldClass="full" />
        <MoneyField label="Betrag" value={amount} onValue={setAmount} required />
        <Select label="Rhythmus" value={interval} onValue={setInterval} options={intervals} />
        <DateField label="Nächste Zahlung am" value={next} onValue={setNext} required />
        <Select
          label="Art"
          value={direction}
          onValue={setDirection}
          options={[
            ['out', 'Abbuchung'],
            ['in', 'Eingang'],
          ]}
        />
        {direction === 'out' && (
          <Select
            label="Kategorie"
            value={category}
            onValue={setCategory}
            options={data.categories.map(entry => [entry.id, entry.label])}
            fieldClass="full"
          />
        )}
      </div>
    </FormDialog>
  );
}
