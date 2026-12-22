import { useApi } from '../../api/client';
import { Card, Loaded } from '../../ui';
import { LimitButton, LimitMeters, type TurnoverLimit } from '../limits';

export function Limits({ year }: { year: number }) {
  const tax = useApi<TurnoverLimit>('tax?year=' + year);
  return <Card className="ov-limits" title="Kleinunternehmer-Grenzen" action={tax.data && <LimitButton tax={tax.data} />}><Loaded query={tax}>{data => <LimitMeters tax={data} />}</Loaded></Card>;
}
