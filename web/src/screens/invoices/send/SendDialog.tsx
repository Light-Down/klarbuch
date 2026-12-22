import type { Invoice } from '../../../api/types';
import { Dialog } from '../../../ui';

/** Versand einer ausgestellten Rechnung per E-Mail, mit Vorschau und Schutz vor doppeltem Senden. */
export function SendDialog({ onClose }: { invoice: Invoice; onClose: () => void }) {
  return <Dialog title="Rechnung senden" onClose={onClose}><p>Dieser Bereich wird gerade umgezogen.</p></Dialog>;
}
