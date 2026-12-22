// Was die KI kostet: heute, im Monat, je Tag und je Funktion. Kosten in US-Dollar wie in der Claude Console.
import { useEffect } from 'react';
import { useApi } from '../../api/client';
import { date, month as monthName, plural } from '../../lib/format';
import { Card, Empty, Kpi, KpiRow, Loaded } from '../../ui';
import { useAsk } from './ask/store';
import { count, modelName, percent, usd } from './numbers';
import type { Usage, UsageSum } from './types';

const calls = (value: number) => count(value) + (value === 1 ? ' Aufruf' : ' Aufrufe');
const detail = (sum: UsageSum) => calls(sum.calls) + ', ' + count(sum.tokens) + ' Tokens';

function Days({ days }: { days: Usage['days'] }) {
  const max = Math.max(1, ...days.map(day => day.calls));
  return (
    <figure className="ki-days">
      <div className="ko-usage__bars" role="img" aria-label={'Aufrufe je Tag: ' + days.map(day => date(day.day).slice(0, 6) + ' ' + day.calls).join(', ')}>
        {days.map((day, index) => <span key={day.day} className={index === days.length - 1 ? 'today' : undefined} title={date(day.day) + ': ' + calls(day.calls) + ', ' + usd(day.usd)} style={{ height: day.calls ? Math.max(6, Math.round(day.calls / max * 100)) + '%' : '2px' }} />)}
      </div>
      <figcaption><span>{date(days[0]?.day).slice(0, 6)}</span><span>höchstens {plural(max, 'Aufruf', 'Aufrufe')} am Tag</span><span>heute</span></figcaption>
    </figure>
  );
}

export function UsageTab() {
  const usage = useApi<Usage>('local/ai/usage', { staleTime: 0 }), { busy } = useAsk(), { refetch } = usage;
  // Nach einer Antwort von „Frag Klarbuch“ stimmen die Zahlen nicht mehr.
  useEffect(() => { if (!busy) void refetch(); }, [busy, refetch]);
  return (
    <Loaded query={usage} lines={6}>{data => (
      <>
        <KpiRow>
          <Kpi hero label={'Kosten im ' + monthName(data.monthLabel)} value={usd(data.month.usd)} foot={detail(data.month)} />
          <Kpi label="Heute" value={usd(data.today.usd)} foot={detail(data.today)} />
          <Kpi label="Gespart im Monat" value={usd(data.month.saved)} foot={percent(data.month.cacheShare) + ' aus dem Zwischenspeicher'} />
        </KpiRow>
        <Card title="Letzte 14 Tage" action={data.models.length > 0 && <span className="ki-small">{data.models.map(modelName).join(', ')}</span>}><Days days={data.days} /></Card>
        <Card title="Nach Funktion" flush={data.features.length > 0}>
          {data.features.length > 0 ? (
            <>
              <ul className="ki-features">{data.features.map(item => (
                <li key={item.key}>
                  <div><strong>{item.label}</strong><span className="num">{usd(item.usd)}</span></div>
                  <p>{calls(item.calls)}{item.batchCalls > 0 && ', davon ' + count(item.batchCalls) + ' als Sammelauftrag'}</p>
                  <dl><div><dt>Eingabe neu</dt><dd>{count(item.input + item.cacheWrite)}</dd></div><div><dt>Zwischenspeicher</dt><dd>{count(item.cacheRead)}</dd></div><div><dt>Ausgabe</dt><dd>{count(item.output)}</dd></div></dl>
                </li>
              ))}</ul>
            </>
          ) : <Empty title="In diesem Monat noch keine KI-Aufrufe" />}
        </Card>
        <p className="ki-small">Gezählt seit {data.since ? date(data.since) : 'heute'}. Preise laut Anthropic (Dezember 2026), maßgeblich ist die Abrechnung in der Claude Console.</p>
      </>
    )}</Loaded>
  );
}
