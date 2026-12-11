// Voraussetzungen der Online-Tests (Neon-Testdatenbank + PHP-Vertragsserver aus dem Matchmaker-Projekt).
// Diese Tests brauchen externe Dienste und laufen deshalb nur über `npm run test:online`.
// Pfad per KLARBUCH_ONLINE_SOURCE überschreibbar; fehlt die Umgebung, wird der Test sichtbar übersprungen.
import fs from 'node:fs';
import path from 'node:path';
export const onlineSource=process.env.KLARBUCH_ONLINE_SOURCE||(process.env.HOME+'/Documents/Webseiten/Matchmaker next js/contract-php');
export function requireOnline(name,files=['var/neon-test/connection.json']){
  const missing=files.filter(f=>!fs.existsSync(path.join(onlineSource,f)));
  if(!missing.length)return onlineSource;
  console.log(`ÜBERSPRUNGEN ${name}: Online-Testumgebung fehlt (${missing.join(', ')} unter ${onlineSource}). KLARBUCH_ONLINE_SOURCE setzen.`);
  if(process.env.KLARBUCH_ONLINE_REQUIRED==='1')process.exit(1);
  process.exit(0);
}
