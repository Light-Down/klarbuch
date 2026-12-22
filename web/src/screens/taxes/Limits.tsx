// Grenzen, ab denen sich steuerlich etwas ändert: Kleinunternehmer (§ 19 UStG) und Gewerbesteuer.
import { useApi } from '../../api/client';
import { euroWhole } from '../../lib/format';
import { Card, Loaded, Meter } from '../../ui';
import { LimitButton, LimitMeters, type TurnoverLimit } from '../limits';
import { TRADE_TAX_ALLOWANCE } from './summary';
import type { TaxResult } from './types';

export function Limits({ result }: { result: TaxResult }) {
  const query = useApi<TurnoverLimit>('tax?year=' + result.year), { profit } = result, over = profit >= TRADE_TAX_ALLOWANCE;
  return (
    <>
      <Card title="Kleinunternehmer-Grenzen" action={query.data && <LimitButton tax={query.data} />}><Loaded query={query} lines={2}>{tax => <LimitMeters tax={tax} />}</Loaded></Card>
      <Card title="Gewerbesteuer">
        <div className="ko-meter">
          <div className="limit-head"><span>Gewinn {result.year}</span><span className="num"><b>{euroWhole(profit)}</b> <span className="ko-muted">von {euroWhole(TRADE_TAX_ALLOWANCE)}</span></span></div>
          <Meter value={Math.max(0, profit)} max={TRADE_TAX_ALLOWANCE} warn={over} label="Gewinn im Verhältnis zum Gewerbesteuer-Freibetrag" />
          <p className="ko-subtle tax-note">{over ? 'Dein Gewinn liegt über dem Freibetrag. Auf den Teil darüber fällt Gewerbesteuer an; sie wird größtenteils auf die Einkommensteuer angerechnet.' : 'Gewerbesteuer fällt erst über dem Freibetrag an. Noch ' + euroWhole(TRADE_TAX_ALLOWANCE - profit) + ' Luft.'}</p>
        </div>
      </Card>
    </>
  );
}
