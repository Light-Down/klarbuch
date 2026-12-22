import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { Button, Card, Loaded, TextArea, TextField, useLeaveGuard } from '../../ui';
import type { SenderData } from './types';

const complete = (data: Partial<SenderData>): SenderData => ({ sender: data.sender ?? '', address: data.address ?? '', taxId: data.taxId ?? '', iban: data.iban ?? '', email: data.email ?? '' });

export default function Sender() {
  const query = useApi<Partial<SenderData>>('sender');
  return <Loaded query={query} lines={6}>{data => <SenderForm saved={complete(data)} />}</Loaded>;
}

function SenderForm({ saved }: { saved: SenderData }) {
  const [base, setBase] = useState(saved), [value, setValue] = useState(saved), dirty = JSON.stringify(value) !== JSON.stringify(base);
  const save = useAction((data: SenderData) => api('sender', { body: data }), { success: 'Absenderdaten gespeichert.', onDone: () => setBase(value) });
  const field = (key: keyof SenderData) => ({ value: value[key], onValue: (text: string) => setValue(now => ({ ...now, [key]: text })) });
  useLeaveGuard(dirty);
  return (
    <Card>
      <form className="form-grid" onSubmit={event => { event.preventDefault(); void save.run(value); }}>
        <TextField label="Name oder Unternehmensname" fieldClass="full" required maxLength={500} autoComplete="organization" {...field('sender')} />
        <TextArea label="Anschrift" fieldClass="full" required maxLength={500} rows={3} autoComplete="street-address" {...field('address')} />
        <TextField label="Steuernummer oder USt-IdNr." hint="Nicht die persönliche Steuer-Identifikationsnummer." required maxLength={100} {...field('taxId')} />
        <TextField label="IBAN" hint="Freiwillig" maxLength={50} autoComplete="off" {...field('iban')} />
        <TextField label="E-Mail" hint="Freiwillig" type="email" maxLength={150} autoComplete="email" {...field('email')} />
        <div className="actions full"><Button type="submit" kind="primary" busy={save.busy} disabled={!dirty}>Absenderdaten speichern</Button></div>
      </form>
    </Card>
  );
}
