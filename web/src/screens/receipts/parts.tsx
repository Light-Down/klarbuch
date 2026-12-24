// Kleine gemeinsame Teile der Belege-Seite: Bereich zum Reinziehen, „Mehr anzeigen“, Symbole.
import { useState, type DragEvent, type ReactNode } from 'react';
import { Icon } from '../../shell/areas';
import { Button } from '../../ui';
import './parts.css';

/** Macht den Inhalt zum Ziel für hineingezogene Dateien. Knöpfe zum Auswählen liegen darin. */
export function DropZone({ onFiles, disabled, children, className }: { onFiles: (files: File[]) => void; disabled?: boolean; children: ReactNode; className?: string }) {
  const [over, setOver] = useState(false);
  const drag = (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } };
  return (
    <div className={['drop-zone', over && 'is-over', className].filter(Boolean).join(' ')} onDragEnter={drag} onDragOver={drag}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={event => { event.preventDefault(); setOver(false); const files = [...event.dataTransfer.files]; if (files.length && !disabled) onFiles(files); }}>
      {children}
    </div>
  );
}

/** So viele Zeilen zeigt eine lange Liste auf einmal. */
export const step = 50;
export const More = ({ limit, total, onLimit, counted }: { limit: number; total: number; onLimit: (limit: number) => void; counted?: boolean }) => total > limit && (
  <div className="actions"><Button onClick={() => onLimit(limit + step)}>Mehr anzeigen</Button>{counted && <span className="ko-muted">{limit} von {total}</span>}</div>
);

export const ScanIcon = () => <Icon><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" /></Icon>;
export const FileIcon = () => <Icon><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6" /></Icon>;
export const PlusIcon = () => <Icon><path d="M12 5v14M5 12h14" /></Icon>;
/** Erster Buchstabe des Anbieters als Merkhilfe in der Liste. */
export const initial = (name: string) => (name.replace(/[^\p{L}\p{N}]/gu, '').charAt(0) || '?').toUpperCase();
