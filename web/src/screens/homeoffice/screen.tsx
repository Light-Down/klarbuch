// Homeoffice-Tage durchgehen: Vorschläge mit dem, was an dem Tag passiert ist, einzeln bestätigen. Adresse: homeoffice?jahr=JJJJ&zeige=…
import { useState } from 'react';
import type { ScreenProps } from '..';
import { api, useAction, useApi } from '../../api/client';
import { euro, month, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Card, Empty, FormDialog, Kpi, KpiRow, Loaded, PageHead, Segment, TextArea, toast } from '../../ui';
import { FIRST_TAX_YEAR, HOME_OFFICE_DAY, type HomeDay, type HomeDayReason, type HomeDayState } from '../../../../server/tax/model.ts';
import './homeoffice.css';

/** counted: Tage, mit denen die Steuerplanung rechnet. Kann größer sein als die Zahl der Tage mit Datum. */
interface HomeDays { year: number; max: number; counted: number; days: HomeDay[] }
type View = HomeDayState | 'none';
const viewOf = (day: HomeDay): View => day.state === 'open' && day.hint === 'none' ? 'none' : day.state;
const views: Record<View, { name: string; empty: string }> = {
  open: { name: 'Offen', empty: 'Alles durchgegangen' },
  yes: { name: 'Eingetragen', empty: 'Noch kein Tag eingetragen' },
  no: { name: 'Abgelehnt', empty: 'Kein Tag abgelehnt' },
  none: { name: 'Zählt nicht', empty: 'Kein Tag nur am Handy oder unterwegs' },
};
const devices = { pc: 'am Rechner', phone: 'am Handy' }, places = { home: 'zu Hause', away: 'unterwegs' };
const circumstances = ({ device, place }: HomeDayReason) => { const parts = [device && devices[device], place && places[place]].filter(Boolean); return parts.length ? ` (${parts.join(', ')})` : ''; };
const longDay = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });

export default function HomeOfficeDays({ query }: ScreenProps) {
  const current = Math.max(Number(today().slice(0, 4)), FIRST_TAX_YEAR), asked = Number(query.get('jahr'));
  const year = Number.isInteger(asked) && asked >= FIRST_TAX_YEAR && asked <= current ? asked : current, wanted = query.get('zeige') ?? '';
  const view: View = Object.hasOwn(views, wanted) ? wanted as View : 'open', [importing, setImporting] = useState(false);
  const data = useApi<HomeDays>('local/home-office?year=' + year);
  return <>
    <PageHead title="Homeoffice-Tage" lead="Klarbuch schlägt Tage vor, an denen du gearbeitet hast. Gezählt wird ein Tag erst, wenn du ihn bestätigst." more={[{ name: 'Liste einlesen', onSelect: () => setImporting(true) }, { name: 'Zur Steuer', to: 'taxes?tab=angaben&schritt=homeoffice&jahr=' + year, kind: 'ghost' }]}>
      <select className="ko-input head-year" aria-label="Jahr" value={year} onChange={event => setQuery({ jahr: event.target.value })}>
        {Array.from({ length: current - FIRST_TAX_YEAR + 1 }, (_, index) => current - index).map(item => <option key={item}>{item}</option>)}
      </select>
    </PageHead>
    <Loaded query={data} lines={8}>{({ days, max, counted }) => {
      const count = (name: View) => days.filter(day => viewOf(day) === name).length, entered = count('yes'), shown = days.filter(day => viewOf(day) === view).reverse(), months = [...new Set(shown.map(item => item.day.slice(0, 7)))];
      return <div className="stack">
        <KpiRow>
          <Kpi label="Eingetragen" value={plural(counted, 'Tag', 'Tage')} foot={entered < counted ? `davon ${entered} mit Datum` : `höchstens ${max} im Jahr`} />
          <Kpi label="Pauschale" value={euro(counted * HOME_OFFICE_DAY)} foot="6 € je Tag" />
          <Kpi label="Noch offen" value={plural(count('open'), 'Tag', 'Tage')} />
        </KpiRow>
        <Callout>Hast du fürs Geschäft dauerhaft keinen anderen Arbeitsplatz, zählt ein Tag auch dann, wenn du außerdem beim Kunden warst. Sonst zählt er nur, wenn du überwiegend zu Hause gearbeitet hast.</Callout>
        <Segment label="Welche Tage" value={view} onValue={next => setQuery({ zeige: next === 'open' ? null : next })} options={(Object.keys(views) as View[]).map(name => [name, `${views[name].name} ${count(name)}`] as const)} />
        {view === 'none' && <p className="ko-muted">An diesen Tagen hast du nur am Handy oder unterwegs gearbeitet. Du kannst sie trotzdem eintragen, wenn du auch zu Hause gearbeitet hast.</p>}
        {!shown.length ? <Card><Empty title={views[view].empty} /></Card>
          : months.map(name => <Card key={name} flush title={month(name)}><ul className="home-days">{shown.filter(item => item.day.startsWith(name)).map(item => <Day key={item.day} item={item} />)}</ul></Card>)}
      </div>;
    }}</Loaded>
    {importing && <ImportList onClose={() => setImporting(false)} />}
  </>;
}

function Day({ item: { day, state, reasons, hint } }: { item: HomeDay }) {
  const decide = useAction((next: HomeDayState) => api('local/home-office/day', { body: { day, state: next } }), { success: 'Gespeichert.' }), name = longDay(day);
  const button = (next: HomeDayState, text: string, primary = false) => <Button kind={primary ? 'primary' : 'secondary'} busy={decide.busy} aria-label={name + ': ' + text} onClick={() => void decide.run(next)}>{text}</Button>;
  return (
    <li>
      <div className="row-main">
        <span className="row-title">{name}</span>
        <ul className="row-meta">{reasons.length ? reasons.map((reason, index) => <li key={index}>{reason.text}{circumstances(reason)}</li>) : <li>Im Kalender eingetragen</li>}</ul>
        {state === 'open' && hint === 'ask' && <strong>Wo warst du?</strong>}
      </div>
      <div className="actions">{state === 'open' ? <>{button('yes', 'Zu Hause gearbeitet', true)}{button('no', hint === 'ask' ? 'Unterwegs' : 'Nicht')}</> : button('open', state === 'yes' ? 'Wieder austragen' : 'Wieder öffnen')}</div>
    </li>
  );
}

function ImportList({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(''), [skipped, setSkipped] = useState<string[]>([]);
  const read = useAction(() => api<{ days: number; skipped: string[] }>('local/home-office/list', { body: { text } }), {
    onDone: result => {
      toast(plural(result.days, 'Tag', 'Tage') + ' eingelesen. Bitte noch bestätigen.');
      if (result.skipped.length) { setSkipped(result.skipped); setText(result.skipped.join('\n')); } else onClose();
    }
  });
  return (
    <FormDialog title="Liste einlesen" onClose={onClose} busy={read.busy} onSubmit={() => void read.run()} action="Einlesen" valid={!!text.trim()} dirty={!!text.trim() && !skipped.length}>
      <p>Füge eine Liste aus Claude oder ChatGPT ein, je Zeile ein Tag und was du gemacht hast. Die Tage kommen nur als Vorschlag dazu.</p>
      <TextArea label="Liste" rows={8} value={text} onValue={setText} placeholder={'2026-10-03; Fotos bearbeitet\n04.10.2026 Angebote geschrieben'} />
      {skipped.length > 0 && <Callout tone="warn">{plural(skipped.length, 'Zeile hat', 'Zeilen haben')} keinen gültigen Tag ab 2026 bis heute. Du kannst sie oben verbessern und noch einmal einlesen.</Callout>}
    </FormDialog>
  );
}
