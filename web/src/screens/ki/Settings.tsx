// Schlüssel, Modell, automatisches Buchen und die günstige Vorstufe. Gespeicherte Schlüssel zeigt Klarbuch nie an.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date } from '../../lib/format';
import { Button, Card, Loaded, Select, Status, TextField, Toggle, useLeaveGuard } from '../../ui';
import { count, percent, usd } from './numbers';
import type { AiSettings, Notes, Stage, StageMode } from './types';

function ClaudeForm({ data }: { data: AiSettings }) {
  const [key, setKey] = useState(''), [chosen, setModel] = useState<string | null>(null), model = chosen ?? data.model;
  const [missing, setMissing] = useState(false);
  useLeaveGuard(!!key.trim() || model !== data.model);
  const save = useAction(() => api('local/receipt-ai/settings', { body: { model, ...(key.trim() && { apiKey: key.trim() }) } }), { success: 'KI-Einstellungen gespeichert.', onDone: () => { setKey(''); setModel(null); } });
  const submit = () => { const empty = !data.configured && !key.trim(); setMissing(empty); if (!empty) void save.run(); };
  return (
    <Card title="Claude" action={data.configured ? <Status tone="ok">Schlüssel {data.keySource === 'Umgebung' ? 'aus der Umgebung' : 'gespeichert'}</Status> : <Status tone="warn">Schlüssel fehlt</Status>}>
      <form className="ki-form" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
        {!data.configured && <p>Klarbuch liest damit Belege aus, ordnet Umsätze zu und beantwortet Fragen. Du brauchst einen API-Schlüssel aus der <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>.</p>}
        <TextField label="API-Schlüssel" type="password" autoComplete="off" spellCheck={false} placeholder={data.configured ? 'Nur ausfüllen, um ihn zu ersetzen' : 'sk-ant-…'} value={key} onValue={value => { setKey(value); setMissing(false); }}
          error={missing ? 'Bitte den Schlüssel eintragen.' : null} hint="Bleibt auf dem Klarbuch-Rechner und wird nie wieder angezeigt." />
        <Select label="Modell für Belege und Fragen" value={model} onValue={setModel} options={Object.entries(data.models)} />
        <p className="ki-small">Belege und Fragen mit den nötigen Daten gehen zum Auslesen an Anthropic.</p>
        <div className="actions"><Button kind="primary" type="submit" busy={save.busy} disabled={!key.trim() && model === data.model && data.configured}>Speichern</Button></div>
      </form>
    </Card>
  );
}

function AutoBook({ data }: { data: Notes }) {
  const save = useAction((autoBook: boolean) => api('local/bank/settings', { body: { autoBook } }).then(() => autoBook), { success: on => on ? 'Eindeutige Zahlungen werden automatisch gebucht.' : 'Automatisches Buchen ist aus.' });
  const [wanted, setWanted] = useState(data.autoBook);
  return (
    <Card title="Automatisch buchen">
      <div className="ki-form">
        <Toggle checked={save.busy ? wanted : data.autoBook} disabled={save.busy} onValue={on => { setWanted(on); void save.run(on); }}>Eindeutige Rechnungszahlungen automatisch buchen</Toggle>
        <p>{data.autoBook ? 'Passt ein Eingang eindeutig zu einer offenen Rechnung (Betrag stimmt genau, dazu Name oder Rechnungsnummer), bucht Klarbuch ihn selbst und schreibt es unter Rückfragen auf.' : 'Klarbuch schlägt bei Rechnungszahlungen nur vor, du bestätigst sie selbst.'} Alles Unklare liegt unter Bankkonto zur Bestätigung.</p>
      </div>
    </Card>
  );
}

const modes: Record<StageMode, string> = { aus: 'Aus', vergleich: 'Vergleich (Haiku entscheidet, beide werden verglichen)', an: 'An (Haiku nur bei Unsicherheit)' };
const states: Record<StageMode, string> = { aus: 'Aus', vergleich: 'Vergleich läuft', an: 'An' };

function StageForm({ data }: { data: Stage }) {
  const [mode, setMode] = useState(data.mode), [model, setModel] = useState(data.model), [key, setKey] = useState(''), [threshold, setThreshold] = useState(String(data.threshold));
  const limit = /^\d{2}$/.test(threshold.trim()) ? Number(threshold) : 0, valid = limit >= 50 && limit <= 99, stats = data.stats;
  useLeaveGuard(!!key.trim() || mode !== data.mode || model.trim() !== data.model || threshold.trim() !== String(data.threshold));
  const save = useAction(() => api('local/ai/vorstufe', { body: { mode, model, threshold: limit, ...(key.trim() && { apiKey: key.trim() }) } }), { success: 'Vorstufe gespeichert.', onDone: () => { setKey(''); if (!model.trim()) setModel('typesafe/jev-1.14'); } });
  return (
    <Card title={'Günstige Vorstufe (' + data.name + ')'} action={<Status tone={data.mode === 'aus' ? 'neutral' : 'ai'}>{states[data.mode]}</Status>}>
      <form className="ki-form" onSubmit={event => { event.preventDefault(); if (valid) void save.run(); }}>
        <p>Prüft Mails vor Claude: Ist das überhaupt ein Beleg? Das spart Kosten beim Mail-Abruf.</p>
        <Select label="Modus" value={mode} onValue={value => setMode(value as StageMode)} options={data.modes.map(value => [value, modes[value]] as const)} />
        <TextField label="OpenRouter-Schlüssel" type="password" autoComplete="off" spellCheck={false} placeholder={data.hasKey ? 'Gespeichert, nur zum Ersetzen ausfüllen' : 'Noch keiner'} value={key} onValue={setKey}
          {...(mode !== 'aus' && !data.hasKey && !key.trim() && { hint: 'Ohne Schlüssel bleibt die Vorstufe untätig.' })} />
        <div className="form-grid">
          <TextField label="OpenRouter-Modell" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="typesafe/jev-1.14" value={model} onValue={setModel} />
          <TextField label="Sicher ab (Prozent)" inputMode="numeric" autoComplete="off" value={threshold} onValue={setThreshold} error={valid ? null : 'Bitte 50 bis 99 eintragen.'} />
        </div>
        <div className="actions"><Button kind="primary" type="submit" busy={save.busy} disabled={!valid}>Speichern</Button></div>
      </form>
      <div className="ki-stage-stats">
        {stats.calls ? (
          <dl className="ki-pairs">
            <div><dt>Anfragen{stats.since && ' seit ' + date(stats.since)}</dt><dd>{count(stats.calls)}</dd></div>
            <div><dt>Allein entschieden</dt><dd>{count(stats.sure)}</dd></div>
            {stats.compared > 0 && <div><dt>Gleich wie Haiku</dt><dd>{percent(stats.agreed / stats.compared)} von {count(stats.compared)}</dd></div>}
            {stats.sureCompared > 0 && <div><dt>Davon über der Schwelle</dt><dd>{percent(stats.sureAgreed / stats.sureCompared)} von {count(stats.sureCompared)}, {stats.sureMissed ? count(stats.sureMissed) + (stats.sureMissed === 1 ? ' Beleg' : ' Belege') + ' übersehen' : 'kein Beleg übersehen'}</dd></div>}
            {stats.rules > 0 && <div><dt>Bekannte Absender ohne KI</dt><dd>{count(stats.rules)}, {percent(stats.rulesAgreed / stats.rules)} wie Haiku</dd></div>}
            {stats.errors > 0 && <div><dt>Fehler</dt><dd>{count(stats.errors)}</dd></div>}
            <div><dt>Kosten</dt><dd>{usd(stats.usd)}</dd></div>
          </dl>
        ) : <p>Noch keine Anfragen.</p>}
        <p className="ki-small">{data.name} bekommt über OpenRouter (nur Anbieter ohne Speicherung) Absender, Betreff und Text der Mail, bei Bedarf den Text des PDF-Anhangs, dazu deine Regeln und ein paar geklärte Beispiele.</p>
      </div>
    </Card>
  );
}

export function SettingsTab() {
  const claude = useApi<AiSettings>('local/receipt-ai/settings'), notes = useApi<Notes>('local/bank/notes'), stage = useApi<Stage>('local/ai/vorstufe');
  return (
    <div className="two-columns">
      <div className="stack">
        <Loaded query={claude}>{data => <ClaudeForm data={data} />}</Loaded>
        <Loaded query={notes}>{data => <AutoBook data={data} />}</Loaded>
      </div>
      <Loaded query={stage}>{data => <StageForm data={data} />}</Loaded>
    </div>
  );
}
