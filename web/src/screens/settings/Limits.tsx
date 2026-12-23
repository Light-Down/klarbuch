import { useApi } from '../../api/client';
import { today } from '../../lib/format';
import { navigate } from '../../lib/router';
import { Button, Card, Loaded, Segment, useLeaveGuard } from '../../ui';
import { LimitMeters, useLimitForm, type TurnoverLimit } from '../limits';
import type { AreaProps } from './screen';

export default function Limits({ query }: AreaProps) {
  const now = Number(today().slice(0, 4)), asked = Number(query.get('jahr')), year = Number.isInteger(asked) && asked >= 2020 && asked <= now + 1 ? asked : now, tax = useApi<TurnoverLimit>('tax?year=' + year);
  const years = [...new Set([now, now - 1, now - 2, year])].filter(item => item >= 2020).sort((a, b) => b - a);
  return (
    <div className="stack">
      <Segment label="Jahr" value={String(year)} onValue={next => void navigate('settings?bereich=grenzen&jahr=' + next, { replace: true })} options={years.map(item => [String(item), String(item)] as const)} />
      <Loaded query={tax} lines={6}>{data => <><Card title={'Umsatz ' + data.year + ' nach § 19'}><LimitMeters tax={data} facts /></Card><LimitsForm key={data.year} tax={data} /></>}</Loaded>
    </div>
  );
}

function LimitsForm({ tax }: { tax: TurnoverLimit }) {
  const { save, dirty, submit, fields } = useLimitForm(tax);
  useLeaveGuard(dirty);
  return (
    <Card title={'Angaben für ' + tax.year}>
      <form className="form-grid" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
        {fields}
        <div className="actions full"><Button type="submit" kind="primary" busy={save.busy} disabled={!dirty && tax.status !== 'unconfigured'}>Angaben speichern</Button></div>
      </form>
    </Card>
  );
}
