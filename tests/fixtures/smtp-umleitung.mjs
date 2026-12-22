// Wird dem Testserver per --import mitgegeben: Jede Mailverbindung landet bei der Attrappe (smtp-attrappe.mjs), nie im Netz.
import { syncBuiltinESMExports } from 'node:module';
import tls from 'node:tls';

const connect = tls.connect, port = Number(process.env.KLARBUCH_TEST_SMTP_PORT);
tls.connect = (options, ...rest) => connect.call(tls, options?.port === 465 ? { ...options, host: '127.0.0.1', port, servername: 'localhost' } : options, ...rest);
syncBuiltinESMExports();
