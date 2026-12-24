// Marken: Liste und Bearbeiten (settings?bereich=marken&marke=<id|neu>).
import { useState, type ReactNode } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { navigate } from '../../lib/router';
import { Button, Callout, Card, Empty, Field, FileButton, Link, Loaded, Segment, Select, Status, TextArea, TextField, toast, useLeaveGuard } from '../../ui';
import { needsPassword, newBrand, renameTemplates } from './logic';
import { readLogo } from './logo';
import type { AreaProps } from './screen';
import type { Brand, Brands as BrandList, Mailboxes, TemplateKind } from './types';

const path = 'settings?bereich=marken', designs = [['classic', 'Klassisch'], ['matchmaker-v1', 'Matchmaker: Weiß, Anthrazit und Akzent'], ['true-love-v1', 'True Love: Editorial'], ['olenberg-media-v1', 'Olenberg Media: Weiß und Orange, mit QR-Code']] as const;

export function MailboxState({ access }: { access: Pick<Brand, 'smtp' | 'smtpStatus' | 'passwordConfigured'> }) {
  if (access.smtpStatus?.state === 'failed') return <Status tone="bad">Postfach prüfen</Status>;
  if (access.smtpStatus?.state === 'verified' && access.passwordConfigured) return <Status tone="ok">Postfach geprüft</Status>;
  return access.passwordConfigured ? <Status tone="info">Passwort gespeichert</Status> : <Status tone="warn">{access.smtp.host ? 'Passwort fehlt' : 'Postfach fehlt'}</Status>;
}

export default function Brands({ query }: AreaProps) {
  const brands = useApi<BrandList>('local/invoice-profiles'), chosen = query.get('marke');
  return (
    <Loaded query={brands} lines={6}>{data => {
      const brand = chosen === 'neu' ? newBrand(data.sender.email ?? '') : data.profiles.find(item => item.id === chosen);
      if (brand) return <BrandForm key={chosen} saved={brand} current={data.profiles.find(item => item.id === chosen)} archiveBcc={data.archiveBcc} />;
      return (
        <div className="stack">
          {chosen && <Callout tone="warn"><p>Diese Marke gibt es nicht mehr.</p></Callout>}
          {!data.profiles.length
            ? <Empty title="Noch keine Marke"><p>Lege eine an, um Rechnungen mit Logo zu gestalten und per E-Mail zu verschicken.</p><Link to={path + '&marke=neu'} kind="primary">Marke anlegen</Link></Empty>
            : <><Card flush>{data.profiles.map(item => (
              <Link key={item.id} to={path + '&marke=' + encodeURIComponent(item.id)} className="row">
                <span className="brand-dot" style={{ background: item.color }} aria-hidden="true" />
                <span className="row-main"><span className="row-title">{item.name}</span><span className="row-meta">{item.from}</span></span>
                <span className="row-right"><MailboxState access={item} /></span>
              </Link>
            ))}</Card><div className="actions"><Link to={path + '&marke=neu'} kind="secondary">Weitere Marke anlegen</Link></div></>}
        </div>
      );
    }}</Loaded>
  );
}

const editable = ({ passwordConfigured, smtpStatus, products, ...rest }: Brand) => JSON.stringify(rest);
const Fold = ({ title, children, open }: { title: ReactNode; children: ReactNode; open?: boolean }) => <details className="fold" open={open}><summary>{title}</summary><div>{children}</div></details>;

function BrandForm({ saved, current, archiveBcc }: { saved: Brand; current: Brand | undefined; archiveBcc: string }) {
  const [base, setBase] = useState(saved), [value, setValue] = useState(saved), [password, setPassword] = useState(''), [kind, setKind] = useState<TemplateKind>('standard'), [logoBusy, setLogoBusy] = useState(false);
  const change = (next: Partial<Brand>) => setValue(now => ({ ...now, ...next })), smtp = (next: Partial<Brand['smtp']>) => setValue(now => ({ ...now, smtp: { ...now.smtp, ...next } }));
  const dirty = editable(value) !== editable(base) || !!password, isNew = !base.id, state = current ?? base;
  useLeaveGuard(dirty);
  const boxes = useApi<Mailboxes>('local/mailboxes').data?.mailboxes ?? [], box = value.mailboxId ? boxes.find(item => item.id === value.mailboxId) : undefined;
  // Beim Wechsel zurück zum eigenen Zugang gilt wieder, was vorher in der Marke stand.
  const chooseBox = (id: string) => { const next = boxes.find(item => item.id === id); setPassword(''); change(next ? { mailboxId: next.id, from: next.from, smtp: next.smtp } : { mailboxId: '', ...(base.mailboxId ? { smtp: { host: '', port: 587, user: '' } } : { from: base.from, smtp: base.smtp }) }); };
  const save = useAction(() => {
    const { passwordConfigured, smtpStatus, id, ...fields } = value;
    return api<{ profile: Brand; passwordConfigured: boolean }>('local/invoice-profiles', { body: { ...fields, ...(id && { id }), products: current?.products ?? [], password } });
  }, {
    success: 'Marke gespeichert.',
    onDone: ({ profile, passwordConfigured }) => {
      const next = { ...profile, passwordConfigured, smtpStatus: null };
      setPassword(''); setBase(next); setValue(next);
      if (isNew) void navigate(path + '&marke=' + encodeURIComponent(profile.id), { replace: true, force: true });
    }
  });
  const verify = useAction(() => api<{ message: string }>('local/invoice-profiles/' + encodeURIComponent(base.id) + '/verify', { body: {} }), { success: result => result.message });
  const pickLogo = async (file: File) => { setLogoBusy(true); try { change({ logo: await readLogo(file) }); } catch (error) { toast((error as Error).message, 'error'); } finally { setLogoBusy(false); } };
  const template = (mode: 'pdf' | 'stripe') => ({ value: value.emailTemplates[kind][mode], onValue: (text: string) => setValue(now => ({ ...now, emailTemplates: { ...now.emailTemplates, [kind]: { ...now.emailTemplates[kind], [mode]: text } } })) });
  const emptyTemplate = Object.values(value.emailTemplates).some(item => !item.pdf.trim() || !item.stripe.trim());

  return (
    <form className="stack" onSubmit={event => { event.preventDefault(); if (emptyTemplate) toast('Bitte alle Nachrichten ausfüllen.', 'error'); else void save.run(); }}
      onInvalid={event => { const fold = (event.target as HTMLElement).closest('details'); if (fold) fold.open = true; }}>
      <div className="actions"><Link to={path} className="plain-link">Alle Marken</Link></div>
      <Card title={base.name || 'Neue Marke'} action={!isNew && <MailboxState access={state} />}>
        <div className="form-grid">
          <TextField label="Name der Marke" fieldClass="full" required maxLength={250} value={value.name} onValue={name => setValue(now => ({ ...now, name, emailTemplates: renameTemplates(now.emailTemplates, now.name, name, now.invoiceDesign) }))} />
          <TextField label="Absenderadresse" type="email" required maxLength={250} value={value.from} onValue={from => change({ from })} readOnly={!!value.mailboxId} hint={value.mailboxId ? 'Kommt aus dem gewählten Postfach.' : undefined} />
          <TextField label="Antwortadresse" hint="Freiwillig. Sonst gehen Antworten an die Absenderadresse." type="email" maxLength={250} value={value.replyTo} onValue={replyTo => change({ replyTo })} />
        </div>
      </Card>
      <Card title="Rechnungsdesign">
        <div className="form-grid">
          <div className="full stack" style={{ gap: 'var(--space-3)' }}>
            <div className="brand-logo">{value.logo ? <img src={value.logo} alt={'Logo ' + value.name} /> : 'Noch kein Logo'}</div>
            <div className="actions">
              <FileButton accept="image/png,image/jpeg" busy={logoBusy} onFiles={([file]) => file && void pickLogo(file)}>{value.logo ? 'Logo ersetzen' : 'Logo auswählen'}</FileButton>
              {value.logo && <Button kind="ghost" onClick={() => change({ logo: '' })}>Logo entfernen</Button>}
            </div>
            <span className="ko-field__hint">PNG oder JPG bis 8 MB. Klarbuch verkleinert es von selbst.</span>
          </div>
          <Select label="Design" value={value.invoiceDesign} onValue={design => setValue(now => ({ ...now, invoiceDesign: design as Brand['invoiceDesign'], emailTemplates: renameTemplates(now.emailTemplates, now.name, now.name, now.invoiceDesign, design) }))} options={designs} />
          <Field label="Markenfarbe">{id => <span className="brand-color"><input type="color" id={id} value={/^#[0-9a-f]{6}$/i.test(value.color) ? value.color : '#315f54'} onChange={event => change({ color: event.target.value })} /><input className="ko-input" aria-label="Markenfarbe als Code" pattern="#[0-9a-fA-F]{6}" maxLength={7} required value={value.color} onChange={event => change({ color: event.target.value })} /></span>}</Field>
          {value.invoiceDesign === 'olenberg-media-v1' && <TextField label="Telefon auf der Rechnung" hint="Freiwillig. Steht oben neben der E-Mail-Adresse." type="tel" fieldClass="full" maxLength={40} value={value.phone ?? ''} onValue={phone => change({ phone })} />}
          <TextArea label="Einleitung auf der Rechnung" fieldClass="full" rows={3} maxLength={1500} value={value.invoiceIntro} onValue={invoiceIntro => change({ invoiceIntro })} />
          <TextArea label="Abschlusstext auf der Rechnung" fieldClass="full" rows={3} maxLength={1500} value={value.invoiceClosing} onValue={invoiceClosing => change({ invoiceClosing })} />
          <p className="ko-muted full">Gilt für neue Rechnungen. Ausgestellte Rechnungen behalten ihr Design. Pakete und Preise pflegst du beim Schreiben einer Rechnung.</p>
        </div>
      </Card>
      <Card title="E-Mail">
        <Fold title="Postfach (SMTP)" open={isNew || !base.passwordConfigured || state.smtpStatus?.state === 'failed'}>
          <Select label="Senden über" value={value.mailboxId ?? ''} onValue={chooseBox} options={[['', 'Eigener Zugang nur für diese Marke'], ...boxes.map(item => [item.id, item.from] as const)]}
            hint={boxes.length ? undefined : 'Unter Einstellungen → Postfächer kannst du Adressen anlegen und für mehrere Marken nutzen.'} />
          {value.mailboxId ? box && <div className="actions"><MailboxState access={box} /><Link to={'settings?bereich=postfaecher&postfach=' + encodeURIComponent(box.id)} kind="secondary" small>Postfach öffnen</Link></div> : <>
          {state.smtpStatus?.state === 'failed' && <Callout tone="bad"><p>{state.smtpStatus.error}</p></Callout>}
          <div className="form-grid">
            <TextField label="SMTP-Server" placeholder="smtp.dein-anbieter.de" maxLength={250} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={value.smtp.host} onValue={host => smtp({ host })} />
            <Select label="Verschlüsselung" value={String(value.smtp.port)} onValue={port => smtp({ port: Number(port) })} options={[['587', 'STARTTLS, Port 587'], ['465', 'TLS, Port 465']]} />
            <TextField label="Login" hint="Leer heißt: die Absenderadresse." maxLength={250} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={value.smtp.user} onValue={user => smtp({ user })} />
            <TextField label="Passwort oder App-Passwort" type="password" autoComplete="new-password" placeholder={state.passwordConfigured ? 'Gespeichert, nur zum Ändern' : ''} value={password} onValue={setPassword}
              hint={needsPassword(base, value) && !password ? 'Du hast Server, Login oder Absender geändert. Bitte das Passwort neu eingeben.' : 'Liegt nur im geschützten Schlüsselspeicher. Klarbuch zeigt es nie an.'} />
          </div>
          {!isNew && <div className="actions"><Button busy={verify.busy} disabled={dirty} onClick={() => void verify.run()}>{verify.busy ? 'Wird geprüft …' : 'Postfach prüfen'}</Button><span className="ko-muted">{dirty ? 'Zuerst speichern.' : 'Prüft nur die Anmeldung. Es wird keine E-Mail verschickt.'}</span></div>}
          </>}
        </Fold>
        <Fold title="Nachrichten an Kunden">
          <Segment label="Art der Rechnung" value={kind} onValue={setKind} options={[['standard', 'Rechnung'], ['advance', 'Anzahlung'], ['final', 'Schlussrechnung']]} />
          <TextArea label="Nachricht mit PDF" rows={7} maxLength={5000} required {...template('pdf')} />
          <TextArea label="Nachricht mit PDF und Zahlungslink" rows={7} maxLength={5000} required {...template('stripe')} />
          {archiveBcc && <p className="ko-muted">Eine Kopie jeder Rechnungs-E-Mail geht an {archiveBcc}.</p>}
        </Fold>
      </Card>
      <div className="actions"><Button type="submit" kind="primary" busy={save.busy} disabled={!dirty}>Marke speichern</Button></div>
    </form>
  );
}
