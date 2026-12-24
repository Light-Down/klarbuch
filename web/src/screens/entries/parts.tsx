// Bausteine, die Buchungen, Anlagen, Berichte, Übersicht und Finanzen gemeinsam nutzen.
import { useState, type ComponentProps, type ReactNode } from 'react';
import type { Entry } from '../../api/types';
import { monthNames } from '../../lib/format';
import { Button, Dialog, Money } from '../../ui';

interface FormDialogProps extends Omit<ComponentProps<typeof Dialog>, 'footer' | 'onSubmit'> {
  onSubmit: () => unknown;
  /** Text des Speichern-Knopfs. */
  action: string;
  cancel?: string;
  /** Erst wenn alles gültig ist, lässt sich absenden. */
  valid?: boolean;
  danger?: boolean;
  /** Läuft gerade das Speichern und nicht etwas anderes im selben Dialog? */
  saving?: boolean | undefined;
}
/** Dialog mit Formular, unten Abbrechen und Speichern. */
export const FormDialog = ({
  action,
  cancel = 'Abbrechen',
  valid = true,
  danger,
  busy = false,
  saving = busy,
  onSubmit,
  ...rest
}: FormDialogProps) => (
  <Dialog
    {...rest}
    busy={busy}
    onSubmit={() => {
      if (valid) onSubmit();
    }}
    footer={
      <>
        <Button onClick={rest.onClose} disabled={busy}>
          {cancel}
        </Button>
        <Button kind={danger ? 'danger' : 'primary'} type="submit" busy={saving} disabled={!valid || busy}>
          {action}
        </Button>
      </>
    }
  />
);

export type Fact = readonly [name: ReactNode, value: ReactNode, className?: string];
/** Angaben als Liste aus Name und Wert. Leere Einträge fallen weg. */
export const Facts = ({
  className,
  rows,
  num,
}: {
  className?: string;
  rows: readonly (Fact | false | null | undefined | 0 | '')[];
  num?: boolean;
}) => (
  <dl className={className}>
    {rows.map(
      (row, index) =>
        row && (
          <div key={index} className={row[2]}>
            <dt>{row[0]}</dt>
            <dd className={num ? 'num' : undefined}>{row[1]}</dd>
          </div>
        ),
    )}
  </dl>
);

/** Lange Liste erst gekürzt, darunter ein Knopf für den Rest. */
export function Short<T>({
  list,
  count,
  more,
  className,
  children,
}: {
  list: readonly T[];
  count: number;
  more: string;
  className: string;
  children: (shown: readonly T[]) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  return (
    <>
      {children(all ? list : list.slice(0, count))}
      {list.length > count && (
        <div className={className}>
          <Button small kind="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Weniger anzeigen' : more}
          </Button>
        </div>
      )}
    </>
  );
}

export const EntryMoney = ({ entry }: { entry: Pick<Entry, 'type' | 'amount'> }) => (
  <Money cent={entry.type === 'income' ? entry.amount : -entry.amount} signed />
);

const two = (index: number) => String(index + 1).padStart(2, '0');
/** Monat 'JJJJ-MM' aus Jahr und Nummer (0 bis 11). */
export const monthKey = (year: number | string, index: number) => year + '-' + two(index);
/** Alle Monate als Auswahl, Werte '01' bis '12'. */
export const monthOptions = monthNames.map((name, index) => [two(index), name] as const);
/** Weg zu einer Buchung. */
export const entryPath = (id: string) => 'entries?id=' + encodeURIComponent(id);
