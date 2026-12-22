// Dialoge. Am Rechner mittig, am Handy als Blatt von unten (ui.css). Rückfragen über confirm(), nie über window.confirm.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { setGuard } from '../lib/router';
import { Button } from './controls';

interface DialogProps {
  title: ReactNode; onClose: () => void; children: ReactNode;
  /** Knöpfe unten, bleiben beim Scrollen sichtbar. */
  footer?: ReactNode;
  /** Mit onSubmit wird der Inhalt ein Formular: Enter und ein Knopf type="submit" im footer lösen es aus. */
  onSubmit?: () => void;
  wide?: boolean;
  /** Während des Speicherns lässt sich der Dialog nicht schließen. */
  busy?: boolean;
  /** Bei true wird vor dem Schließen gefragt, ob die Eingaben verworfen werden sollen. */
  dirty?: boolean;
}

/** Nur anzeigen, wenn er offen sein soll: {open && <Dialog …>}. */
export function Dialog({ title, onClose, children, footer, onSubmit, wide, busy, dirty }: DialogProps) {
  const box = useRef<HTMLDialogElement>(null), label = useId(), pressedOutside = useRef(false);
  useEffect(() => {
    const element = box.current!, before = document.activeElement;
    if (!element.open) element.showModal();
    document.documentElement.classList.add('dialog-open');
    return () => {
      element.close();
      if (!document.querySelector('dialog[open]')) document.documentElement.classList.remove('dialog-open');
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  const close = async () => { if (!busy && (!dirty || await confirmDiscard())) onClose(); };
  const inner = <><div className="dialog-body">{children}</div>{footer && <div className="dialog-foot">{footer}</div>}</>;
  return (
    <dialog ref={box} className={wide ? 'dialog dialog-wide' : 'dialog'} aria-labelledby={label}
      onCancel={event => { if (event.target === box.current) { event.preventDefault(); void close(); } }}
      onPointerDown={event => { pressedOutside.current = event.target === box.current; }}
      onClick={event => { if (event.target === box.current && pressedOutside.current) void close(); }}>
      <div className="dialog-head"><h2 id={label}>{title}</h2><button type="button" className="dialog-close" aria-label="Schließen" disabled={busy} onClick={() => void close()}>×</button></div>
      {onSubmit
        ? <form className="dialog-inner" onSubmit={(event: FormEvent) => { event.preventDefault(); event.stopPropagation(); if (!busy) onSubmit(); }}>{inner}</form>
        : <div className="dialog-inner">{inner}</div>}
    </dialog>
  );
}

interface Question { title: string; text?: ReactNode; action?: string; cancel?: string; danger?: boolean }
let question: (Question & { answer: (yes: boolean) => void }) | null = null;
const listeners = new Set<() => void>(), emit = () => listeners.forEach(listener => listener());

/** Rückfrage: if (await confirm({ title: 'Buchung stornieren?', action: 'Stornieren', danger: true })) … */
export function confirm(next: Question): Promise<boolean> {
  question?.answer(false);
  return new Promise(resolve => { question = { ...next, answer: yes => { question = null; emit(); resolve(yes); } }; emit(); });
}
const confirmDiscard = () => confirm({ title: 'Eingaben verwerfen?', text: 'Deine Änderungen sind noch nicht gespeichert.', action: 'Verwerfen', cancel: 'Weiter bearbeiten', danger: true });

export function Confirm() {
  const open = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => question);
  if (!open) return null;
  return (
    <Dialog title={open.title} onClose={() => open.answer(false)} footer={<>
      <Button onClick={() => open.answer(false)}>{open.cancel ?? 'Abbrechen'}</Button>
      <Button kind={open.danger ? 'danger' : 'primary'} onClick={() => open.answer(true)}>{open.action ?? 'Ja'}</Button>
    </>}>{typeof open.text === 'string' ? <p>{open.text}</p> : open.text}</Dialog>
  );
}

/** Für Bearbeiten-Seiten (nicht Dialoge): fragt vor dem Verlassen, solange etwas ungespeichert ist. */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    setGuard(confirmDiscard); addEventListener('beforeunload', warn);
    return () => { setGuard(null); removeEventListener('beforeunload', warn); };
  }, [dirty]);
}

/** Knopf mit Auswahlliste („Mehr …“). */
export function Menu({ label, children, items }: { label: string; children?: ReactNode; items: ({ name: string; onSelect: () => void; danger?: boolean; disabled?: boolean } | false | null | undefined)[] }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector('.menu-list')?.scrollIntoView({ block: 'nearest' }); // auch über der unteren Leiste am Handy ganz sichtbar
    const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) { if (event instanceof KeyboardEvent) event.preventDefault(); setOpen(false); } };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const shown = items.filter(item => !!item);
  if (!shown.length) return null;
  return (
    <div className="menu" ref={box}>
      <button type="button" className={children ? 'ko-btn ko-btn--secondary' : 'ko-btn ko-btn--ghost ko-btn--icon'} aria-label={children ? undefined : label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {children ?? <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>}
      </button>
      {open && <div className="menu-list" role="menu" aria-label={label}>{shown.map(item => <button key={item.name} type="button" role="menuitem" disabled={item.disabled} className={item.danger ? 'menu-danger' : undefined} onClick={() => { setOpen(false); item.onSelect(); }}>{item.name}</button>)}</div>}
    </div>
  );
}
