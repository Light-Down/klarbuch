// Hinweis bei abgerissener Verbindung. Ist sie wieder da, laden die Daten neu. Gespeichert oder gesendet wird nie von selbst.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { onConnectionBack, useConnectionLost } from '../lib/connection';
import { toast } from '../ui/toast';

export function ConnectionNote() {
  const client = useQueryClient(), lost = useConnectionLost();
  useEffect(() => onConnectionBack(() => { void client.invalidateQueries(); toast('Wieder verbunden.'); }), [client]);
  return <div className="connection" role="status">{lost && <div className="connection-note"><strong>Keine Verbindung zu Klarbuch.</strong> <span>Deine Eingaben bleiben stehen. Es geht von selbst weiter, sobald die Verbindung wieder da ist.</span></div>}</div>;
}
