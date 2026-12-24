// IMAP, nur das Nötigste: LOGIN, SELECT, UID SEARCH, UID FETCH mit BODY.PEEK (liest, ohne etwas zu verändern).
import tls from 'node:tls';
import type { Duplex } from 'node:stream';
import { fail } from '../app/common.ts';

interface Line { text: string; literals: Buffer[] }
export interface ImapOptions { host: string; port?: number; connect?: () => Duplex; timeout?: number }
export type ImapClient = ReturnType<typeof imapClient>;

const MAX_LITERAL = 30 * 1024 * 1024, months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const quote = (text: string) => '"' + text.replace(/[\\"]/g, c => '\\' + c) + '"';

export function imapClient({ host, port = 993, connect = () => tls.connect({ host, port, servername: host }), timeout = 60000 }: ImapOptions) {
  let socket: Duplex | undefined, buffer: Buffer = Buffer.alloc(0), tagNo = 0, failure: Error | null = null;
  const waiting: (() => boolean)[] = [];
  const pump = () => { while (waiting[0]?.()) waiting.shift(); };

  /** Eine Antwortzeile samt Literalen {n}, null solange sie noch nicht ganz da ist. */
  function takeLine(): Line | null {
    const line: Line = { text: '', literals: [] };
    for (let at = 0; ;) {
      const end = buffer.indexOf('\r\n', at);
      if (end < 0) return null;
      const part = buffer.subarray(at, end).toString('latin1'), literal = part.match(/\{(\d+)\}$/), start = end + 2;
      line.text += part;
      if (!literal) { buffer = buffer.subarray(start); return line; }
      at = start + Number(literal[1]);
      if (buffer.length < at) return null;
      if (at - start > MAX_LITERAL) throw Error('E-Mail zu groß.');
      line.literals.push(Buffer.from(buffer.subarray(start, at)));
    }
  }
  /** Sammelt Zeilen, bis last zutrifft. */
  const read = (last: (text: string) => boolean) => new Promise<Line[]>((resolve, reject) => {
    const lines: Line[] = [], timer = setTimeout(() => { reject(Error('Der Mailserver antwortet nicht.')); socket?.destroy(); }, timeout);
    const done = (finish: () => void) => { clearTimeout(timer); finish(); return true; };
    waiting.push(() => {
      if (failure) return done(() => reject(failure));
      try {
        for (let line = takeLine(); line; line = takeLine()) {
          lines.push(line);
          if (last(line.text)) return done(() => resolve(lines));
        }
        return false;
      } catch (e) { return done(() => reject(e)); }
    });
    pump();
  });
  async function command(text: string) {
    const tag = 'K' + ++tagNo + ' ';
    socket!.write(tag + text + '\r\n');
    const lines = await read(line => line.startsWith(tag)), answer = lines.at(-1)!.text.slice(tag.length);
    if (!/^OK/i.test(answer)) throw Object.assign(Error(answer.replace(/^(NO|BAD)\s*/i, '').replace(/^\[[^\]]*\]\s*/, '') || 'Mailserver-Fehler'), { imap: answer });
    return lines;
  }
  const uids = async (query: string) => (await command('UID SEARCH ' + query))
    .flatMap(line => /^\* SEARCH/i.test(line.text) ? (line.text.match(/\d+/g) ?? []).map(Number) : []).sort((a, b) => a - b);
  const part = async (uid: number, section: string) =>
    (await command(`UID FETCH ${uid} (BODY.PEEK[${section}])`)).find(line => line.literals.length)?.literals[0] ?? null;

  return {
    async open() {
      const stop = (error: Error) => { failure ??= error; pump(); };
      socket = connect();
      socket.on('data', (data: Buffer) => { buffer = Buffer.concat([buffer, data]); pump(); });
      socket.on('error', stop);
      socket.on('close', () => stop(Error('Verbindung zum Mailserver getrennt.')));
      const [greeting] = await read(() => true);
      if (!/^\* OK/i.test(greeting.text)) throw Error('Unerwartete Antwort des Mailservers.');
    },
    login: (user: string, password: string) => command('LOGIN ' + quote(user) + ' ' + quote(password)),
    async select(folder: string) {
      if (!/^[\x20-\x7e]+$/.test(folder)) fail('Der Label-Name darf nur einfache Zeichen enthalten (keine Umlaute).');
      const found = (await command('SELECT ' + quote(folder))).map(line => line.text.match(/UIDVALIDITY (\d+)/i)).find(Boolean);
      return { uidValidity: Number(found?.[1] ?? 0) };
    },
    // „n:*“ liefert immer mindestens die letzte Mail, auch wenn sie älter ist.
    search: async (fromUid: number) => (await uids(`UID ${fromUid}:*`)).filter(uid => uid >= fromUid),
    /** Alle ab einem Tag (Startpunkt beim ersten Durchsuchen des Posteingangs, nicht rückwirkend alles). */
    searchSince(day: string) {
      const [year, month, date] = day.split('-').map(Number);
      return uids(`SINCE ${date}-${months[month - 1]}-${year}`);
    },
    fetch: (uid: number) => part(uid, ''),
    /** Nur die Kopfzeilen (für den billigen Vorfilter im Posteingang). */
    fetchHeader: (uid: number) => part(uid, 'HEADER'),
    async close() {
      await command('LOGOUT').catch(() => {});
      socket?.destroy();
    },
  };
}
