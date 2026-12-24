import { useApi } from '../../api/client';
import { Card, Loaded } from '../../ui';
import { LimitButton, LimitMeters, type TurnoverLimit } from '../limits';

/** Grenzen als Karte. facts: auch die Angaben dazu, nur in der Jahresübersicht. */
export function TaxLimit({ year, facts, className }: { year: number; facts?: boolean; className?: string }) {
  const tax = useApi<TurnoverLimit>('tax?year=' + year);
  return (
    <Card {...(className && { className })} title="Kleinunternehmer-Grenzen" action={tax.data && <LimitButton tax={tax.data} />}>
      <Loaded query={tax}>{data => <LimitMeters tax={data} {...(facts && { facts })} />}</Loaded>
    </Card>
  );
}
