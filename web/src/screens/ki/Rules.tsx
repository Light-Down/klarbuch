// Gelernte Regeln: Was mehrmals gleich zugeordnet wurde, kann Klarbuch künftig selbst buchen.
import type { ReactNode } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, euro } from '../../lib/format';
import { Button, Card, confirm, Empty, Loaded } from '../../ui';
import type { Rule, Rules, RuleSuggestion } from './types';

const id = ({ key, direction = 'out' }: Rule) => key + '|' + direction;
const change = (action: 'accept' | 'dismiss' | 'delete', { key, direction = 'out' }: Rule) =>
  api<{ applied?: number }>('local/assist/bank-rules', { body: { action, key, direction } });
const applied = (count: number) => (count === 1 ? 'Ein offener Umsatz hat' : count + ' offene Umsätze haben') + ' jetzt diesen Vorschlag.';

function RuleItem({ rule, lead, note, children }: { rule: Rule; lead: string; note?: string; children: ReactNode }) {
  const share = rule.share ?? 100, booked = [rule.category, share !== 100 && share + ' % geschäftlich'].filter(Boolean).join(', ');
  const text = lead + ': ' + (rule.kind === 'private' ? 'privat (nicht buchen)' : booked) + (rule.description ? ' („' + rule.description + '“)' : '');
  return (
    <li className="ki-rule">
      <div><h3>{rule.label}</h3><p>{text}</p>{note && <p className="ki-small">{note}</p>}</div>
      <div className="actions">{children}</div>
    </li>
  );
}

function Suggestion({ rule }: { rule: RuleSuggestion }) {
  const accept = useAction(() => change('accept', rule), { success: result => 'Regel angelegt.' + (result.applied ? ' ' + applied(result.applied) : '') });
  const dismiss = useAction(() => change('dismiss', rule), { success: 'Wird nicht mehr vorgeschlagen.' }), disabled = accept.busy || dismiss.busy;
  return (
    <RuleItem rule={rule} lead={rule.count + '-mal zugeordnet'} note={'Zuletzt am ' + date(rule.last) + ': ' + rule.amounts.map(euro).join(', ')}>
      <Button kind="primary" small busy={accept.busy} disabled={disabled} onClick={() => void accept.run()}>Regel anlegen</Button>
      <Button small busy={dismiss.busy} disabled={disabled} onClick={() => void dismiss.run()}>Nicht mehr fragen</Button>
    </RuleItem>
  );
}

function OwnRule({ rule }: { rule: Rule }) {
  const remove = useAction(() => change('delete', rule), { success: 'Regel gelöscht.' });
  const text = 'Künftige Umsätze legt Klarbuch dir dann wieder zur Prüfung hin. Schon Gebuchtes bleibt, wie es ist.';
  const ask = async () => { if (await confirm({ title: 'Regel für „' + rule.label + '“ löschen?', text, action: 'Löschen', danger: true })) void remove.run(); };
  return (
    <RuleItem rule={rule} lead={rule.direction === 'in' ? 'Eingang' : 'Abbuchung'}>
      <Button small busy={remove.busy} aria-label={'Regel für ' + rule.label + ' löschen'} onClick={() => void ask()}>Löschen</Button>
    </RuleItem>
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
