// Kleinunternehmer-Grenzen (§ 19 UStG): Umsatz des Jahres, geltende Grenze und Stand.
import type { Db, Row } from '../store/storage.ts';
import { CURRENT_LIMIT, SMALL_LIMIT, type TurnoverLimit } from './model.ts';

/** Umsatz nach § 19 UStG. turnover 1 zählt immer (Ausgaben als Abzug), 2 nur bei Einnahmen. */
export const turnover = (rows: Row[]) => rows
  .filter(x => x.classification !== 'private' && x.classification !== 'asset' && (x.turnover === 1 || (x.turnover === 2 && x.type === 'income')))
  .reduce((sum, x) => sum + (x.type === 'income' ? x.amount : -x.amount), 0);

export async function taxSummary(db: Db, year: number): Promise<TurnoverLimit> {
  const { results: entries } = await db.prepare('SELECT * FROM entries WHERE archived=0').all();
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').bind('tax:' + year).first();
  const config: TurnoverLimit['config'] = row ? JSON.parse(row.value) : {};
  const recorded = (of: number) => turnover(entries.filter(x => x.date.startsWith(String(of))));
  const current = recorded(year), previousRecorded = recorded(year - 1), prior = config.priorTurnover ?? previousRecorded;
  const founding = config.startYear === year, limit = founding ? SMALL_LIMIT : CURRENT_LIMIT;
  let status: TurnoverLimit['status'] = 'ok';
  if (!config.startYear || (!founding && config.priorTurnover === undefined)) status = 'unconfigured';
  else if (!founding && prior > SMALL_LIMIT) status = 'ineligible';
  else if (current > limit) status = 'exceeded';
  else if (current >= limit * 0.8) status = 'near';
  const reserve = Math.max(0, (config.estimatedTax || 0) - (config.paidAdvances || 0));
  return { year, current, previousRecorded, prior, limit, founding, status, config, reserve };
}
