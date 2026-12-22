// Einzelheiten eines Vertrags: Zustand, Rechnung, Zuordnung zum Vorgang, PDF und Kopie per E-Mail mit Vorschau.
import { useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { date, euro } from '../../lib/format';
import { Button, Callout, Dialog, Empty, Link, Select, Skeleton, Status, TextArea, TextField, toast } from '../../ui';
import { kindNames, withdrawalNotes, type Contract, type Crm } from './crm';
import { dayOf, InvoiceStatus } from './parts';

interface Profile { id: string; from: string; invoiceDesign?: string; passwordConfigured?: boolean }
interface Preview { token: string; from: string; to: string; bcc: string; subject: string; text: string; attachment: string }
interface SendResult { state: 'sent' | 'failed' | 'unknown'; error?: string; archiveWarning?: string }

const pdf = (contract: Contract, download = '') => '/api/local/crm/contracts/' + encodeURIComponent(contract.id) + '/pdf' + download;

function Assign({ contract, crm }: { contract: Contract; crm: Crm }) {
  const options = contract.assignmentOptions.flatMap(id => crm.projects.filter(project => project.id === id)), [chosen, setChosen] = useState(options[0]?.id ?? '');
  const assign = useAction(() => api('local/crm/assign-contract', { body: { id: contract.id, projectId: chosen } }), { success: 'Vertrag zugeordnet.' });
  return (
    <form className="crm-assign" onSubmit={event => { event.preventDefault(); void assign.run(); }}>
      <Select label="Zu welcher Anfrage gehört der Vertrag?" value={chosen} onValue={setChosen} options={options.map(project => [project.id, (project.package || 'Anfrage') + ' · ' + dayOf(project.createdAt)] as const)} />
      <Button kind="primary" type="submit" busy={assign.busy} disabled={!chosen}>Zuordnen</Button>
    </form>
  );
}

function Details({ contract, crm, onClose, onMail }: { contract: Contract; crm: Crm; onClose: () => void; onMail: () => void }) {
  const project = crm.projects.find(item => item.id === contract.projectId), invoice = crm.invoices.find(item => item.id === contract.invoiceId), withdrawal = contract.withdrawn && withdrawalNotes[contract.withdrawal];
  return (
    <Dialog title={project?.name ?? 'Vertrag'} onClose={onClose} footer={<>
      <a className="ko-btn ko-btn--secondary" href={pdf(contract, '?download=1')}>Laden</a>
      <a className={'ko-btn ' + (contract.withdrawn ? 'ko-btn--primary' : 'ko-btn--secondary')} href={pdf(contract)} target="_blank" rel="noopener">PDF öffnen</a>
      {!contract.withdrawn && <Button kind="primary" onClick={onMail}>Kopie senden</Button>}
    </>}>
      {contract.withdrawn && <Callout tone="bad"><p><strong>Der Vertrag wurde widerrufen.</strong> {withdrawal ? withdrawal.text : 'Bitte prüfe, ob noch eine Rechnung offen ist.'}</p></Callout>}
      {contract.assignmentOptions.length > 0 && <Assign contract={contract} crm={crm} />}
      <dl className="crm-details">
        <div><dt>Zustand</dt><dd><Status tone={contract.withdrawn ? 'bad' : 'ok'}>{contract.withdrawn ? 'Widerrufen' : 'Unterschrieben'}</Status></dd></div>
        <div><dt>Unterschrieben am</dt><dd>{dayOf(contract.date)} über die Website</dd></div>
        <div><dt>Vertragsnummer</dt><dd className="ko-mono">{contract.reference}</dd></div>
        {project?.package && <div><dt>Paket</dt><dd>{project.package}</dd></div>}
        {project?.date && <div><dt>Shooting</dt><dd>{date(project.date)}</dd></div>}
        {contract.email && <div><dt>E-Mail</dt><dd>{contract.email}</dd></div>}
        {invoice && <div><dt>{kindNames[invoice.kind]}</dt><dd><Link to={'invoices/' + encodeURIComponent(invoice.id)}>{(invoice.number ?? 'Entwurf') + ' über ' + euro(invoice.amount)}</Link> <InvoiceStatus invoice={invoice} /></dd></div>}
      </dl>
      {invoice && !invoice.number && !contract.withdrawn && <p className="ko-muted">Die Rechnung ist ein automatisch angelegter Entwurf. Bitte prüfe vor dem Ausstellen den Shootingtag.</p>}
      {project && <Link kind="secondary" to={'crm/customers?id=' + encodeURIComponent(project.id)}>Kundenakte öffnen</Link>}
    </Dialog>
  );
}

function Mail({ contract, profiles, onBack, onClose }: { contract: Contract; profiles: Profile[]; onBack: () => void; onClose: () => void }) {
  const [start] = useState(() => ({
    profileId: (profiles.find(profile => profile.id === contract.profileId) ?? profiles[0]!).id, to: contract.email, subject: 'Vertragskopie ' + contract.reference,
    text: 'Hallo,\n\nim Anhang findest du die Kopie deines unterschriebenen Vertrags.\n\nViele Grüße\nMark'
  }));
  const [mail, setMail] = useState(start), [shown, setShown] = useState<Preview | null>(null), [result, setResult] = useState<string | null>(null);
  const set = (key: keyof typeof mail) => (value: string) => setMail(old => ({ ...old, [key]: value }));
  const preview = useAction(() => api<Preview>('local/crm/contracts/' + encodeURIComponent(contract.id) + '/preview', { body: mail }), { onDone: setShown });
  // Derselbe Token wird vom Server höchstens einmal verschickt, auch bei doppeltem Tippen oder Verbindungsabbruch.
  const send = useAction(() => api<SendResult>('local/crm/send', { body: { token: shown!.token, confirm: true } }), {
    onDone: answer => {
      if (answer.state === 'sent') { toast(answer.archiveWarning || 'Vertragskopie ist verschickt.'); onClose(); }
      else setResult(answer.state === 'failed' ? answer.error || 'Der Versand ist fehlgeschlagen.' : 'Unklar, ob die E-Mail angekommen ist. Bitte im Postfach unter „Gesendet“ nachsehen, bevor du sie noch einmal schickst.' + (answer.error ? ' (' + answer.error + ')' : ''));
    },
    onError: error => { setResult(error.message + ' Bitte im Verlauf der Kundenakte prüfen, ob die E-Mail verschickt wurde.'); return true; }
  });
  if (result) return <Dialog title="Versand nicht bestätigt" onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Schließen</Button>}><Callout tone="warn"><p>{result}</p></Callout></Dialog>;
  if (shown) return (
    <Dialog title="Vertragskopie prüfen" onClose={onClose} busy={send.busy} footer={<>
      <Button onClick={() => setShown(null)} disabled={send.busy}>Zurück</Button>
      <Button kind="primary" busy={send.busy} onClick={() => void send.run()}>{send.busy ? 'Wird gesendet …' : 'Jetzt senden'}</Button>
    </>}>
      <dl className="crm-details">
        <div><dt>An</dt><dd>{shown.to}</dd></div><div><dt>Von</dt><dd>{shown.from}</dd></div>{shown.bcc && <div><dt>Kopie an dich</dt><dd>{shown.bcc}</dd></div>}
        <div><dt>Betreff</dt><dd>{shown.subject}</dd></div><div><dt>Anhang</dt><dd>{shown.attachment}</dd></div>
      </dl>
      <p className="crm-mail-text">{shown.text}</p>
    </Dialog>
  );
  return (
    <Dialog title="Vertragskopie senden" onClose={onClose} busy={preview.busy} dirty={JSON.stringify(mail) !== JSON.stringify(start)} onSubmit={() => void preview.run()}
      footer={<><Button onClick={onBack} disabled={preview.busy}>Zurück</Button><Button kind="primary" type="submit" busy={preview.busy}>Vorschau öffnen</Button></>}>
      <Select label="Absender" value={mail.profileId} onValue={set('profileId')} options={profiles.map(profile => [profile.id, profile.from] as const)} />
      <TextField label="Empfänger" type="email" required value={mail.to} onValue={set('to')} />
      <TextField label="Betreff" required value={mail.subject} onValue={set('subject')} />
      <TextArea label="Nachricht" required maxLength={5000} rows={8} value={mail.text} onValue={set('text')} />
      {preview.error && <p className="ko-field__error" role="alert">{preview.error.message}</p>}
    </Dialog>
  );
}

export function ContractDialog({ crm, id, onClose }: { crm: Crm; id: string; onClose: () => void }) {
  const [mail, setMail] = useState(false), contract = crm.contracts.find(item => item.id === id);
  const query = useApi<{ profiles: Profile[] }>('local/invoice-profiles', { enabled: mail }), profiles = query.data?.profiles.filter(profile => profile.invoiceDesign === 'matchmaker-v1' && profile.passwordConfigured);
  if (!contract) return <Dialog title="Vertrag" onClose={onClose}><Empty title="Diesen Vertrag gibt es nicht." /></Dialog>;
  if (!mail) return <Details contract={contract} crm={crm} onClose={onClose} onMail={() => setMail(true)} />;
  if (profiles?.length) return <Mail contract={contract} profiles={profiles} onBack={() => setMail(false)} onClose={onClose} />;
  return (
    <Dialog title="Vertragskopie senden" onClose={onClose} footer={<Button onClick={() => setMail(false)}>Zurück</Button>}>
      {profiles ? <Callout tone="warn"><p>Zum Versenden fehlt noch das Matchmaker-Postfach.</p><Link kind="secondary" to="settings">In den Einstellungen verbinden</Link></Callout>
        : query.error ? <Callout tone="bad"><p>{query.error.message}</p><Button busy={query.isFetching} onClick={() => void query.refetch()}>Erneut versuchen</Button></Callout> : <Skeleton />}
    </Dialog>
  );
}
