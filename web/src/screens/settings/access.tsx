// Zugang zu einem Postfach (SMTP): gleich für eigenständige Postfächer und für Marken mit eigenem Zugang.
import type { ReactNode } from 'react';
import { Link, Select, Status, TextField } from '../../ui';
import type { Mailbox, Smtp } from './types';

type Access = Pick<Mailbox, 'smtp' | 'smtpStatus' | 'passwordConfigured'>;
export const noServer: Smtp = { host: '', port: 587, user: '' };

export function MailboxState({ access: { smtp, smtpStatus, passwordConfigured } }: { access: Access }) {
  if (smtpStatus?.state === 'failed') return <Status tone="bad">Postfach prüfen</Status>;
  if (!passwordConfigured) return <Status tone="warn">{smtp.host ? 'Passwort fehlt' : 'Postfach fehlt'}</Status>;
  return smtpStatus?.state === 'verified' ? <Status tone="ok">Postfach geprüft</Status> : <Status tone="info">Passwort gespeichert</Status>;
}

/** Marke oder Postfach als Zeile einer Liste. */
export const AccessRow = ({ to, title, meta, access, icon }: { to: string; title: string; meta: string; access: Access; icon?: ReactNode }) => (
  <Link to={to} className="row">
    {icon}
    <span className="row-main"><span className="row-title">{title}</span><span className="row-meta">{meta}</span></span>
    <span className="row-right"><MailboxState access={access} /></span>
  </Link>
);

/** Eingaben, die weder groß geschrieben noch verbessert werden sollen. */
export const literal = { maxLength: 250, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };

interface FieldsProps {
  smtp: Smtp; onSmtp: (next: Partial<Smtp>) => void; password: string; onPassword: (text: string) => void;
  /** Ein Passwort ist gespeichert. */
  stored: boolean;
  /** Gilt das gespeicherte Passwort nach einer Änderung nicht mehr, steht hier, was geändert wurde. */
  stale: string | false; loginHint: string; hostHint?: string; serverRequired?: boolean; passwordRequired?: boolean;
}
export const SmtpFields = ({ smtp, onSmtp, password, onPassword, stored, stale, loginHint, hostHint, serverRequired, passwordRequired }: FieldsProps) => (
  <>
    <TextField label="SMTP-Server" required={serverRequired} placeholder="smtp.dein-anbieter.de" hint={hostHint} {...literal} value={smtp.host} onValue={host => onSmtp({ host })} />
    <Select label="Verschlüsselung" value={String(smtp.port)} onValue={port => onSmtp({ port: Number(port) })} options={[['587', 'STARTTLS, Port 587'], ['465', 'TLS, Port 465']]} />
    <TextField label="Login" hint={loginHint} autoComplete="off" {...literal} value={smtp.user} onValue={user => onSmtp({ user })} />
    <TextField label="Passwort oder App-Passwort" type="password" autoComplete="new-password" required={passwordRequired} placeholder={stored ? 'Gespeichert, nur zum Ändern' : ''} value={password} onValue={onPassword}
      hint={stale ? 'Du hast ' + stale + ' geändert. Bitte das Passwort neu eingeben.' : 'Liegt nur im geschützten Schlüsselspeicher. Klarbuch zeigt es nie an.'} />
  </>
);
