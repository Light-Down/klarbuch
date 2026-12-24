// Werkzeuge für „Frag Klarbuch“: Claude fragt gezielt nach, Klarbuch sucht und rechnet (nur lesen).
// Summen, Anzahlen und Gruppen entstehen immer hier und nie im Sprachmodell. So stimmen sie auf den Cent, und statt aller
// Buchungen gehen nur die Zahlen hinaus, die für die Frage nötig sind.
// Neues Werkzeug? Nur, wenn es nichts schreibt: Jeder Aufruf läuft auf der Leseverbindung (store.readOnly).
import type Anthropic from '@anthropic-ai/sdk';
import { fail } from '../app/common.ts';
import { currentDb, berlinDate, type Row, type Store } from '../store/storage.ts';
import { CATEGORIES, INTERVALS, merchantOf, perMonth } from '../finance/finance.ts';
import { grossOf } from '../bank/match.ts';
import { hasTable, parseJson } from './assist.ts';

const MAX_ROWS = 40, MAX_GROUPS = 25;
const number = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const eur = (cents: number) => number.format(cents / 100) + ' €';
const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const plain = (value: unknown) =>
  String(value ?? '').toLowerCase().replace(/[äöüß]/g, letter => letters[letter]!).replace(/[^a-z0-9]+/g, ' ').trim();
const clip = (value: unknown, length: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, length);
const total = (rows: Row[], of = (row: Row): number => row.amount) => rows.reduce((sum, row) => sum + of(row), 0);
const line = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' | ');
const span = (rows: { date: string }[], none: string) => rows.length ? rows.at(-1)!.date + ' bis ' + rows[0]!.date : none;
const areas: Record<string, string> = CATEGORIES;
const area = (row: Row) => areas[row.category] || 'Sonstiges';
const month = (row: Row): string => row.date.slice(0, 7);

// ---- Beschreibung für Claude ----
const day = (text: string) => ({ type: 'string', description: text + ' (JJJJ-MM-TT)' });
const choice = (...values: string[]) => ({ type: 'string', enum: values });
const search = {
  von: day('Erster Tag'), bis: day('Letzter Tag, einschließlich'),
  text: { type: 'string', description: 'Suchwörter, z. B. ein Anbieter. Alle Wörter müssen vorkommen, Groß-/Kleinschreibung ist egal.' },
};
const tool = (name: string, description: string, properties: Record<string, { type: string; description?: string; enum?: string[] }>) =>
  ({ name, description, input_schema: { type: 'object', additionalProperties: false, properties } }) satisfies Anthropic.Tool;

export const TOOLS = [
  tool('buchungen', 'Gebuchte Einnahmen und Ausgaben des Geschäfts suchen, zählen und summieren. Richtig für alle Fragen nach Ausgaben, Einnahmen, Gewinn, Kategorien, Anbietern und fehlenden Belegen. Liefert Anzahl, Summe, auf Wunsch Gruppen, und die einzelnen Buchungen (neueste zuerst, höchstens ' + MAX_ROWS + '). „gebucht“ ist der geschäftliche Anteil, „voller Betrag“ der ganze Rechnungsbetrag.', {
    ...search, art: choice('ausgabe', 'einnahme'), kategorie: { type: 'string', description: 'Genau eine Kategorie aus der Übersicht.' },
    ohne_beleg: { type: 'boolean', description: 'Nur Buchungen ohne Beleg.' }, gruppieren: choice('kategorie', 'anbieter', 'monat'),
  }),
  tool('rechnungen', 'Rechnungen an Kunden mit Betrag, bezahlt, offen, Fälligkeit und Zahltagen. Richtig für Fragen wie „Wer schuldet mir Geld?“, „Wer zahlt spät?“ oder nach einem Kunden.', {
    ...search, stand: choice('alle', 'offen', 'ueberfaellig', 'bezahlt'),
  }),
  tool('bankumsaetze', 'Umsätze des Girokontos, auch private. Richtig für Fragen nach Abbuchungen, privaten Ausgaben und dem, was unter Bankkonto noch wartet. Geschäftliche Ausgaben fragst du mit „buchungen“ ab, sonst zählst du doppelt.', {
    ...search, richtung: choice('ausgang', 'eingang'), stand: choice('offen', 'gebucht', 'aussortiert'),
    gruppieren: choice('bereich', 'haendler', 'monat'),
  }),
  tool('abos', 'Laufende Abos, Verträge und regelmäßige Eingänge laut Konto, mit Betrag, Rhythmus, Kosten je Monat und nächster Abbuchung.', {}),
  tool('steuern', 'Steuerschätzung für ein Jahr: Gewinn, geschätzte Steuer, Rücklage, Umsatz und Kleinunternehmergrenze.', { jahr: { type: 'integer' } }),
  tool('offene_punkte', 'Was in Klarbuch noch zu tun ist: wartende Belege und Bankumsätze, offene Rückfragen, Ausgaben ohne Beleg.', {}),
];

// ---- Filter und Gruppen, für alle Listen gleich ----
/** Zeitraum und Suchwörter aus der Anfrage. fields: Text einer Zeile, in dem gesucht wird. */
function filter<T extends Row>(rows: T[], { von, bis, text }: Row, fields: (row: T) => string) {
  for (const date of [von, bis]) if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Datum bitte als JJJJ-MM-TT.');
  const words = plain(text).split(' ').filter(Boolean);
  return rows.filter(row => {
    if ((von && row.date < von) || (bis && row.date > bis)) return false;
    const found = plain(fields(row)), tight = found.replaceAll(' ', '');
    return words.every(word => found.includes(word) || tight.includes(word));
  });
}
function groups(rows: Row[], keyOf: (row: Row) => string, byName: boolean) {
  const list = [...Map.groupBy(rows, keyOf)].map(([name, found]) => ({ name, anzahl: found.length, cents: total(found) }))
    .sort((a, b) => byName ? a.name.localeCompare(b.name) : Math.abs(b.cents) - Math.abs(a.cents));
  const rest = list.splice(MAX_GROUPS);
  if (rest.length) list.push({ name: rest.length + ' weitere', anzahl: total(rest, g => g.anzahl), cents: total(rest, g => g.cents) });
  return list.map(({ name, anzahl, cents }) => ({ name, anzahl, summe: eur(cents) }));
}
const listed = <T extends Row>(rows: T[], show: (row: T) => string) => ({
  zeilen: rows.slice(0, MAX_ROWS).map(show),
  ...(rows.length > MAX_ROWS && { hinweis: 'Gezeigt sind die ' + MAX_ROWS + ' neuesten. Summen und Gruppen enthalten alle.' }),
});

const vendor = (entry: Row): string => merchantOf({ party: entry.description.split(/\s[–—|-]\s|[|:(]/)[0], text: '' }).name;
const booked = (rows: Row[]) => ({ anzahl: rows.length, gebucht: eur(total(rows)), voller_betrag: eur(total(rows, row => grossOf(row).gross)) });
function sums(rows: Row[]) {
  const out = rows.filter(row => row.type === 'expense'), income = rows.filter(row => row.type === 'income');
  const assets = out.filter(row => row.classification === 'asset');
  return {
    ...(out.length && { ausgaben: booked(out) }),
    ...(income.length && { einnahmen: { anzahl: income.length, summe: eur(total(income)) } }),
    ...(out.length && income.length && { einnahmen_minus_ausgaben: eur(total(income) - total(out)) }),
    ...(assets.length && { davon_anschaffungen: eur(total(assets)) }),
  };
}

export interface ToolOptions {
  store: Store; origin: string; today?: () => string;
  worker: { fetch(request: Request, env: any): Promise<Response> };
  transactions: () => Row[]; incomeTax: (request: Request) => Promise<Response | null>;
}
export function createAskTools({ store, worker, origin, transactions, incomeTax, today = berlinDate }: ToolOptions) {
  const db = currentDb(store);
  const has = (table: string) => hasTable(db, table);
  const rows = (table: string, sql: string): Row[] => has(table) ? db.prepare(sql.replace('$', table)).all() : [];
  async function read(response: Response): Promise<any> {
    const body: Row | null = await response.json().catch(() => null);
    return response.ok ? body : fail(body?.error || 'Daten konnten nicht geladen werden.', response.status);
  }
  const get = async (path: string) => read(await worker.fetch(new Request(origin + path), { DB: store.DB, BUCKET: store.BUCKET }));

  // ---- Buchungen ----
  const entries = () => rows('entries', `SELECT date,description,type,amount,category,note,file_name,classification FROM $
    WHERE archived=0 AND COALESCE(classification,'')!='private' ORDER BY date DESC,created DESC`);
  const categoriesOf = (list: Row[]): string[] => [...new Set(list.map(entry => entry.category as string))];
  function buchungen(q: Row) {
    const all = entries(), known = categoriesOf(rows('entries', 'SELECT category FROM $ WHERE archived=0 ORDER BY date DESC,created DESC'));
    if (q.kategorie && !known.includes(q.kategorie)) fail('Diese Kategorie gibt es nicht. Vorhanden sind: ' + known.join(', '));
    const type = q.art && (q.art === 'einnahme' ? 'income' : 'expense');
    const chosen = all.filter(e => (!type || e.type === type) && (!q.kategorie || e.category === q.kategorie) && (!q.ohne_beleg || !e.file_name));
    const found = filter(chosen, q, e => e.description + ' ' + e.category + ' ' + vendor(e));
    // Einnahmen und Ausgaben nie in einer Gruppe mischen: Ohne „art“ gibt es sie getrennt.
    const by = { kategorie: (e: Row): string => e.category, anbieter: vendor, monat: month }[q.gruppieren as string];
    const grouped = by && Object.fromEntries([['ausgaben', 'expense'], ['einnahmen', 'income']]
      .map(([name, side]) => [name!, groups(found.filter(e => e.type === side), by, q.gruppieren === 'monat')] as const).filter(([, list]) => list.length));
    return {
      anzahl: found.length, ...sums(found), ...(grouped && { gruppen_nach_gebuchtem_betrag: grouped }),
      ...listed(found, e => {
        const { gross, share } = grossOf(e);
        return [
          e.date, e.type === 'income' ? 'Einnahme' : 'Ausgabe', e.category, clip(e.description, 90), eur(e.amount), ...(share < 100 ? [share + ' % von ' + eur(gross)] : []),
          ...(e.classification === 'asset' ? ['Anschaffung'] : []), ...(e.file_name ? [] : ['ohne Beleg']),
        ].join(' | ');
      }),
    };
  }

  // ---- Rechnungen ----
  async function invoices() {
    const all: Row[] = await get('/api/invoices');
    return all.filter(i => i.number && i.kind !== 'cancellation' && !['draft', 'cancelled'].includes(i.status)).map(i => {
      const { customer = '', date = '', dueDate = '', advances = [] } = parseJson(i.data) || {}, open = i.remaining > 0;
      const payments: Row[] = open ? [] : i.payments || [], last: string | undefined = payments.filter(p => p.kind !== 'refund').map(p => p.date).sort().at(-1);
      return {
        number: i.number as string, customer: customer as string, date: date as string, due: dueDate as string, kind: i.kind as string, amount: i.total as number,
        // Eine Schlussrechnung enthält ihre Anzahlungen. In der Summe zählen die nur einmal.
        own: i.total - total(advances, a => a.total), remaining: Math.max(0, i.remaining), late: open && !!dueDate && dueDate < today(),
        paid: last && ' am ' + last + ' (nach ' + (date ? Math.round((Date.parse(last) - Date.parse(date)) / 864e5) : null) + ' Tagen)',
      };
    }).sort((a, b) => b.date.localeCompare(a.date));
  }
  type Invoice = Awaited<ReturnType<typeof invoices>>[number];
  async function rechnungen(q: Row) {
    const states: Record<string, (i: Invoice) => boolean> = { offen: i => i.remaining > 0, bezahlt: i => i.remaining === 0, ueberfaellig: i => i.late };
    const kinds: Record<string, string> = { advance: 'Anzahlung', final: 'Schlussrechnung' };
    const found = filter((await invoices()).filter(states[q.stand] ?? (() => true)), q, i => i.customer + ' ' + i.number);
    return {
      anzahl: found.length, summe: eur(total(found, i => i.own)), offen: eur(total(found, i => i.remaining)),
      ...listed(found, i => [
        i.number, i.customer, 'vom ' + i.date, 'fällig ' + i.due, ...(kinds[i.kind] ? [kinds[i.kind]] : []), eur(i.amount),
        i.remaining ? 'offen ' + eur(i.remaining) + (i.late ? ', überfällig' : '') : 'bezahlt' + (i.paid || ''),
      ].join(' | ')),
    };
  }

  // ---- Bank ----
  function bankRows() {
    const byId = (list: Row[], key = 'id') => new Map(list.map(row => [row[key], row]));
    const extra = byId(rows('bank_transactions', 'SELECT id,status,decision,result FROM $')), labels = byId(rows('finance_labels', 'SELECT tx_id,label FROM $'), 'tx_id');
    const byEntry = byId(rows('entries', 'SELECT id,date,description,amount FROM $ WHERE archived=0'));
    return transactions().map((tx): Row => {
      const { status, decision, result } = extra.get(tx.id) || {}, d = parseJson(decision), entry = byEntry.get(parseJson(result)?.entryId || d?.entryId);
      const why = status !== 'ignored' ? '' : d?.kind === 'private' ? ' (privat)' : d?.entryId ? ' (schon gebucht)' : '';
      return {
        ...tx, why, state: status === 'booked' ? 'gebucht' : status === 'ignored' ? 'aussortiert' : 'offen', label: labels.get(tx.id)?.label || '',
        entry: entry && 'Buchung ' + entry.date + ' ' + clip(entry.description, 80) + ' ' + eur(entry.amount),
      };
    }).reverse();
  }
  function bankumsaetze(q: Row) {
    const all = bankRows(), direction = { ausgang: 'aus', eingang: 'ein' }[q.richtung as string];
    // Umbuchungen, Rücklastschriften und Vormerkungen sind weder Ausgabe noch Einnahme (Regel der Finanzen).
    const chosen = all.filter(t => (direction ? t.kind === direction : ['ein', 'aus'].includes(t.kind)) && (!q.stand || t.state === q.stand));
    const found = filter(chosen, q, t => [t.name, t.party, t.text, t.label, areas[t.category] || ''].join(' '));
    const out = found.filter(t => t.kind === 'aus').map((t): Row => ({ ...t, amount: -t.amount })), income = found.filter(t => t.kind === 'ein');
    const by = { bereich: area, haendler: (t: Row): string => t.name, monat: month }[q.gruppieren as string];
    const grouped = by && { ausgang: groups(out, by, q.gruppieren === 'monat'), eingang: groups(income, by, q.gruppieren === 'monat') };
    return {
      konto_bekannt: span(all as { date: string }[], 'keine Umsätze'), anzahl: found.length, ausgang: eur(total(out)), eingang: eur(total(income)),
      ...(grouped && { gruppen: grouped }),
      ...listed(found, t => line(t.date, t.name + (t.via ? ' über ' + t.via : ''), clip(t.label, 70), eur(t.amount), area(t), t.state + t.why, t.entry)),
    };
  }

  // ---- Abos ----
  function abos() {
    const all = rows('finance_items', "SELECT * FROM $ WHERE status='active' ORDER BY amount DESC");
    const intervals: Record<string, { label: string }> = INTERVALS;
    const show = (i: Row) => line(
      clip(i.user_name || i.name, 60), area(i), eur(i.amount) + ' ' + (intervals[i.interval] || INTERVALS.monthly).label,
      eur(perMonth(i)) + ' je Monat', i.next_due && 'nächstes Mal ' + i.next_due, i.business ? 'geschäftlich' : 'privat',
    );
    const out = all.filter(i => i.direction === 'out'), business = out.filter(i => i.business);
    return {
      anzahl: out.length, kosten_je_monat: eur(total(out, perMonth)), davon_geschaeftlich: eur(total(business, perMonth)),
      posten: out.map(show), regelmaessige_eingaenge: all.filter(i => i.direction === 'in').map(show),
    };
  }

  // ---- Steuern ----
  async function steuern(q: Row) {
    const year = q.jahr ?? Number(today().slice(0, 4));
    if (!Number.isInteger(year)) fail('Bitte ein Jahr angeben.');
    const income = incomeTax(new Request(origin + '/api/local/income-tax?year=' + year)).then(response => response && read(response));
    const [vat, tax] = await Promise.all([get('/api/tax?year=' + year), income]), result = tax?.result;
    const show = (s: Row) => ({
      ...(result.scenarios.length > 1 && { minijob: s.id === 'flat' ? 'pauschal versteuert' : 'individuell versteuert' }),
      steuer_gesamt: eur(s.withBusiness.total), davon_durch_das_geschaeft: eur(s.additionalBusinessTax),
      noch_zuruecklegen: eur(s.reserve), je_monat: eur(s.monthlyReserve),
    });
    return {
      jahr: year, umsatz: eur(vat.current), kleinunternehmergrenze: eur(vat.limit),
      ...(result && {
        gewinn: eur(result.profit), varianten: result.scenarios.map(show), vollstaendig: result.complete, hinweise: (result.warnings || []).slice(0, 5),
      }),
    };
  }

  // ---- Offene Punkte ----
  function offenePunkte() {
    const missing = entries().filter(e => e.type === 'expense' && !e.file_name);
    const questions = [
      ...rows('ai_notes', "SELECT title FROM $ WHERE kind='frage' AND status='open' ORDER BY created DESC LIMIT 10"),
      ...rows('finance_questions', "SELECT title FROM $ WHERE status='open' ORDER BY created DESC LIMIT 10"),
    ];
    return {
      belege_warten_unter_belege: rows('receipt_drafts', "SELECT 1 FROM $ WHERE status IN ('ready','error')").length,
      bankumsaetze_warten_unter_bankkonto: rows('bank_transactions', "SELECT 1 FROM $ WHERE status='open'").length,
      rueckfragen: questions.map(note => clip(note.title, 140)),
      ausgaben_ohne_beleg: {
        anzahl: missing.length, summe: eur(total(missing)),
        zeilen: missing.slice(0, 10).map(e => [e.date, clip(e.description, 80), eur(e.amount)].join(' | ')),
      },
    };
  }

  const run: Record<string, (q: Row) => unknown> = { buchungen, rechnungen, bankumsaetze, abos, steuern, offene_punkte: offenePunkte };
  /** Führt ein Werkzeug auf der Leseverbindung aus. Schreiben ist dort technisch unmöglich. */
  async function call(name: string, input?: unknown) {
    const described = TOOLS.find(t => t.name === name), q: Row = input && typeof input === 'object' ? input : {};
    if (!described) fail('Dieses Werkzeug gibt es nicht.');
    for (const [key, { enum: allowed }] of Object.entries(described.input_schema.properties))
      if (allowed && q[key] !== undefined && !allowed.includes(q[key])) fail('Erlaubt sind: ' + allowed.join(', '));
    return store.readOnly(async () => run[name]!(q));
  }

  /** Überblick, der bei jeder Frage mitgeht. Er beantwortet die häufigsten Fragen schon ohne Werkzeug. */
  const overview = () => store.readOnly(async () => {
    const now = today(), year = Number(now.slice(0, 4)), all = entries();
    const current = all.filter(e => e.date.startsWith(String(year))), previous = all.filter(e => e.date.startsWith(String(year - 1)));
    const open = (await invoices()).filter(i => i.remaining > 0), bank = rows('bank_transactions', 'SELECT date FROM $ ORDER BY date DESC');
    const byCategory = (type: string) => {
      const side = current.filter(e => e.type === type);
      return categoriesOf(side).sort().map(kategorie => ({ kategorie, ...booked(side.filter(e => e.category === kategorie)) }));
    };
    return {
      heute: now, wochentag: new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: 'UTC' }).format(new Date(now + 'T12:00:00Z')),
      buchungen_vorhanden: span(all as { date: string }[], 'keine'),
      ['jahr_' + year]: { ...sums(current), ausgaben_je_kategorie: byCategory('expense'), einnahmen_je_kategorie: byCategory('income') },
      ...(previous.length && { ['jahr_' + (year - 1)]: sums(previous) }), alle_kategorien: categoriesOf(all).sort(),
      offene_rechnungen: { anzahl: open.length, offen: eur(total(open, i => i.remaining)), ueberfaellig: open.filter(i => i.late).length },
      bankumsaetze_vorhanden: span(bank as { date: string }[], 'keine'),
    };
  });
  return { call, overview };
}
