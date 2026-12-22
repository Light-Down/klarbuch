export interface Asset {
  id: string; name: string; date: string;
  /** Anschaffungskosten in Cent. */
  cost: number;
  business_percent: number; years: number; method: 'linear' | 'immediate' | 'pending';
  entry_id: string; note: string; version: number; archived: 0 | 1; created: string;
}
