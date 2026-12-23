// Bezahlen lassen: Zahlungslink von Stripe und QR-Code für die Überweisung, zum Zeigen, Kopieren oder Weitergeben.
import { useMemo, useState } from 'react';
import { api, useAction, useApi } from '../../api/client';
import { euro } from '../../lib/format';
import { Button, Dialog, Link, Loaded, Segment, toast } from '../../ui';
import { giroCode, type Item } from './logic';
import { qrCode } from './qr';

interface PaymentLink { configured: boolean; link: { url: string; amount: number } | null }

function Qr({ text, label }: { text: string; label: string }) {
  const grid = useMemo(() => qrCode(text), [text]), size = grid.length + 8;
  // Immer dunkel auf Weiß, auch im dunklen Design: Viele Scanner lesen umgekehrte Codes nicht.
  return <svg className="inv-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path fill="#000" d={grid.map((line, y) => line.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '').join('')).join('')} /></svg>;
}

export default function PayDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { row, data } = item, giro = giroCode({ name: data.sender ?? '', iban: data.iban ?? '', cent: item.remaining, reference: row.number! });
  const [way, setWay] = useState<'link' | 'bank'>(giro ? 'bank' : 'link'), path = 'local/invoices/' + encodeURIComponent(row.id) + '/payment-link';
  const saved = useApi<PaymentLink>(path), create = useAction(() => api(path, { body: {} }), { success: 'Zahlungslink ist bereit.' });
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast(what + ' kopiert.'); } catch { toast('Kopieren hat nicht geklappt. Bitte den Text markieren.', 'error'); } };
  return (
    <Dialog title="Bezahlen lassen" onClose={onClose} busy={create.busy} footer={<Button onClick={onClose} disabled={create.busy}>Schließen</Button>}>
      <Segment label="Art der Zahlung" value={way} onValue={setWay} options={[['bank', 'Überweisung'], ['link', 'Zahlungslink']]} />
      <div className="inv-pay"><span className="ko-muted">{data.customer} · <span className="ko-mono">{row.number}</span></span><strong>{euro(item.remaining)}</strong></div>
      {way === 'bank' ? (giro
        ? <><Qr text={giro} label="QR-Code für die Überweisung" /><p className="ko-muted">Mit der Banking-App scannen: Empfänger, IBAN, Betrag und Rechnungsnummer sind dann ausgefüllt.</p>
          <div className="actions inv-center"><Button onClick={() => void copy(data.iban!.replace(/\s/g, ''), 'IBAN')}>IBAN kopieren</Button></div></>
        : <p className="ko-muted">Auf dieser Rechnung steht keine gültige IBAN, deshalb gibt es keinen Überweisungs-Code.</p>)
        : <Loaded query={saved}>{({ configured, link }) => link && link.amount === item.remaining
          ? <><Qr text={link.url} label="QR-Code mit dem Zahlungslink" /><p className="inv-url"><a href={link.url} target="_blank" rel="noopener noreferrer">{link.url}</a></p>
            <div className="actions inv-center">
              <Button kind="primary" onClick={() => void copy(link.url, 'Zahlungslink')}>Link kopieren</Button>
              {'share' in navigator && <Button onClick={() => { navigator.share({ title: 'Rechnung ' + row.number, text: 'Rechnung ' + row.number + ' über ' + euro(item.remaining), url: link.url }).catch(() => { /* Auswahl geschlossen */ }); }}>Teilen</Button>}
              <Button kind="ghost" busy={create.busy} onClick={() => void create.run()}>Link prüfen</Button>
            </div><p className="ko-subtle">„Link prüfen“ fragt Stripe, ob der Link noch gilt, und ersetzt ihn sonst.</p></>
          : configured
            ? <><p className="ko-muted">{link ? 'Der Link gilt noch für ' + euro(link.amount) + '. Erstelle einen neuen über den offenen Betrag.' : 'Stripe erstellt einen Link über den offenen Betrag. Er gilt für genau eine Zahlung.'}</p><div className="actions inv-center"><Button kind="primary" busy={create.busy} onClick={() => void create.run()}>{create.busy ? 'Stripe erstellt den Link …' : 'Zahlungslink erstellen'}</Button></div></>
            : <><p className="ko-muted">Für Zahlungslinks fehlt noch die Verbindung zu Stripe.</p><div className="actions inv-center"><Link to="settings?bereich=stripe" kind="secondary">Stripe einrichten</Link></div></>}</Loaded>}
    </Dialog>
  );
}
