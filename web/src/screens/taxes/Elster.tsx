// Hilfe für die Steuererklärung: welcher Betrag in welches Feld gehört, zum Kopieren. Inhalt und Zuordnung liefert der Server.
import { request, useAction } from '../../api/client';
import { date, euro, plural } from '../../lib/format';
import { Button, Callout, Card, toast } from '../../ui';
import type { Elster as ElsterModel, ElsterDetail, ElsterItem } from './types';

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function Elster({ elster, dirty, save }: { elster: ElsterModel; dirty: boolean; save: () => Promise<unknown> }) {
  const pdf = useAction(async () => {
    // Das PDF zeigt den gespeicherten Stand. Ungespeichertes deshalb vorher sichern.
    if (dirty && !await save()) return false;
    download(await (await request('local/income-tax/elster.pdf?year=' + elster.year)).blob(), 'Klarbuch-ELSTER-' + elster.year + '.pdf');
    return true;
  });
  const excel = useAction(async () => { const { buildTaxWorkbook } = await import('./excel'); download(buildTaxWorkbook(elster), 'Klarbuch-ELSTER-' + elster.year + '.xlsx'); });
  const todos = elster.checks.filter(item => item.level === 'todo'), notes = elster.checks.filter(item => item.level !== 'todo');
  return (
    <>
      <Card title="Für deine Steuererklärung in ELSTER">
        <div className="stack">
          <p className="ko-muted">Welcher Betrag in welche Anlage gehört. Tippe auf „Kopieren“ und füge den Wert in ELSTER ein.{elster.formYear ? ` Die Zeilen gelten für die Vordrucke ${elster.formYear}.` : ` Die Zeilen für ${elster.year} sind noch nicht hinterlegt. Suche in ELSTER nach dem Feldnamen.`}</p>
          <div className="actions"><Button kind="primary" busy={pdf.busy} onClick={() => void pdf.run()}>{dirty ? 'Speichern und PDF laden' : 'Als PDF laden'}</Button><Button busy={excel.busy} onClick={() => void excel.run()}>Als Excel laden</Button></div>
          {todos.length > 0 && <Callout tone="warn"><strong>Vorher erledigen</strong><ul className="tax-list">{todos.map(item => <li key={item.title}><b>{item.title}</b><small>{item.text}</small></li>)}</ul></Callout>}
          {notes.length > 0 && <details className="tax-details"><summary>{plural(notes.length, 'Hinweis', 'Hinweise')}</summary><ul className="tax-list">{notes.map(item => <li key={item.title}><b>{item.title}</b><small>{item.text}</small></li>)}</ul></details>}
        </div>
      </Card>
      {elster.groups.map(group => (
        <Card key={group.id} title={group.form} flush>
          {group.lead && <p className="ko-muted tax-pad">{group.lead}</p>}
          {group.items.map(item => <Item key={item.key} item={item} />)}
        </Card>
      ))}
      <p className="ko-subtle tax-note">{elster.footer}</p>
    </>
  );
}

async function copy(text: string, field: string) {
  try { await navigator.clipboard.writeText(text); toast(field + ': ' + text + ' kopiert.'); } catch { toast('Kopieren hat nicht geklappt. Bitte den Wert abtippen: ' + text, 'error'); }
}

function Item({ item }: { item: ElsterItem }) {
  const { entry, details = [] } = item, text = entry || (item.amount === null ? item.line ? 'selbst ausfüllen' : '' : euro(item.amount));
  const value = entry && /^-?[\d.]+(,\d+)?$/.test(entry) ? entry : null; // nur Zahlen lassen sich übertragen, nicht „leer lassen“
  return (
    <div className={['tax-elster-item', item.sum && 'tax-elster-sum', !value && !(item.amount !== null && !entry) && 'tax-elster-words'].filter(Boolean).join(' ')}>
      <div className="tax-elster-main">
        <span className="row-title">{item.field}</span>
        {item.line !== null && <span className="row-meta">Zeile {item.line}</span>}
        {item.hint && <span className="row-meta">{item.hint}</span>}
      </div>
      <div className="tax-elster-value">
        <strong className={value || !entry && item.amount !== null ? 'num' : 'tax-elster-text'}>{text}</strong>
        {value && <Button small aria-label={item.field + ' kopieren'} onClick={() => void copy(value, item.field)}>Kopieren</Button>}
      </div>
      {details.length > 0 && <details className="tax-details"><summary>{details.every(detail => detail.kind === 'booking') ? plural(details.length, 'Buchung', 'Buchungen') : 'So gerechnet'}</summary><ul className="tax-bookings">{details.map((detail, index) => <Detail key={index} detail={detail} />)}</ul></details>}
    </div>
  );
}

const Detail = ({ detail }: { detail: ElsterDetail }) => detail.kind === 'calc'
  ? <li><span>{detail.label}<small>{detail.calc}</small></span><span className="num">{euro(detail.amount)}</span></li>
  : <li><span>{detail.description}<small>{[date(detail.date), detail.category, detail.note].filter(Boolean).join(' · ')}</small></span><span className="num">{euro(detail.amount)}</span></li>;
