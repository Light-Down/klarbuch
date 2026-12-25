// Alle Aktionen einer Rechnung an einer Stelle, damit Liste und Einzelansicht dasselbe tun und dasselbe sagen.
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { api, useAction } from '../../api/client';
import type { Invoice } from '../../api/types';
import { date, euro, today } from '../../lib/format';
import { openFile } from '../../lib/files';
import { navigate } from '../../lib/router';
import { confirm, toast } from '../../ui';
import { CancelDialog, PaymentDialog } from './dialogs';
import type { DocumentKind } from './send/mail';
import { can, invoicePath, kindName, type Item, type Row, type Step } from './logic';

const PayDialog = lazy(() => import('./PayDialog'));
const SendDialog = lazy(() => import('./send/SendDialog').then(module => ({ default: module.SendDialog })));
const open = (row: Row) => navigate(invoicePath(row.id, row.number ? '' : 'edit'));

type Shown = { type: 'pay' | 'refund' | 'cancel' | 'send' | 'link'; item: Item; document?: DocumentKind };

export function useInvoiceActions() {
  const [shown, setShown] = useState<Shown | null>(null), [target, setTarget] = useState<string | null>(null), close = () => setShown(null);
  const issue = useAction((item: Item) => api<Row>(invoicePath(item.row.id, 'issue'), { body: {} }), { success: row => 'Rechnung ' + row.number + ' ausgestellt.', onDone: row => void open(row) });
  const final = useAction((item: Item) => api<{ draft: Row | null }>('local/' + invoicePath(item.row.id, 'final-draft'), { body: {} }).then(answer => ({ ...answer, item })), {
    // Alte Anzahlungen kennen den Gesamtauftrag nicht: Dann füllt der Editor die Schlussrechnung vor, statt sie anzulegen.
    onDone: ({ draft, item }) => { if (draft) void open(draft); else void navigate('invoices/new?kind=final&advance=' + encodeURIComponent(item.row.id)); }
  });
  const replace = useAction((item: Item) => api<Row>(invoicePath(item.row.id, 'replacement'), { body: {} }), { success: row => row.number ? 'Die Ersatzrechnung ist schon ausgestellt.' : 'Ersatzentwurf ist bereit. Bitte prüfen und danach ausstellen.', onDone: row => void open(row) });
  const remove = useAction((item: Item) => api('local/' + invoicePath(item.row.id, 'delete-draft'), { body: { version: item.row.version } }), { success: 'Entwurf gelöscht. Du findest ihn unter „Gelöschte Entwürfe“.', onDone: () => void navigate('invoices') });
  const restore = useAction((item: Item) => api('local/' + invoicePath(item.row.id, 'restore-draft'), { body: { version: item.row.version } }), { success: 'Entwurf wiederhergestellt.' });
  const busy = issue.busy || final.busy || replace.busy || remove.busy || restore.busy;

  async function run(what: Step | 'cancel' | 'link' | 'remove' | 'restore', item: Item) {
    const { row, data } = item;
    if (what === 'pay' || what === 'refund' || what === 'cancel' || what === 'send' || what === 'link') { setShown({ type: what, item }); return; }
    if (busy) { toast('Der vorige Schritt läuft noch.'); return; }
    setTarget(row.id);
    if (what === 'issue') {
      const late = data.plan && data.date < today();
      const text = <><p><strong>{kindName[row.kind]}</strong> für <strong>{data.customer}</strong> über <strong>{euro(row.total)}</strong>, Rechnungsdatum {date(late ? today() : data.date)}.</p>
        {late && <p>Geplant war der {date(data.date)}. Die Zahlungsfrist beginnt heute.</p>}
        {data.sourceContractId && <p>Aus dem Vertrag {data.sourceContractNumber}. Stimmt der Shootingtag, der {date(data.serviceDate)}?</p>}
        <p className="ko-muted">Beim Ausstellen werden Rechnungsnummer und PDF unveränderlich gesichert. Es wird noch keine Einnahme gebucht und nichts verschickt.</p></>;
      if (await confirm({ title: 'Rechnung ausstellen?', text, action: 'Ausstellen' })) await issue.run(item);
    } else if (what === 'remove') {
      if (await confirm({ title: 'Entwurf löschen?', text: 'Der Entwurf wird aus deiner Rechnungsliste entfernt. Es wird keine Stornorechnung erstellt und keine Einnahme gebucht. Unter „Gelöschte Entwürfe“ kannst du ihn wiederherstellen.', action: 'Entwurf löschen', danger: true })) await remove.run(item);
    } else if (what === 'final') await final.run(item); else if (what === 'replace') await replace.run(item); else await restore.run(item);
  }

  /** Einträge für „Weitere Aktionen“. except: steht schon als eigener Knopf daneben. */
  function menu(item: Item, except: Step | null) {
    const { row } = item, allowed = can(item), entry = (what: Parameters<typeof run>[0], name: string, danger = false) => what !== except && { name, danger, onSelect: () => void run(what, item) };
    return [
      allowed.issue && entry('issue', 'Ausstellen'),
      allowed.draft && { name: 'Bearbeiten', onSelect: () => void navigate(invoicePath(item.row.id, 'edit')) },
      allowed.send && entry('send', 'Senden: PDF, Link oder E-Mail'),
      allowed.send && allowed.confirmation && { name: 'Zahlungsbestätigung senden', onSelect: () => setShown({ type: 'send', item, document: 'receipt' }) },
      allowed.pay && entry('pay', 'Zahlung erfassen'),
      allowed.pay && entry('link', 'Zahlungslink und QR-Code'),
      allowed.final && entry('final', !item.final ? 'Schlussrechnung vorbereiten' : item.final.number ? 'Schlussrechnung ansehen' : 'Schlussrechnung bearbeiten'),
      allowed.replace && entry('replace', 'Ersatzentwurf erstellen'),
      { name: item.issued ? 'PDF ansehen' : 'Vorschau ansehen', onSelect: () => { openFile('/invoice/' + encodeURIComponent(row.id)); } },
      row.kind !== 'cancellation' && { name: 'Als Vorlage für eine neue Rechnung', onSelect: () => void navigate('invoices/new?copy=' + encodeURIComponent(row.id)) },
      allowed.refund && entry('refund', 'Rückzahlung erfassen'),
      allowed.cancel && entry('cancel', 'Stornieren oder korrigieren', true),
      allowed.draft && entry('remove', 'Entwurf löschen', true)
    ];
  }

  const dialog: ReactNode = shown && (
    shown.type === 'pay' || shown.type === 'refund' ? <PaymentDialog item={shown.item} action={shown.type} onClose={close} />
      : shown.type === 'cancel' ? <CancelDialog item={shown.item} onClose={close} />
        : <Suspense>{shown.type === 'link' ? <PayDialog item={shown.item} onClose={close} /> : <SendDialog invoice={shown.item.row as Invoice} {...(shown.document && { document: shown.document })} onClose={close} />}</Suspense>
  );
  return { run, menu, dialog, busyId: busy ? target : null };
}

export const stepName: Record<Step, string> = { issue: 'Ausstellen', send: 'Rechnung senden', pay: 'Zahlung erfassen', final: 'Schlussrechnung vorbereiten', refund: 'Rückzahlung erfassen', replace: 'Ersatzentwurf erstellen' };
export const stepBusy: Partial<Record<Step, string>> = { issue: 'Wird ausgestellt …', final: 'Wird vorbereitet …', replace: 'Wird erstellt …' };
/** Beschriftung des Hauptknopfs, bei vorhandener Schlussrechnung passend zu deren Zustand. */
export const stepLabel = (step: Step, item: Item, busy = false) => busy ? stepBusy[step] ?? stepName[step] : step === 'final' && item.final ? 'Schlussrechnung ' + (item.final.number ? 'ansehen' : 'bearbeiten') : stepName[step];
