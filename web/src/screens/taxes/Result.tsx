// Das Ergebnis in Worten: Nachzahlung, Erstattung oder Spanne bei ungeklärtem Minijob.
import { euroWhole } from '../../lib/format';
import type { TaxResult } from './types';

export function headline(result: TaxResult) {
  const owed = result.scenarios.map(item => item.owed), low = Math.min(...owed), high = Math.max(...owed);
  if (low !== high) {
    if (low >= 0) return `${euroWhole(low)} bis ${euroWhole(high)} Nachzahlung`;
    if (high <= 0) return `${euroWhole(-high)} bis ${euroWhole(-low)} Erstattung`;
    return `zwischen ${euroWhole(-low)} Erstattung und ${euroWhole(high)} Nachzahlung`;
  }
  return low === 0 ? 'nichts zu zahlen' : `${euroWhole(Math.abs(low))} ${low > 0 ? 'Nachzahlung' : 'Erstattung'}`;
}

export const ResultLine = ({ result }: { result: TaxResult }) => <strong>{headline(result).replace(/^./, first => first.toUpperCase())}</strong>;
