// Kurze Meldungen am unteren Rand. Als Popover liegen sie über allem. Ist ein Fenster offen, hängen sie darin,
// sonst wäre der Knopf in der Meldung (z. B. „Rückgängig“) nicht antippbar.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTopModal } from './modal';

/** Knopf in der Meldung, z. B. „Rückgängig“. */
interface ToastAction { name: string; run: () => void }
interface Message { id: number; text: string; kind: 'ok' | 'error'; action?: ToastAction | undefined }
let messages: Message[] = [], next = 1;
const listeners = new Set<() => void>(), emit = () => listeners.forEach(listener => listener());
const remove = (id: number) => { messages = messages.filter(message => message.id !== id); emit(); };

export function toast(text: string, kind: Message['kind'] = 'ok', action?: ToastAction) {
  const id = next++;
  messages = [...messages.filter(message => message.text !== text), { id, text, kind, action }].slice(-3); emit();
  setTimeout(remove, kind === 'error' || action ? 9000 : 4000, id);
}

export function Toasts() {
  const list = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => messages), box = useRef<HTMLDivElement>(null), host = useTopModal() ?? document.body;
  useEffect(() => {
    // Schließt das Fenster im selben Moment, zieht die Meldung gleich danach um.
    const element = box.current; if (!element?.showPopover || !element.isConnected) return;
    // Neu öffnen, damit die Meldung über einem inzwischen geöffneten Dialog liegt.
    if (element.matches(':popover-open')) element.hidePopover();
    if (list.length) element.showPopover();
  }, [list, host]);
  return createPortal(
    <div className="toasts" popover="manual" ref={box} role="status" aria-live="polite">
      {list.map(message => <div key={message.id} className={'toast toast-' + message.kind}><span>{message.text}</span>{message.action && <button type="button" className="toast-action" onClick={() => { remove(message.id); message.action?.run(); }}>{message.action.name}</button>}<button type="button" aria-label="Meldung schließen" onClick={() => remove(message.id)}>×</button></div>)}
    </div>, host);
}
