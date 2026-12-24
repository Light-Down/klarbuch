import { useState } from 'react';
import { api, useAction } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { Callout, DateField, MoneyField, Select, TextArea, TextField } from '../../ui';
import { FormDialog } from '../entries/parts';
import type { Asset } from './types';

const methods = [
  ['pending', 'Noch steuerlich prüfen'],
  ['linear', 'Lineare Abschreibung'],
  ['immediate', 'Geprüfter Sofortabzug'],
] as const;
const within = (text: string, max: number) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= max;

/** Anlage erfassen oder, mit asset, korrigieren. entry: Ausgabe, die vorausgewählt sein soll. */
export function AssetDialog({
  asset,
  entry,
  linkable,
  onClose,
}: {
  asset?: Asset | undefined;
  entry?: Entry | undefined;
  linkable: Entry[];
  onClose: () => void;
}) {
  const [first] = useState(() => ({
    name: asset?.name ?? entry?.description ?? '',
    entryId: asset?.entry_id ?? entry?.id ?? '',
    date: asset?.date ?? entry?.date ?? today(),
    cost: (asset?.cost ?? entry?.amount ?? null) as number | null,
    percent: String(asset?.business_percent ?? 100),
    years: String(asset?.years ?? 7),
    method: (asset?.method ?? 'pending') as string,
    note: asset?.note ?? '',
    reason: '',
  }));
  const [form, setForm] = useState(first),
    set = (change: Partial<typeof first>) => setForm({ ...form, ...change });
  // Der Server verlangt beim Zuordnen genau Datum und Betrag der Buchung, deshalb sind die beiden Felder dann fest.
  const fixed = !asset && !!form.entryId;
  const choose = (id: string) => {
    const row = linkable.find(item => item.id === id);
    set(row ? { entryId: id, date: row.date, cost: row.amount, name: row.description } : { entryId: '' });
  };
  const percentOk = within(form.percent, 100),
    yearsOk = within(form.years, 30),
    dateOk = !!form.date && form.date <= today();
  const valid = !!form.name.trim() && dateOk && !!form.cost && form.cost > 0 && percentOk && yearsOk && (!asset || !!form.reason.trim());
  const save = useAction(
    () =>
      api('assets', {
        body: {
          ...(asset && { id: asset.id, version: asset.version }),
          name: form.name.trim(),
          date: form.date,
          cost: form.cost,
          business_percent: Number(form.percent),
          years: Number(form.years),
          method: form.method,
          note: form.note,
          entry_id: form.entryId,
          reason: form.reason.trim(),
        },
      }),
    { success: asset ? 'Anlage korrigiert.' : 'Anlage und Anschaffung gespeichert.', onDone: onClose },
  );
  return (
    <FormDialog
      title={asset ? 'Anlage korrigieren' : 'Neue Anlage'}
      action="Anlage speichern"
      onClose={onClose}
      busy={save.busy}
      dirty={JSON.stringify(form) !== JSON.stringify(first)}
      valid={valid}
      onSubmit={save.run}
    >
      {!asset && (
        <Select
          label="Schon als Ausgabe gebucht?"
          value={form.entryId}
          onValue={choose}
          options={[
            ['', 'Nein, neue Ausgabe anlegen'],
            ...linkable.map(row => [row.id, row.description + ' · ' + euro(row.amount) + ' · ' + date(row.date)] as const),
          ]}
          hint={
            fixed
              ? 'Datum und Kosten kommen aus der Buchung. Die Buchung wird als Anschaffung markiert.'
              : 'Wähle die Ausgabe aus, damit der Kauf nicht doppelt zählt.'
          }
        />
      )}
      <TextField
        label="Bezeichnung"
        maxLength={150}
        placeholder="z. B. Kamera Canon R6"
        value={form.name}
        onValue={name => set({ name })}
      />
      <div className="form-grid">
        <DateField
          label="Kaufdatum"
          max={today()}
          disabled={fixed}
          value={form.date}
          onValue={value => set({ date: value })}
          error={form.date && !dateOk ? 'Das Datum liegt in der Zukunft.' : null}
        />
        <MoneyField label="Anschaffungskosten inkl. USt" disabled={fixed} value={form.cost} onValue={cost => set({ cost })} />
        <TextField
          label="Betrieblicher Anteil in %"
          inputMode="numeric"
          maxLength={3}
          value={form.percent}
          onValue={percent => set({ percent })}
          error={percentOk ? null : 'Bitte 1 bis 100 eingeben.'}
        />
        <TextField
          label="Nutzungsdauer in Jahren"
          inputMode="numeric"
          maxLength={2}
          value={form.years}
          onValue={years => set({ years })}
          error={yearsOk ? null : 'Bitte 1 bis 30 eingeben.'}
        />
        <Select fieldClass="full" label="Behandlung" value={form.method} onValue={method => set({ method })} options={methods} />
        <TextArea fieldClass="full" label="Notiz" rows={2} maxLength={1000} value={form.note} onValue={note => set({ note })} />
        {asset && (
          <TextField
            fieldClass="full"
            label="Grund der Korrektur"
            hint="Steht danach in der Historie."
            maxLength={500}
            value={form.reason}
            onValue={reason => set({ reason })}
          />
        )}
      </div>
      <Callout>
        <p>
          Methode und Nutzungsdauer sind keine automatische steuerliche Einstufung. Neue Anlagen starten als „Noch prüfen“. Einen Beleg
          fügst du der zugehörigen Buchung hinzu.
        </p>
      </Callout>
    </FormDialog>
  );
}

export function ArchiveDialog({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const archive = useAction(() => api('assets/' + encodeURIComponent(asset.id), { method: 'DELETE', body: { reason: reason.trim() } }), {
    success: 'Anlage archiviert.',
    onDone: onClose,
  });
  return (
    <FormDialog
      title="Anlage archivieren?"
      action="Archivieren"
      danger
      onClose={onClose}
      busy={archive.busy}
      dirty={!!reason}
      valid={!!reason.trim()}
      onSubmit={archive.run}
    >
      <p>
        <strong>{asset.name}</strong>
      </p>
      <p>
        Die Anlage wird aus der aktiven Abschreibungsplanung entfernt. Die Anschaffungsbuchung und bisherige Stände bleiben erhalten. Das
        ist kein automatischer Verkauf oder steuerlicher Anlagenabgang.
      </p>
      <TextField label="Grund" maxLength={500} value={reason} onValue={setReason} />
    </FormDialog>
  );
}
