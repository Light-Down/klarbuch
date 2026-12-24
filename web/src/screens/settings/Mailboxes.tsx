// Postfächer: Liste und Bearbeiten (settings?bereich=postfaecher&postfach=<id|neu>). Marken wählen eines davon aus.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { navigate } from '../../lib/router';
import { Button, Callout, Card, confirm, Empty, Link, Loaded, Select, TextField, toast, useLeaveGuard } from '../../ui';
import { MailboxState } from './Brands';
import { needsPassword, ownAccess } from './logic';
import type { AreaProps } from './screen';
import type { Brands, Mailbox, Mailboxes as MailboxList, Smtp } from './types';

const path = 'settings?bereich=postfaecher', brandPath = 'settings?bereich=marken&marke=';
const blank: Mailbox = { id: '', from: '', smtp: { host: '', port: 587, user: '' }, passwordConfigured: false, smtpStatus: null, brands: [] };

export default function Mailboxes({ query }: AreaProps) {
  const boxes = useApi<MailboxList>('local/mailboxes'), brands = useApi<Brands>('local/invoice-profiles'), chosen = query.get('postfach');
  return (
    <Loaded query={boxes} lines={4}>{({ mailboxes }) => {
      const current = mailboxes.find(item => item.id === chosen), box = chosen === 'neu' ? blank : current, own = brands.data?.profiles.filter(ownAccess) ?? [];
      if (box) return <MailboxForm key={chosen} saved={box} current={current} />;
      return (
        <div className="stack">
          {chosen && <Callout tone="warn"><p>Dieses Postfach gibt es nicht mehr.</p></Callout>}
          {mailboxes.length
            ? <Card flush>{mailboxes.map(item => (
              <Link key={item.id} to={path + '&postfach=' + encodeURIComponent(item.id)} className="row">
                <span className="row-main"><span className="row-title">{item.from}</span><span className="row-meta">{item.brands.length ? item.brands.map(brand => brand.name).join(', ') : 'Noch von keiner Marke genutzt'}</span></span>
                <span className="row-right"><MailboxState access={item} /></span>
              </Link>
            ))}</Card>
            : <Empty title="Noch kein Postfach angelegt"><p>Du brauchst die Adresse, den SMTP-Server deines Anbieters und das Passwort.</p><Link to={path + '&postfach=neu'} kind="primary">Postfach anlegen</Link></Empty>}
          {!!mailboxes.length && <div className="actions"><Link to={path + '&postfach=neu'} kind="secondary">Weiteres Postfach anlegen</Link></div>}
          {!!own.length && <Card flush title="Direkt in einer Marke eingerichtet">{own.map(item => (
            <Link key={item.id} to={brandPath + encodeURIComponent(item.id)} className="row">
              <span className="row-main"><span className="row-title">{item.from}</span><span className="row-meta">{item.name}</span></span>
              <span className="row-right"><MailboxState access={item} /></span>
            </Link>
          ))}</Card>}
        </div>
      );
    }}</Loaded>
  );
}

const editable = ({ from, smtp }: Mailbox) => JSON.stringify([from, smtp]);

function MailboxForm({ saved, current }: { saved: Mailbox; current: Mailbox | undefined }) {
  const [base, setBase] = useState(saved), [value, setValue] = useState(saved), [password, setPassword] = useState('');
  const smtp = (next: Partial<Smtp>) => setValue(now => ({ ...now, smtp: { ...now.smtp, ...next } }));
  const isNew = !base.id, dirty = editable(value) !== editable(base) || !!password, state = current ?? base, stale = needsPassword(base, value) && !password;
  useLeaveGuard(dirty);
  const verify = useAction((id: string) => api<{ message: string }>('local/mailboxes/' + encodeURIComponent(id) + '/verify', { body: {} }), { success: result => result.message });
  const save = useAction(() => api<{ mailbox: Mailbox }>('local/mailboxes', { body: { ...(base.id && { id: base.id }), from: value.from, smtp: value.smtp, password } }), {
    onDone: ({ mailbox }) => {
      setPassword(''); setBase(mailbox); setValue(mailbox);
      // Gleich anmelden: So fällt ein Tippfehler hier auf und nicht erst beim Verschicken.
      if (mailbox.passwordConfigured) void verify.run(mailbox.id); else toast('Postfach gespeichert. Zum Verschicken fehlt noch das Passwort.');
      if (isNew) void navigate(path + '&postfach=' + encodeURIComponent(mailbox.id), { replace: true, force: true });
    }
  });
  const remove = useAction(() => api('local/mailboxes/' + encodeURIComponent(base.id), { method: 'DELETE' }), { success: 'Postfach gelöscht.', onDone: () => void navigate(path, { replace: true, force: true }) });
  const askRemove = async () => { if (await confirm({ title: 'Postfach löschen?', text: 'Klarbuch vergisst Server und Passwort von ' + base.from + '. Bei deinem E-Mail-Anbieter ändert sich nichts.', action: 'Löschen', danger: true })) void remove.run(); };

  return (
    <form className="stack" onSubmit={event => { event.preventDefault(); void save.run(); }}>
      <div className="actions"><Link to={path} className="plain-link">Alle Postfächer</Link></div>
      <Card title={base.from || 'Neues Postfach'} action={!isNew && <MailboxState access={state} />}>
        {state.smtpStatus?.state === 'failed' && <Callout tone="bad"><p>{state.smtpStatus.error}</p></Callout>}
        <div className="form-grid">
          <TextField label="E-Mail-Adresse" fieldClass="full" type="email" required maxLength={250} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="info@deine-domain.de" value={value.from} onValue={from => setValue(now => ({ ...now, from }))} />
          <TextField label="SMTP-Server" required placeholder="smtp.dein-anbieter.de" hint="Steht bei deinem Anbieter unter „Postausgangsserver“." maxLength={250} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={value.smtp.host} onValue={host => smtp({ host })} />
          <Select label="Verschlüsselung" value={String(value.smtp.port)} onValue={port => smtp({ port: Number(port) })} options={[['587', 'STARTTLS, Port 587'], ['465', 'TLS, Port 465']]} />
          <TextField label="Login" hint="Leer heißt: die E-Mail-Adresse." maxLength={250} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={value.smtp.user} onValue={user => smtp({ user })} />
          <TextField label="Passwort oder App-Passwort" type="password" autoComplete="new-password" required={isNew || stale} placeholder={state.passwordConfigured ? 'Gespeichert, nur zum Ändern' : ''} value={password} onValue={setPassword}
            hint={stale ? 'Du hast Adresse, Server oder Login geändert. Bitte das Passwort neu eingeben.' : 'Liegt nur im geschützten Schlüsselspeicher. Klarbuch zeigt es nie an.'} />
        </div>
      </Card>
      {!isNew && <Card title="Marken">
        {state.brands.length
          ? <p>Darüber {state.brands.length > 1 ? 'senden' : 'sendet'}: {state.brands.map((brand, index) => <span key={brand.id}>{index > 0 && ', '}<Link to={brandPath + encodeURIComponent(brand.id)} className="plain-link">{brand.name}</Link></span>)}</p>
          : <><p>Noch sendet keine Marke darüber. Wähle das Postfach in der Marke unter „Senden über“ aus.</p><div className="actions"><Link to="settings?bereich=marken" kind="secondary" small>Zu den Marken</Link></div></>}
      </Card>}
      <div className="actions">
        <Button type="submit" kind="primary" busy={save.busy} disabled={!dirty || verify.busy}>Speichern und prüfen</Button>
        {!isNew && <Button busy={verify.busy} disabled={dirty || !state.passwordConfigured} onClick={() => void verify.run(base.id)}>{verify.busy ? 'Wird geprüft …' : 'Anmeldung prüfen'}</Button>}
        {!isNew && !state.brands.length && <Button kind="ghost" busy={remove.busy} onClick={() => void askRemove()}>Postfach löschen</Button>}
      </div>
      <p className="ko-muted">Beim Prüfen meldet sich Klarbuch nur an. Es wird keine E-Mail verschickt.</p>
    </form>
  );
}
