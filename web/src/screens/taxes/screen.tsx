// Steuern: Ergebnis und Rücklage, Angaben in Schritten, Hilfe für ELSTER. Adresse: taxes?jahr=JJJJ&tab=…&schritt=…
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ScreenProps } from '..';
import { api, ApiError, useAction, useApi } from '../../api/client';
import { today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Card, confirm, Loaded, PageHead, Segment, toast, useLeaveGuard } from '../../ui';
import { Elster } from './Elster';
import { Inputs } from './Inputs';
import { Evidence } from './Wages';
import { Overview } from './Overview';
import { ResultLine } from './Result';
import { marginalTax, pickScenario } from './summary';
import type { PayrollEvidence, TaxData, TaxInput, TaxResult } from './types';
import './taxes.css';

/** Klarbuch rechnet ab 2026. Für das Jahr davor gibt es nur eingelesene Abrechnungen. */
const FIRST_YEAR = 2026;
type Tab = 'ueberblick' | 'angaben' | 'elster';

export default function Taxes({ query }: ScreenProps) {
  const current = Number(today().slice(0, 4)), asked = Number(query.get('jahr')), last = Math.max(current + 1, FIRST_YEAR);
  const year = Number.isInteger(asked) && asked >= FIRST_YEAR - 1 && asked <= last ? asked : Math.max(current, FIRST_YEAR), unsaved = useRef(false);
  const choose = async (next: string) => {
    if (unsaved.current && !await confirm({ title: 'Eingaben verwerfen?', text: 'Deine Änderungen für ' + year + ' sind noch nicht gespeichert.', action: 'Verwerfen', cancel: 'Weiter bearbeiten', danger: true })) return;
    setQuery({ jahr: next });
  };
  return (
    <>
      <PageHead title="Steuern" lead="Was voraussichtlich fällig wird und was du dafür zurücklegen solltest.">
        <select className="ko-input head-year" aria-label="Steuerjahr" value={year} onChange={event => void choose(event.target.value)}>
          {Array.from({ length: last - FIRST_YEAR + 2 }, (_, index) => last - index).map(item => <option key={item}>{item}</option>)}
        </select>
      </PageHead>
      {year < FIRST_YEAR ? <Earlier year={year} /> : <Year key={year} year={year} query={query} onUnsaved={value => { unsaved.current = value; }} />}
    </>
  );
}

function Earlier({ year }: { year: number }) {
  const data = useApi<{ payrollEvidence: PayrollEvidence | null }>('local/income-tax?year=' + year);
  return (
    <div className="stack">
      <Card title={'Für ' + year + ' gibt es keine Steuerrechnung'}><p className="ko-muted">Klarbuch rechnet ab {FIRST_YEAR}. Eingelesene Abrechnungen aus {year} stehen hier nur zur Ansicht.</p></Card>
      <Loaded query={data}>{({ payrollEvidence }) => <Evidence evidence={payrollEvidence} year={year} />}</Loaded>
    </div>
  );
}

function Year({ year, query, onUnsaved }: { year: number; query: URLSearchParams; onUnsaved: (value: boolean) => void }) {
  const data = useApi<TaxData>('local/income-tax?year=' + year);
  return <Loaded query={data} lines={8}>{loaded => <Planner data={loaded} year={year} query={query} onUnsaved={onUnsaved} />}</Loaded>;
}

const calculate = (input: TaxInput, signal: AbortSignal) => api<Pick<TaxData, 'result' | 'elster'>>('local/income-tax/calculate?year=' + input.year, { body: input, signal });

/** Rechnet kurz nach der letzten Eingabe auf dem Server nach, dazu mit 100 € mehr Gewinn für „Je 100 € mehr Gewinn“. Einen Anteil über 100 % meldet schon das Feld. */
function usePreview(draft: TaxInput) {
  const [settled, setSettled] = useState(draft), key = JSON.stringify(draft);
  useEffect(() => { const timer = setTimeout(() => setSettled(JSON.parse(key) as TaxInput), 350); return () => clearTimeout(timer); }, [key]);
  const settledKey = JSON.stringify(settled);
  const query = useQuery({
    queryKey: ['steuer-vorschau', settledKey], placeholderData: keepPreviousData, enabled: settled.sharedPercent <= 100, gcTime: 60_000,
    queryFn: async ({ signal }) => { const [now, more] = await Promise.all([calculate(settled, signal), calculate({ ...settled, plannedIncome: settled.plannedIncome + 10000 }, signal)]); return { ...now, more: more.result }; }
  });
  // Nach einer abgelehnten Eingabe bleiben die letzten gültigen Zahlen stehen.
  const last = useRef<typeof query.data>(undefined);
  if (query.data) last.current = query.data;
  return { preview: query.data ?? last.current, error: query.error, pending: key !== settledKey || query.isFetching };
}

const isConflict = (error: Error) => error instanceof ApiError && error.status === 409;

export interface View { result: TaxResult; scenarioId: string; onScenario: (id: string) => void; marginal: number | null }

function Planner({ data, year, query, onUnsaved }: { data: TaxData; year: number; query: URLSearchParams; onUnsaved: (value: boolean) => void }) {
  const [edits, setEdits] = useState<TaxInput | null>(null), draft = edits ?? data.input, dirty = edits !== null && JSON.stringify(edits) !== JSON.stringify(data.input);
  const { preview, error, pending } = usePreview(draft), client = useQueryClient(), box = useRef<HTMLDivElement>(null);
  const [scenario, setScenario] = useState<string>(data.input.minijobTaxation === 'individual' ? 'individual' : 'flat');
  const result = preview?.result ?? data.result, elster = preview ? preview.elster : data.elster;
  const view: View = { result, scenarioId: pickScenario(result, scenario).id, onScenario: setScenario, marginal: preview ? marginalTax(preview.result, preview.more, scenario) : null };
  useLeaveGuard(dirty);
  useEffect(() => { onUnsaved(dirty); return () => onUnsaved(false); }, [dirty, onUnsaved]);

  const change = (update: (input: TaxInput) => TaxInput) => setEdits(now => update(now ?? data.input));
  const store = useAction(async (input: TaxInput) => {
    const saved = await api<Pick<TaxData, 'input' | 'result' | 'payrollEvidence' | 'elster'>>('local/income-tax?year=' + year, { body: input });
    client.setQueryData<TaxData>(['local/income-tax?year=' + year], old => old && { ...old, ...saved, carriedFrom: null });
    // Wer während des Speicherns weitertippt, behält seine Eingaben.
    setEdits(now => now === input ? null : now && { ...now, version: saved.input.version });
    return saved;
  }, { onError: isConflict });
  // Der Hinweis mit der Auswahl steht oben, der Knopf zum Speichern unten.
  const conflict = store.error !== null && isConflict(store.error);
  useEffect(() => { if (conflict) box.current?.scrollIntoView(); }, [conflict]);
  const save = async () => {
    const wrong = box.current?.querySelector<HTMLInputElement>('.ko-field--error input');
    if (wrong) { wrong.focus(); toast('Bitte zuerst das markierte Feld prüfen.', 'error'); return undefined; }
    const saved = await store.run(draft);
    // Unter „Angaben“ meldet es die Leiste selbst, eine Meldung würde sie verdecken.
    if (saved && tab !== 'angaben') toast('Steuerplanung gespeichert.');
    return saved;
  };
  const discard = async () => { if (await confirm({ title: 'Eingaben verwerfen?', text: 'Es gelten wieder die gespeicherten Werte.', action: 'Verwerfen', danger: true })) { setEdits(null); store.reset(); } };

  const tabs = [['ueberblick', 'Überblick'], ['angaben', 'Angaben'], ...(data.elster ? [['elster', 'ELSTER'] as const] : [])] as [Tab, string][];
  const tab = tabs.find(([id]) => id === query.get('tab'))?.[0] ?? 'ueberblick';
  return (
    <div className="stack" ref={box}>
      <Segment label="Ansicht" value={tab} onValue={next => setQuery({ tab: next === 'ueberblick' ? null : next })} options={tabs} />
      {result.provisional && result.warnings[0] && <Callout>{result.warnings[0]}</Callout>}
      {data.carriedFrom && <Callout>Noch keine Lohnabrechnung für {year} gespeichert: Gerechnet wird mit dem Durchschnittslohn aus {data.carriedFrom} als Plan. Sobald du speicherst, gelten deine Werte.</Callout>}
      {error && <Callout tone="bad"><p role="alert">{error.message}</p><p>Die Zahlen gehören zum letzten gültigen Stand.</p></Callout>}
      {conflict && <Callout tone="warn"><p>Die Steuerplanung wurde inzwischen an anderer Stelle geändert.</p><Button small onClick={() => { setEdits(null); store.reset(); }}>Neuen Stand übernehmen</Button></Callout>}
      {tab === 'ueberblick' && <Overview view={view} input={draft} foreignServices={data.foreignServices} />}
      {tab === 'angaben' && <Inputs view={view} input={draft} data={data} change={change} open={query.get('schritt')} />}
      {tab === 'elster' && elster && <Elster elster={elster} dirty={dirty} save={save} />}
      <p className="ko-subtle tax-note">Schätzung nach Tarif {result.tariffYear}{result.provisional ? ' (Tarif ' + year + ' noch nicht beschlossen)' : ''} für Einzelveranlagung ohne Kinder, Kirchensteuer Hessen. Keine Steuerberatung.</p>
      {(dirty || tab === 'angaben') && (
        <div className="tax-bar" role="region" aria-label="Ergebnis und Speichern">
          <div className="tax-bar-text"><ResultLine result={result} /><span className="ko-subtle" role="status">{store.busy ? 'Wird gespeichert …' : pending ? 'Wird berechnet …' : dirty ? 'Nicht gespeichert' : 'Alles gespeichert'}</span></div>
          {dirty && <Button kind="ghost" onClick={() => void discard()} disabled={store.busy}>Verwerfen</Button>}
          {dirty && <Button kind="primary" busy={store.busy} onClick={() => void save()}>Speichern</Button>}
        </div>
      )}
    </div>
  );
}
