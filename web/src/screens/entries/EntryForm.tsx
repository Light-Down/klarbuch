// Neue Buchung oder Korrektur einer Buchung, mit Beleg und Vorschlag für die Kategorie.
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, useAction, useRead } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { Button, Callout, Checkbox, DateField, FileButton, MoneyField, Segment, Select, TextArea, TextField, toast } from '../../ui';
import { categoriesOf, countsAsTurnover, receiptProblem } from './list';
import { FormDialog } from './parts';

interface Suggestion {
  category: string;
  classification?: Entry['classification'];
  source: 'ki' | 'verlauf';
  reason?: string;
}
interface Fields {
  type: Entry['type'];
  date: string;
  description: string;
  amount: number | null;
  category: string;
  classification: Entry['classification'];
  turnover: boolean;
  note: string;
  reason: string;
  file: File | null;
}

const classifications = [
  ['operating', 'Betrieblich'],
  ['asset', 'Anschaffung / Anlagenverkauf'],
  ['private', 'Privat / Einlage / Entnahme'],
] as const;
const usualCategory = (type: Entry['type']) => (type === 'income' ? 'Dienstleistungen' : 'Sonstiges');
const fresh = (type: Entry['type']): Fields => ({
  type,
  date: today(),
  description: '',
  amount: null,
  category: usualCategory(type),
  classification: 'operating',
  turnover: type === 'income',
  note: '',
  reason: '',
  file: null,
});
const existing = (entry: Entry): Fields => ({
  type: entry.type,
  date: entry.date,
  description: entry.description,
  amount: entry.amount,
  category: entry.category,
  classification: entry.classification,
  turnover: countsAsTurnover(entry),
  note: entry.note,
  reason: '',
  file: null,
});

/** locked: Die Buchung gehört zu einer Rechnung. Datum, Betrag und Zuordnung bleiben dann, wie sie sind. */
export function EntryForm({
  entry,
  type = 'expense',
  locked = false,
  onClose,
  onSaved,
}: {
  entry?: Entry | undefined;
  type?: Entry['type'];
  locked?: boolean;
  onClose: () => void;
  onSaved: (entry: Entry) => void;
}) {
  const [start, setStart] = useState(() => (entry ? existing(entry) : fresh(type))),
    [fields, setFields] = useState(start);
  // Die Fassung vom Öffnen: Hat inzwischen ein anderes Fenster gespeichert, darf dieses hier nichts unbemerkt überschreiben.
  const [version, setVersion] = useState(entry?.version);
  const [checked, setChecked] = useState(false),
    [fileError, setFileError] = useState<string | null>(null),
    [hint, setHint] = useState('');
  const chosen = useRef({ category: false, classification: false }),
    amount = useRef<number | null>(null);
  const entries = useRead('entries').data ?? [],
    known = categoriesOf(entries),
    categories = known.includes(fields.category) ? known : [...known, fields.category];
  const names = useRef(categories);
  names.current = categories;
  amount.current = fields.amount;
  const change = (next: Partial<Fields>) => setFields(old => ({ ...old, ...next }));
  const save = useAction((form: FormData) => api<Entry>('entries', { body: form }), {
    success: entry ? 'Korrektur gespeichert.' : 'Buchung gespeichert.',
    onDone: onSaved,
    // Bei 409 erklärt der Hinweis im Dialog, was los ist. „Bitte neu laden“ würde die Eingaben kosten.
    onError: error => error instanceof ApiError && error.status === 409,
  });

  const changed = entry && entry.version !== version && !save.busy ? entry : null,
    lost = save.error instanceof ApiError && !save.error.status;
  // Ging nur die Antwort verloren, ist die „andere“ Fassung die eigene.
  const same = (one: Fields, two: Fields) =>
    (['type', 'date', 'amount', 'category', 'classification', 'turnover', 'note'] as const).every(name => one[name] === two[name]) &&
    one.description.trim() === two.description.trim();
  const arrived =
      lost &&
      changed &&
      changed.version === version! + 1 &&
      same(existing(changed), fields) &&
      (!fields.file || changed.file_name === fields.file.name)
        ? changed
        : null,
    newer = arrived ? null : changed;
  useEffect(() => {
    if (arrived) {
      toast('Korrektur ist trotz der Unterbrechung angekommen.');
      onSaved(arrived);
    }
  }, [arrived]);
  const notice = useRef<HTMLDivElement>(null),
    problem = !!newer || !!save.error;
  useEffect(() => {
    if (problem) {
      notice.current?.scrollIntoView({ block: 'nearest' });
      notice.current?.focus({ preventScroll: true });
    }
  }, [problem, !!newer]);
  const takeOver = (next: Entry) => {
    const now = existing(next);
    setStart(now);
    setFields(now);
    setVersion(next.version);
    setChecked(false);
    save.reset();
  };

  // Vorschlag für die Kategorie, nur bei neuen Buchungen und solange niemand selbst gewählt hat.
  const text = fields.description.trim();
  useEffect(() => {
    if (entry || chosen.current.category || text.length < 3) return;
    let current = true;
    const timer = setTimeout(() => {
      api<{ suggestion: Suggestion | null }>('local/assist/category', {
        body: {
          type: fields.type,
          description: text,
          amount: amount.current === null ? null : amount.current / 100,
          categories: names.current,
        },
      })
        .then(({ suggestion }) => {
          if (!current || chosen.current.category) return;
          if (!suggestion || !names.current.includes(suggestion.category)) {
            setHint('');
            return;
          }
          setFields(old => {
            const own = suggestion.source === 'verlauf' && !chosen.current.classification && suggestion.classification,
              classification = own || old.classification;
            return {
              ...old,
              category: suggestion.category,
              classification,
              ...(classification !== old.classification && { turnover: old.type === 'income' && classification === 'operating' }),
            };
          });
          setHint(
            'Vorschlag ' +
              (suggestion.source === 'ki' ? 'von Claude' : 'aus deinen Buchungen') +
              (suggestion.reason ? ': ' + suggestion.reason : ''),
          );
        })
        .catch(() => {
          if (current) setHint('');
        }); // Nur eine Hilfe: Ohne Vorschlag wählt man selbst.
    }, 700);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [entry, text, fields.type]);

  const setType = (next: Entry['type']) =>
    change({
      type: next,
      turnover: next === 'income' && fields.classification === 'operating',
      ...(!entry && !chosen.current.category && { category: usualCategory(next) }),
    });
  const pick = ([file]: File[]) => {
    if (!file) return;
    const problem = receiptProblem(file);
    setFileError(problem);
    if (!problem) change({ file, ...(entry && !fields.reason && { reason: entry.file_name ? 'Beleg ersetzt' : 'Beleg ergänzt' }) });
  };
  const problems = {
    date: !fields.date
      ? 'Bitte das Zahlungsdatum angeben.'
      : fields.date > today()
        ? 'Das Datum darf nicht in der Zukunft liegen.'
        : fields.date < '2020-01-01'
          ? 'Bitte ein Datum ab 2020 angeben.'
          : null,
    description: text ? null : 'Bitte kurz beschreiben, worum es geht.',
    amount: fields.amount !== null && fields.amount > 0 && fields.amount <= 999999900 ? null : 'Bitte einen Betrag über 0 € eingeben.',
    reason: !entry || fields.reason.trim() ? null : 'Bitte einen Grund für die Korrektur angeben.',
  };
  const submit = () => {
    setChecked(true);
    if (Object.values(problems).some(Boolean) || fields.amount === null) return;
    const { file, ...rest } = fields,
      form = new FormData();
    const values = {
      ...rest,
      description: text,
      amount: (fields.amount / 100).toFixed(2),
      turnover: fields.turnover ? '1' : '0',
      reason: fields.reason.trim(),
      ...(entry && { id: entry.id, version: String(version) }),
    };
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    if (file) form.set('file', file);
    void save.run(form);
  };
  const shown = (problem: string | null) => (checked ? problem : null),
    attached = fields.file?.name ?? entry?.file_name;

  return (
    <FormDialog
      title={entry ? 'Buchung bearbeiten' : 'Neue Buchung'}
      action={entry ? 'Korrektur speichern' : 'Buchung speichern'}
      onClose={onClose}
      onSubmit={submit}
      busy={save.busy}
      valid={!newer}
      dirty={JSON.stringify({ ...fields, file: null }) !== JSON.stringify({ ...start, file: null }) || !!fields.file}
    >
      {newer ? (
        <div role="alert" ref={notice} tabIndex={-1}>
          <Callout tone="warn">
            <strong>Diese Buchung wurde inzwischen an anderer Stelle geändert.</strong>
            <p>
              Dort steht jetzt: {newer.description}, {euro(newer.amount)}, {date(newer.date)}, {newer.category}. Es wurde noch nichts
              überschrieben.
            </p>
            <div className="actions">
              <Button small onClick={() => takeOver(newer)}>
                Neuen Stand laden
              </Button>
              <Button
                small
                kind="ghost"
                onClick={() => {
                  setVersion(newer.version);
                  save.reset();
                }}
              >
                Meine Fassung behalten
              </Button>
            </div>
          </Callout>
        </div>
      ) : (
        save.error && (
          <div role="alert" ref={notice} tabIndex={-1}>
            <Callout tone="bad">
              <p>{save.error.message}</p>
            </Callout>
          </div>
        )
      )}
      {locked && (
        <Callout>
          <p>Diese Buchung gehört zu einer Rechnung. Datum, Betrag und Zuordnung bleiben deshalb, wie sie sind.</p>
        </Callout>
      )}
      {!locked && (
        <Segment
          label="Art"
          value={fields.type}
          onValue={setType}
          options={[
            ['income', 'Einnahme'],
            ['expense', 'Ausgabe'],
          ]}
        />
      )}
      <div className="form-grid">
        <TextField
          fieldClass="full"
          label="Beschreibung"
          placeholder={fields.type === 'income' ? 'z. B. Fotoshooting im Park' : 'z. B. Speicherkarte'}
          maxLength={150}
          value={fields.description}
          onValue={description => change({ description })}
          error={shown(problems.description)}
        />
        <MoneyField
          label="Betrag"
          value={fields.amount}
          onValue={next => change({ amount: next })}
          disabled={locked}
          {...(checked && problems.amount && { error: problems.amount })}
        />
        <DateField
          label="Zahlungsdatum"
          max={today()}
          value={fields.date}
          onValue={day => change({ date: day })}
          disabled={locked}
          error={shown(problems.date)}
        />
        <Select
          label="Kategorie"
          value={fields.category}
          options={categories.map(name => [name, name] as const)}
          hint={hint && <span aria-live="polite">{hint}</span>}
          onValue={category => {
            chosen.current.category = true;
            setHint('');
            change({ category });
          }}
        />
        <Select
          label="Zuordnung"
          value={fields.classification}
          options={classifications}
          disabled={locked}
          onValue={value => {
            const classification = value as Entry['classification'];
            chosen.current.classification = true;
            change({ classification, turnover: fields.type === 'income' && classification === 'operating' });
          }}
        />
        <div className="full">
          <Checkbox checked={fields.turnover} disabled={locked} onValue={turnover => change({ turnover })}>
            Zum Umsatz als Kleinunternehmer zählen (§ 19 UStG)
          </Checkbox>
        </div>
        <div className="full ko-field" role="group" aria-label="Beleg">
          <span className="ko-field__label">Beleg (optional)</span>
          {attached && (
            <span className="entry-file">
              <span>{attached}</span>
              {fields.file && (
                <Button kind="ghost" small onClick={() => change({ file: null })}>
                  Entfernen
                </Button>
              )}
            </span>
          )}
          <div className="actions">
            <FileButton small accept=".pdf,.jpg,.jpeg,.png,.xml" onFiles={pick}>
              {attached ? 'Andere Datei wählen' : 'Datei wählen'}
            </FileButton>
            <span className="entry-camera">
              <FileButton small capture accept="image/jpeg,image/png" onFiles={pick}>
                Foto machen
              </FileButton>
            </span>
          </div>
          {fileError ? (
            <span className="ko-field__error" role="alert">
              {fileError}
            </span>
          ) : (
            <span className="ko-field__hint">PDF, JPG, PNG oder XML, höchstens 10 MB</span>
          )}
        </div>
        <TextArea
          fieldClass="full"
          label="Notiz (optional)"
          rows={2}
          maxLength={1000}
          placeholder="Was möchtest du später noch wissen?"
          value={fields.note}
          onValue={note => change({ note })}
        />
        {entry && (
          <TextField
            fieldClass="full"
            label="Grund der Korrektur"
            hint="Die alte Fassung bleibt in der Historie."
            placeholder="z. B. Betrag laut Beleg berichtigt"
            maxLength={500}
            value={fields.reason}
            onValue={reason => change({ reason })}
            error={shown(problems.reason)}
          />
        )}
      </div>
    </FormDialog>
  );
}
