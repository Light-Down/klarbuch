import { useApi } from '../../api/client';
import { navigate } from '../../lib/router';
import { Button, PageHead, Segment } from '../../ui';
import type { ScreenProps } from '../index';
import { Spark } from './ask/AskButton';
import { openAsk } from './ask/store';
import './ki.css';
import { NotesTab } from './Notes';
import { RulesTab } from './Rules';
import { SettingsTab } from './Settings';
import type { Notes, Rules } from './types';
import { UsageTab } from './Usage';

type Tab = 'fragen' | 'regeln' | 'verbrauch' | 'einstellungen';
const tabs = { fragen: NotesTab, regeln: RulesTab, verbrauch: UsageTab, einstellungen: SettingsTab };

export default function Ki({ query }: ScreenProps) {
  const wanted = query.get('tab') ?? '', tab: Tab = wanted in tabs ? wanted as Tab : 'fragen', Content = tabs[tab];
  const open = useApi<Notes>('local/bank/notes').data?.open, suggestions = useApi<Rules>('local/assist/bank-rules').data?.suggestions.length;
  const name = (text: string, count: number | undefined) => count ? text + ' (' + count + ')' : text;
  return (
    <>
      <PageHead title="KI" lead="Was Klarbuch selbst erledigt hat, was unklar ist und was es kostet.">
        <Button kind="primary" onClick={openAsk}><span className="ki-spark"><Spark /></span>Frage stellen</Button>
      </PageHead>
      <div className="stack">
        <Segment<Tab> label="Bereich" value={tab} onValue={value => void navigate(value === 'fragen' ? 'ki' : 'ki?tab=' + value, { replace: true })}
          options={[['fragen', name('Rückfragen', open)], ['regeln', name('Regeln', suggestions)], ['verbrauch', 'Verbrauch'], ['einstellungen', 'Einstellungen']]} />
        <Content query={query} />
      </div>
    </>
  );
}
