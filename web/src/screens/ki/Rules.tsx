// Gelernte Regeln: Was mehrmals gleich zugeordnet wurde, kann Klarbuch künftig selbst buchen.
import { api, useAction, useApi } from '../../api/client';
import { date, euro } from '../../lib/format';
import { Button, Card, confirm, Empty, Loaded } from '../../ui';
import type { Rule, Rules, RuleSuggestion } from './types';

const outcome = (rule: Rule) => rule.kind === 'private' ? 'privat (nicht buchen)' : [rule.category, (rule.share ?? 100) !== 100 && rule.share + ' % geschäftlich'].filter(Boolean).join(', ');
const named = (rule: Rule) => rule.description ? ' („' + rule.description + '“)' : '';
const change = (action: 'accept' | 'dismiss' | 'delete', rule: Rule) => api<{ applied?: number }>('local/assist/bank-rules', { body: { action, key: rule.key, direction: rule.direction ?? 'out' } });
const id = (rule: Rule) => rule.key + '|' + (rule.direction ?? 'out');

function Suggestion({ rule }: { rule: RuleSuggestion }) {
  const accept = useAction(() => change('accept', rule), { success: result => result.applied ? 'Regel angelegt. ' + (result.applied === 1 ? 'Ein offener Umsatz hat' : result.applied + ' offene Umsätze haben') + ' jetzt diesen Vorschlag.' : 'Regel angelegt.' });
  const dismiss = useAction(() => change('dismiss', rule), { success: 'Wird nicht mehr vorgeschlagen.' }), busy = accept.busy || dismiss.busy;
  return (
    <li className="ki-rule">
      <div><h3>{rule.label}</h3><p>{rule.count}-mal zugeordnet: {outcome(rule)}{named(rule)}</p><p className="ki-small">Zuletzt am {date(rule.last)}: {rule.amounts.map(euro).join(', ')}</p></div>
      <div className="actions"><Button kind="primary" small busy={accept.busy} disabled={busy} onClick={() => void accept.run()}>Regel anlegen</Button><Button small busy={dismiss.busy} disabled={busy} onClick={() => void dismiss.run()}>Nicht mehr fragen</Button></div>
    </li>
  );
}

function OwnRule({ rule }: { rule: Rule }) {
  const remove = useAction(() => change('delete', rule), { success: 'Regel gelöscht.' });
  const ask = async () => { if (await confirm({ title: 'Regel für „' + rule.label + '“ löschen?', text: 'Künftige Umsätze legt Klarbuch dir dann wieder zur Prüfung hin. Schon Gebuchtes bleibt, wie es ist.', action: 'Löschen', danger: true })) void remove.run(); };
  return (
    <li className="ki-rule">
      <div><h3>{rule.label}</h3><p>{rule.direction === 'in' ? 'Eingang' : 'Abbuchung'}: {outcome(rule)}{named(rule)}</p></div>
      <div className="actions"><Button small busy={remove.busy} aria-label={'Regel für ' + rule.label + ' löschen'} onClick={() => void ask()}>Löschen</Button></div>
    </li>
  );
}

export function RulesTab() {
  const rules = useApi<Rules>('local/assist/bank-rules');
  return (
    <Loaded query={rules}>{data => (
      <>
        <Card title="Vorschläge" flush={data.suggestions.length > 0}>
          {data.suggestions.length > 0 ? (
            <>
              <p className="ki-intro">Diese Umsätze hast du mehrmals gleich zugeordnet. Mit einer Regel bucht Klarbuch sie künftig selbst, ohne KI. Du siehst danach eine Notiz und kannst jeden Umsatz wieder öffnen.</p>
              <ul className="ki-notes">{data.suggestions.map(rule => <Suggestion key={id(rule)} rule={rule} />)}</ul>
            </>
          ) : <Empty title="Gerade kein Vorschlag"><p>Sobald du Umsätze eines Empfängers dreimal gleich zuordnest, schlägt Klarbuch hier eine Regel vor.</p></Empty>}
        </Card>
        {data.rules.length > 0 && <Card title={'Deine Regeln (' + data.rules.length + ')'} flush><ul className="ki-notes">{data.rules.map(rule => <OwnRule key={id(rule)} rule={rule} />)}</ul></Card>}
      </>
    )}</Loaded>
  );
}
