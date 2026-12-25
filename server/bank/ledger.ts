// Bankumsätze in der Datenbank: Tabellen, Anzeige, Suche und das Buchen eines Umsatzes.
import { fail } from '../app/common.ts';
import { currentDb, type Row, type Store } from '../store/storage.ts';
import { bankNotes, txMover } from './rows.ts';
import { readable } from './readable.ts';
import { validateDecision } from './suggest.ts';
import {
  amountText,
  businessPart,
  germanDate,
  matchesSearch,
  parseJson,
  type Decision,
  type OpenInvoice,
  type Suggestion,
  type TxRow,
} from './shared.ts';

const TABLES = `CREATE TABLE IF NOT EXISTS bank_transactions (
    id TEXT PRIMARY KEY, account TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL,
    party TEXT NOT NULL, iban TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, suggestion TEXT, decision TEXT,
    result TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
  CREATE INDEX IF NOT EXISTS bank_transactions_status ON bank_transactions (status, date);
  CREATE TABLE IF NOT EXISTS ai_notes (
    id TEXT PRIMARY KEY, created TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
    tx_id TEXT, receipt_id TEXT, status TEXT NOT NULL DEFAULT 'open', updated TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS ai_notes_created ON ai_notes (created)`;

export interface Worker {
  fetch(request: Request, env: Pick<Store, 'DB' | 'BUCKET'>): Promise<Response>;
}

export const maskIban = (iban?: string) => (iban ? iban.slice(0, 4) + ' … ' + iban.slice(-4) : '');
export const isBooked = ({ kind }: { kind: string }) => ['invoice', 'income', 'expense'].includes(kind);

interface Options {
  store: Store;
  worker: Worker;
  origin: string;
  today: () => string;
  stamp: () => string;
}
export function createLedger({ store, worker, origin, today, stamp }: Options) {
  const db = currentDb(store),
    notes = bankNotes(db, stamp),
    move = txMover(db, stamp);
  db.exec(TABLES);
  db.exec("UPDATE bank_transactions SET status='open' WHERE status='booking'");
  notes.closeSettled();

  const all = (sql: string, ...values: (string | number)[]) => db.prepare(sql).all(...values) as Row[];
  const rows = (where: string, ...values: (string | number)[]) =>
    all('SELECT * FROM bank_transactions WHERE ' + where, ...values) as TxRow[];
  const count = (table: string, where: string) => Number(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get()!.n);
  const row = (id: string): TxRow | undefined => rows('id=?', id)[0];
  /** Offene Umsätze aus dieser Liste, in derselben Reihenfolge. */
  const openRows = (ids: string[]) => ids.map(row).filter(tx => tx?.status === 'open') as TxRow[];
  /** Neuer Umsatz; false, wenn es ihn schon gibt. */
  function insert(tx: Row, suggestion: string | null = null) {
    const at = stamp();
    return (
      db
        .prepare(
          `INSERT OR IGNORE INTO bank_transactions (id,account,date,amount,currency,party,iban,text,status,suggestion,created,updated)
      VALUES (?,?,?,?,?,?,?,?,'open',?,?,?)`,
        )
        .run(tx.id, tx.account, tx.date, tx.amount, tx.currency, tx.party, tx.iban, tx.text, suggestion, at, at).changes === 1
    );
  }
  const setSuggestion = (id: string, suggestion: Suggestion) =>
    db
      .prepare('UPDATE bank_transactions SET suggestion=?,updated=?,version=version+1 WHERE id=?')
      .run(JSON.stringify(suggestion), stamp(), id);

  function openInvoices(): OpenInvoice[] {
    const paid = "SELECT SUM(CASE WHEN kind='refund' THEN -amount ELSE amount END) FROM payments WHERE invoice_id=invoices.id";
    return all(`SELECT id,number,total,data,COALESCE((${paid}),0) paid FROM invoices
      WHERE number IS NOT NULL AND status IN ('open','partial') AND kind<>'cancellation'`)
      .map(({ id, number, total, data, paid }) => {
        const { customer, advances = [] } = parseJson(data) ?? {};
        const advance = (advances as Row[]).reduce((sum, invoice) => sum + (invoice.total || 0), 0);
        return { id, number, customer: String(customer || '').trim(), remaining: total - paid - advance };
      })
      .filter(invoice => invoice.remaining > 0);
  }

  function view(tx: TxRow) {
    const { id, date, amount, party, text, status, version } = tx,
      suggestion: Suggestion | null = parseJson(tx.suggestion);
    return {
      id,
      date,
      amount,
      party,
      iban: maskIban(tx.iban),
      text,
      status,
      suggestion,
      decision: parseJson(tx.decision),
      result: parseJson(tx.result),
      version,
      ...readable(tx, suggestion),
    };
  }
  /** Erledigte Umsätze, neueste zuerst. q: alle Wörter müssen vorkommen (Name, Zweck, Beschreibung, Betrag „12,50“). */
  function doneList(params: URLSearchParams) {
    const kinds: Record<string, string> = {
      gebucht: "status='booked'",
      privat: "status='ignored' AND COALESCE(json_extract(decision,'$.kind'),'private')<>'skip'",
      erfasst: "status='ignored' AND json_extract(decision,'$.kind')='skip'",
    };
    const where = kinds[params.get('art') || ''] ?? "status IN ('booked','ignored')",
      order = ' ORDER BY date DESC, created DESC, id';
    const search = (params.get('q') || '').trim();
    const limit = Math.min(500, Math.max(1, Math.round(Number(params.get('limit')) || 50)));
    if (!search) return { total: count('bank_transactions', where), transactions: rows(where + order + ' LIMIT ?', limit).map(view) };
    const found = rows(where + order)
      .map(view)
      .filter(tx => {
        const { title, what, party, text, decision, result } = tx;
        return matchesSearch(search, tx, [title, what, party, text, decision?.description, decision?.category, result?.number]);
      });
    return { total: found.length, transactions: found.slice(0, limit) };
  }

  /** Buchen läuft über dieselben Wege wie von Hand in der Oberfläche, mit deren Prüfungen. */
  async function send(path: string, init: RequestInit, failed: string): Promise<Row> {
    const request = new Request(origin + path, { method: 'POST', ...init, headers: { Origin: origin, ...init.headers } });
    const response = await worker.fetch(request, { DB: store.DB, BUCKET: store.BUCKET }),
      out = (await response.json()) as Row;
    return response.ok ? out : fail(out.error || failed, response.status);
  }
  async function post(tx: TxRow, d: Decision) {
    const date = tx.date > today() ? today() : tx.date;
    if (d.kind === 'invoice') {
      const body = JSON.stringify({ date, amount: d.amount, idempotencyKey: 'bank-' + tx.id });
      const paid = await send(
        '/api/invoices/' + encodeURIComponent(d.invoiceId!) + '/pay',
        { headers: { 'Content-Type': 'application/json' }, body },
        'Die Zahlung konnte nicht erfasst werden.',
      );
      return { invoiceId: d.invoiceId, number: paid.number, entryId: 'payment:bank-' + tx.id, status: paid.status };
    }
    const gross = Math.abs(tx.amount),
      share = d.share!,
      amount = businessPart(tx.amount, share),
      form = new FormData();
    const source = ['Bankumsatz ' + germanDate(tx.date), tx.party, tx.text].filter(Boolean).join(' · ').slice(0, 900);
    // Den Wortlaut des Anteils liest grossOf wieder ein.
    const note = share < 100 ? `${source} · ${amountText(gross)} €, davon ${share} % geschäftlich` : source;
    const fields = {
      date,
      description: d.description!,
      type: d.kind,
      amount: (amount / 100).toFixed(2),
      category: d.category!,
      note,
      classification: 'operating',
    };
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const { id } = await send('/api/entries', { body: form }, 'Die Buchung ist fehlgeschlagen.');
    return { entryId: id as string, amount };
  }
  async function book(id: string, decision: unknown): Promise<{ kind: Decision['kind']; number?: string }> {
    const tx = row(id);
    if (tx?.status !== 'open') fail('Dieser Umsatz ist schon erledigt.', 409);
    const chosen = validateDecision(decision, tx, openInvoices());
    const d: Decision = chosen.kind === 'expense' && chosen.share === 0 ? { kind: 'private', reason: '0 % geschäftlich' } : chosen;
    // Erst reservieren, dann buchen: So kann derselbe Umsatz nicht zweimal gebucht werden.
    if (!move(id, 'open', isBooked(d) ? 'booking' : 'ignored', { decision: d })) fail('Dieser Umsatz wird gerade gebucht.', 409);
    let result = {};
    if (isBooked(d)) {
      try {
        result = await post(tx, d);
      } catch (e) {
        move(id, 'booking', 'open');
        throw e;
      }
      move(id, 'booking', 'booked', { result });
    }
    notes.close(id);
    return { kind: d.kind, ...result };
  }
  return { db, notes, move, all, rows, count, row, openRows, insert, setSuggestion, openInvoices, view, doneList, book };
}
