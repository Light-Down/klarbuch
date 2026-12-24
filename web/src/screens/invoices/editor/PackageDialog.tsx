import { useState } from 'react';
import { api, useAction } from '../../../api/client';
import { euro } from '../../../lib/format';
import { Button, Dialog, MoneyField, Row, TextArea, TextField } from '../../../ui';
import type { Brand, Product } from './brands';

const empty = { name: '', description: '', price: null as number | null };

/** Leistungsvorlagen der Marke: antippen übernimmt sie, eigene lassen sich hier hinterlegen. */
export function PackageDialog({ brand, onPick, onClose }: { brand: Brand; onPick: (product: Product) => void; onClose: () => void }) {
  const [adding, setAdding] = useState(false), [fresh, setFresh] = useState(empty), { name, description, price } = fresh, set = (part: Partial<typeof empty>) => setFresh(old => ({ ...old, ...part }));
  const products = brand.products ?? [], ready = !!name.trim() && !!description.trim() && price !== null && price >= 0;
  const save = useAction(async () => {
    // Frisch lesen: Seit dem Öffnen kann die Marke in den Einstellungen geändert worden sein.
    const { profiles } = await api<{ profiles: Brand[] }>('local/invoice-profiles'), current = profiles.find(profile => profile.id === brand.id);
    if (!current) throw Error('Diese Marke gibt es nicht mehr.');
    const product: Product = { id: crypto.randomUUID(), name: name.trim(), description: description.trim(), unit: 'Paket', price: price ?? 0 };
    await api('local/invoice-profiles', { body: { ...current, products: [...current.products ?? [], product], password: '' } });
  }, { success: 'Eigenes Paket gespeichert.', onDone: () => { setAdding(false); setFresh(empty); } });
  return (
    <Dialog title={'Leistungen · ' + brand.name} onClose={onClose} busy={save.busy} dirty={!!(name || description || price)} onSubmit={() => { if (adding && ready) void save.run(); }}
      footer={adding ? <><Button onClick={() => setAdding(false)} disabled={save.busy}>Abbrechen</Button><Button kind="primary" type="submit" busy={save.busy} disabled={!ready}>Paket speichern</Button></> : <Button onClick={() => setAdding(true)}>Eigenes Paket hinterlegen</Button>}>
      {adding ? <>
        <TextField label="Paketname" maxLength={100} autoFocus value={name} onValue={value => set({ name: value })} />
        <TextArea label="Leistungsbeschreibung" rows={3} maxLength={300} placeholder="Leistung, Umfang und enthaltene Leistungen" value={description} onValue={value => set({ description: value })} />
        <MoneyField label="Preis" value={price} onValue={value => set({ price: value })} />
      </> : <>
        <p className="ko-muted">Tippe auf ein Paket: Beschreibung, Menge und Preis kommen in den Entwurf. Danach kannst du alles anpassen.</p>
        {products.length ? <div className="package-list">{products.map(product => <Row key={product.id} title={product.name} meta={product.description} right={<strong className="num">{euro(product.price)}</strong>} onClick={() => onPick(product)} />)}</div> : <p>Noch keine Pakete hinterlegt.</p>}
      </>}
    </Dialog>
  );
}
