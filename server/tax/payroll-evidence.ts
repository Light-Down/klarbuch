/** Prüft eingelesene Gehaltsabrechnungen und Minijob-Eingänge, bevor sie zur Steuerplanung gespeichert werden. */
export function validatePayrollEvidence(value: any) {
  const need = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
  const list = (rows: unknown) => Array.isArray(rows) && rows.length <= 120, period = (text: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(text);
  const money = (x: unknown) => Number.isSafeInteger(x) && Number(x) >= 0 && Number(x) <= 999999900;
  const text = (x: unknown) => typeof x === 'string' && x.length <= 300;
  need(
    value?.version === 1 && list(value.main) && list(value.minijob) && list(value.files) && JSON.stringify(value).length <= 150000,
    'Ungültige Abrechnungsnachweise.',
  );
  const { main, minijob, files } = value, amounts = ['gross', 'taxableGross', 'wageTax', 'churchTax', 'soli', 'health', 'pension', 'unemployment', 'care', 'net', 'payout'];
  for (const r of main) {
    const ok = period(r.period) && amounts.every(k => money(r[k])) && r.taxableGross <= r.gross && text(r.file) && Number.isInteger(r.page) && r.page >= 1;
    need(ok, 'Ungültige Gehaltswerte.');
  }
  for (const r of minijob)
    need(period(r.period) && /^20\d{2}-\d{2}-\d{2}$/.test(r.date) && money(r.amount) && text(r.file), 'Ungültiger Minijob-Kontonachweis.');
  for (const f of files) need(text(f.name) && /^[a-f0-9]{64}$/.test(f.sha256), 'Ungültige Quelldatei.');
  need(new Set(main.map((r: any) => r.period)).size === main.length, 'Doppelte Gehaltsmonate.');
  return { version: 1, main, minijob, files };
}
