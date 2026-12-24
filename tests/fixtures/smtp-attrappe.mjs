// Mailserver-Attrappe wie in tests/smtp-delivery.mjs, für Browser-Tests mit echtem Klarbuch-Server. Nimmt Mails an und merkt sie sich.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * env gehört in neuTest({ env }). mails: angenommene Nachrichten. behaviour steuert den nächsten Versand:
 * delay (ms bis zur Annahme), reject (Mailserver lehnt ab), drop (Verbindung bricht nach dem Inhalt ab, Ergebnis unklar),
 * denyLogin (Anmeldung wird abgelehnt).
 */
export async function startSmtp() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-smtp-')), key = path.join(temp, 'key.pem'), cert = path.join(temp, 'cert.pem');
  execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const mails = [], sockets = new Set(), behaviour = { delay: 0, reject: false, drop: false, denyLogin: false };
  const server = tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, socket => {
    sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
    let buffer = '', message = null;
    const say = text => socket.writable && socket.write(text + '\r\n');
    say('220 localhost Klarbuch test SMTP');
    socket.on('data', chunk => {
      buffer += chunk;
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (message !== null) {
          if (line !== '.') { message += line + '\r\n'; continue; }
          const text = message; message = null;
          if (behaviour.drop) { socket.destroy(); return; }
          setTimeout(() => { mails.push(text); say('250 2.0.0 Accepted'); }, behaviour.delay);
        } else if (/^EHLO/.test(line)) say('250-localhost\r\n250-AUTH PLAIN\r\n250 SIZE 15000000');
        else if (/^AUTH/.test(line)) say(behaviour.denyLogin ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authenticated');
        else if (/^RCPT/.test(line)) say(behaviour.reject ? '550 5.1.1 Unknown recipient' : '250 2.1.0 OK');
        else if (line === 'DATA') { message = ''; say('354 End with dot'); }
        else if (line === 'QUIT') socket.end('221 Bye\r\n');
        else say('250 OK');
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const preload = pathToFileURL(fileURLToPath(new URL('./smtp-umleitung.mjs', import.meta.url))).href;
  return {
    mails, behaviour,
    env: { NODE_OPTIONS: '--import ' + preload, NODE_EXTRA_CA_CERTS: cert, KLARBUCH_TEST_SMTP_PORT: String(server.address().port) },
    stop: async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); }
  };
}

/** Marke mit verbundenem Postfach an der Attrappe. */
export const testBrand = async (api, extra = {}) => (await api('/api/local/invoice-profiles', {
  name: 'Atelier Beispiel', from: 'atelier@example.com', color: '#315f54', logo: '', text: 'Hallo,\n\nanbei deine Rechnung.', invoiceIntro: 'Danke für deinen Auftrag.', invoiceClosing: 'Bis bald.',
  smtp: { host: 'localhost', port: 465, user: 'atelier@example.com' }, password: 'nur-fuer-den-test', ...extra
})).profile;
