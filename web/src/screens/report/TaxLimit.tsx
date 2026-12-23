import { useApi } from '../../api/client';
import { Card, Loaded } from '../../ui';
import { LimitButton, LimitMeters, type TurnoverLimit } from '../limits';

export function TaxLimit({ year }: { year: number }) {
  const tax = useApi<TurnoverLimit>('tax?year=' + year);
  return <Card title="Kleinunternehmer-Grenzen" action={tax.data && <LimitButton tax={tax.data} />}><Loaded query={tax}>{data => <LimitMeters tax={data} facts />}</Loaded></Card>;
}
