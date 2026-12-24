// @ts-nocheck
// Werkzeuge für „Frag Klarbuch“: Claude fragt gezielt nach, Klarbuch sucht und rechnet (nur lesen).
// Summen, Anzahlen und Gruppen entstehen immer hier und nie im Sprachmodell. So stimmen sie auf den Cent, und statt aller
// Buchungen gehen nur die Zahlen hinaus, die für die Frage nötig sind.
// Neues Werkzeug? Nur, wenn es nichts schreibt: Jeder Aufruf läuft auf der Leseverbindung (store.readOnly).
import { fail } from '../app/common.ts';
import { currentDb, berlinDate } from '../store/storage.ts';
import { CATEGORIES, INTERVALS, merchantOf, perMonth } from '../finance/finance.ts';
import { grossOf } from '../bank/match.ts';

const MAX_ROWS = 40, MAX_GROUPS = 25;
const number = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const eur = cents => number.format(cents / 100) + ' €';
const plain = v => String(v ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const total = (rows, of = r => r.amount) => rows.reduce((sum, r) => sum + of(r), 0);
const parse = v => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

const day = text => ({ type: 'string', description: text + ' (JJJJ-MM-TT)' });
const span = { von: day('Erster Tag'), bis: day('Letzter Tag, einschließlich') };
const text = { type: 'string', description: 'Suchwörter, z. B. ein Anbieter. Alle Wörter müssen vorkommen, Groß-/Kleinschreibung ist egal.' };
const tool = (name, description, properties) => ({ name, description, input_schema: { type: 'object', additionalProperties: false, properties } });

export const TOOLS = [
  tool('buchungen', 'Gebuchte Einnahmen und Ausgaben des Geschäfts suchen, zählen und summieren. Richtig für alle Fragen nach Ausgaben, Einnahmen, Gewinn, Kategorien, Anbietern und fehlenden Belegen. Liefert Anzahl, Summe, auf Wunsch Gruppen, und die einzelnen Buchungen (neueste zuerst, höchstens ' + MAX_ROWS + '). „gebucht“ ist der geschäftliche Anteil, „voller Betrag“ der ganze Rechnungsbetrag.', {
    ...span, text, art: { type: 'string', enum: ['ausgabe', 'einnahme'] }, kategorie: { type: 'string', description: 'Genau eine Kategorie aus der Übersicht.' },
    ohne_beleg: { type: 'boolean', description: 'Nur Buchungen ohne Beleg.' }, gruppieren: { type: 'string', enum: ['kategorie', 'anbieter', 'monat'] }
  }),
  tool('rechnungen', 'Rechnungen an Kunden mit Betrag, bezahlt, offen, Fälligkeit und Zahltagen. Richtig für Fragen wie „Wer schuldet mir Geld?“, „Wer zahlt spät?“ oder nach einem Kunden.', {
    ...span, text, stand: { type: 'string', enum: ['alle', 'offen', 'ueberfaellig', 'bezahlt'] }
  }),
  tool('bankumsaetze', 'Umsätze des Girokontos, auch private. Richtig für Fragen nach Abbuchungen, privaten Ausgaben und dem, was unter Bankkonto noch wartet. Geschäftliche Ausgaben fragst du mit „buchungen“ ab, sonst zählst du doppelt.', {
    ...span, text, richtung: { type: 'string', enum: ['ausgang', 'eingang'] }, stand: { type: 'string', enum: ['offen', 'gebucht', 'aussortiert'] },
    gruppieren: { type: 'string', enum: ['bereich', 'haendler', 'monat'] }
  }),
  tool('abos', 'Laufende Abos, Verträge und regelmäßige Eingänge laut Konto, mit Betrag, Rhythmus, Kosten je Monat und nächster Abbuchung.', {}),
  tool('steuern', 'Steuerschätzung für ein Jahr: Gewinn, geschätzte Steuer, Rücklage, Umsatz und Kleinunternehmergrenze.', { jahr: { type: 'integer' } }),
  tool('offene_punkte', 'Was in Klarbuch noch zu tun ist: wartende Belege und Bankumsätze, offene Rückfragen, Ausgaben ohne Beleg.', {})
];

export function createAskTools({ store, worker, origin, transactions = () => [], incomeTax = async () => null, today = berlinDate }) {
  const db = currentDb(store);
  const has = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const ok = async response => { const body = await response?.json().catch(() => null); if (!response?.ok) fail(body?.error || 'Daten konnten nicht geladen werden.', response?.status || 503); return body; };
  const get = async path => ok(await worker.fetch(new Request(origin + path), { DB: store.DB, BUCKET: store.BUCKET }));

  // ---- Filter und Gruppen, für alle Listen gleich ----
  const between = ({ von, bis }) => {
    for (const d of [von, bis]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('Datum bitte als JJJJ-MM-TT.');
    return row => (!von || row.date >= von) && (!bis || row.date <= bis);
  };
  const matches = (query, fields) => { const words = plain(query).split(' ').filter(Boolean); return row => { const found = plain(fields(row)), tight = found.replaceAll(' ', ''); return words.every(w => found.includes(w) || tight.includes(w)); }; };
  const oneOf = (value, allowed) => { if (value !== undefined && !allowed.includes(value)) fail('Erlaubt sind: ' + allowed.join(', ')); return value; };
  function groups(rows, keyOf, byName = false) {
    const map = new Map();
    for (const r of rows) { const k = keyOf(r), g = map.get(k) || { name: k, anzahl: 0, cents: 0 }; g.anzahl++; g.cents += r.amount; map.set(k, g); }
    const list = [...map.values()].sort(byName ? (a, b) => a.name.localeCompare(b.name) : (a, b) => Math.abs(b.cents) - Math.abs(a.cents));
    const shown = list.slice(0, MAX_GROUPS), rest = list.slice(MAX_GROUPS);
    return [...shown, ...(rest.length ? [{ name: rest.length + ' weitere', anzahl: total(rest, g => g.anzahl), cents: total(rest, g => g.cents) }] : [])].map(g => ({ name: g.name, anzahl: g.anzahl, summe: eur(g.cents) }));
  }
  const listed = (rows, show) => ({ zeilen: rows.slice(0, MAX_ROWS).map(show), ...(rows.length > MAX_ROWS && { hinweis: 'Gezeigt sind die ' + MAX_ROWS + ' neuesten. Summen und Gruppen enthalten alle.' }) });

  // ---- Buchungen ----
  const entries = () => db.prepare("SELECT date,description,type,amount,category,note,file_name,COALESCE(classification,'operating') classification FROM entries WHERE archived=0 ORDER BY date DESC,created DESC").all();
  const vendor = e => merchantOf({ party: e.description.split(/\s[–—|-]\s|[|:(]/)[0], text: '' }).name;
  const sums = rows => {
    const side = type => { const list = rows.filter(r => r.type === type); return list.length ? { anzahl: list.length, gebucht: eur(total(list)), voller_betrag: eur(total(list, r => grossOf(r).gross)) } : null; };
    const out = side('expense'), income = side('income'), assets = rows.filter(r => r.type === 'expense' && r.classification === 'asset');
    return { ...(out && { ausgaben: out }), ...(income && { einnahmen: { anzahl: income.anzahl, summe: income.gebucht } }), ...(out && income && { einnahmen_minus_ausgaben: eur(total(rows, r => r.type === 'income' ? r.amount : -r.amount)) }), ...(assets.length && { davon_anschaffungen: eur(total(assets)) }) };
  };
  function buchungen(q) {
    oneOf(q.art, ['ausgabe', 'einnahme']); oneOf(q.gruppieren, ['kategorie', 'anbieter', 'monat']);
    const all = entries(), known = [...new Set(all.map(e => e.category))];
    if (q.kategorie && !known.includes(q.kategorie)) fail('Diese Kategorie gibt es nicht. Vorhanden sind: ' + known.join(', '));
    const type = q.art && (q.art === 'einnahme' ? 'income' : 'expense');
    const rows = all.filter(e => e.classification !== 'private' && (!type || e.type === type) && (!q.kategorie || e.category === q.kategorie) && (!q.ohne_beleg || !e.file_name))
      .filter(between(q)).filter(matches(q.text, e => e.description + ' ' + e.category + ' ' + vendor(e)));
    // Einnahmen und Ausgaben nie in einer Gruppe mischen: Ohne „art“ gibt es sie getrennt.
    const by = { kategorie: e => e.category, anbieter: vendor, monat: e => e.date.slice(0, 7) }[q.gruppieren];
    const grouped = by && Object.fromEntries([['expense', 'ausgaben'], ['income', 'einnahmen']].map(([t, name]) => [name, groups(rows.filter(r => r.type === t), by, q.gruppieren === 'monat')]).filter(([, list]) => list.length));
    return { anzahl: rows.length, ...sums(rows), ...(by && { gruppen_nach_gebuchtem_betrag: grouped }), ...listed(rows, e => { const g = grossOf(e); return [e.date, e.type === 'income' ? 'Einnahme' : 'Ausgabe', e.category, clip(e.description, 90), eur(e.amount), ...(g.share < 100 ? [g.share + ' % von ' + eur(g.gross)] : []), ...(e.classification === 'asset' ? ['Anschaffung'] : []), ...(e.file_name ? [] : ['ohne Beleg'])].join(' | '); }) };
  }

  // ---- Rechnungen ----
  async function invoices() {
    const now = today();
    return (await get('/api/invoices')).filter(i => i.number && i.kind !== 'cancellation' && !['draft', 'cancelled'].includes(i.status)).map(i => {
      const d = parse(i.data) || {}, paid = i.remaining <= 0, last = paid ? (i.payments || []).filter(p => p.kind !== 'refund').map(p => p.date).sort().at(-1) : null;
      return { number: i.number, customer: d.customer || '', date: d.date || '', due: d.dueDate || '', kind: i.kind, amount: i.total, own: i.total - total(d.advances || [], a => a.total), remaining: Math.max(0, i.remaining), late: !paid && !!d.dueDate && d.dueDate < now, last, days: last && d.date ? Math.round((Date.parse(last) - Date.parse(d.date)) / 864e5) : null };
    }).sort((a, b) => b.date.localeCompare(a.date));
  }
  // own: Eine Schlussrechnung enthält ihre Anzahlungen. In der Summe zählen die nur einmal.
  async function rechnungen(q) {
    const state = oneOf(q.stand, ['alle', 'offen', 'ueberfaellig', 'bezahlt']) || 'alle';
    const rows = (await invoices()).filter(i => state === 'alle' || (state === 'offen' ? i.remaining > 0 : state === 'bezahlt' ? i.remaining === 0 : i.late)).filter(between(q)).filter(matches(q.text, i => i.customer + ' ' + i.number));
    return { anzahl: rows.length, summe: eur(total(rows, i => i.own)), offen: eur(total(rows, i => i.remaining)), ...listed(rows, i => [i.number, i.customer, 'vom ' + i.date, 'fällig ' + i.due, ...(i.kind === 'advance' ? ['Anzahlung'] : i.kind === 'final' ? ['Schlussrechnung'] : []), eur(i.amount), i.remaining ? 'offen ' + eur(i.remaining) + (i.late ? ', überfällig' : '') : 'bezahlt' + (i.last ? ' am ' + i.last + ' (nach ' + i.days + ' Tagen)' : '')].join(' | ')) };
  }

  // ---- Bank ----
  const bankState = r => r.status === 'booked' ? 'gebucht' : r.status === 'ignored' ? 'aussortiert' : 'offen';
  function bankRows() {
    if (!has('bank_transactions')) return [];
    const extra = new Map(db.prepare('SELECT id,status,decision,result FROM bank_transactions').all().map(r => [r.id, r]));
    const booked = new Map(db.prepare('SELECT id,date,description,amount FROM entries WHERE archived=0').all().map(e => [e.id, e]));
    const labels = has('finance_labels') ? new Map(db.prepare("SELECT tx_id,label FROM finance_labels WHERE label!=''").all().map(r => [r.tx_id, r.label])) : new Map();
    return transactions().map(t => { const r = extra.get(t.id) || {}, d = parse(r.decision), e = booked.get(parse(r.result)?.entryId || d?.entryId); return { ...t, state: bankState(r), entry: e ? 'Buchung ' + e.date + ' ' + clip(e.description, 80) + ' ' + eur(e.amount) : '', why: r.status === 'ignored' ? (d?.kind === 'private' ? 'privat' : d?.entryId ? 'schon gebucht' : '') : '', label: labels.get(t.id) || '' }; }).reverse();
  }
  function bankumsaetze(q) {
    oneOf(q.richtung, ['ausgang', 'eingang']); oneOf(q.stand, ['offen', 'gebucht', 'aussortiert']); oneOf(q.gruppieren, ['bereich', 'haendler', 'monat']);
    const all = bankRows(), found = all.filter(t => (!q.richtung || (q.richtung === 'ausgang') === (t.amount < 0)) && (!q.stand || t.state === q.stand)).filter(between(q)).filter(matches(q.text, t => t.name + ' ' + t.party + ' ' + t.text + ' ' + t.label + ' ' + (CATEGORIES[t.category] || '')));
    // Umbuchungen, Rücklastschriften und Vormerkungen sind weder Ausgabe noch Einnahme (Regel der Finanzen).
    const rows = found.filter(t => ['ein', 'aus'].includes(t.kind)), out = rows.filter(t => t.kind === 'aus'), income = rows.filter(t => t.kind === 'ein');
    const by = { bereich: t => CATEGORIES[t.category] || 'Sonstiges', haendler: t => t.name, monat: t => t.date.slice(0, 7) }[q.gruppieren];
    return {
      konto_bekannt: all.length ? all.at(-1).date + ' bis ' + all[0].date : 'keine Umsätze', anzahl: rows.length, ausgang: eur(-total(out)), eingang: eur(total(income)),
      ...(by && { gruppen: { ausgang: groups(out.map(t => ({ ...t, amount: -t.amount })), by, q.gruppieren === 'monat'), eingang: groups(income, by, q.gruppieren === 'monat') } }),
      ...listed(rows, t => [t.date, t.name + (t.via ? ' über ' + t.via : ''), ...(t.label ? [clip(t.label, 70)] : []), eur(t.amount), CATEGORIES[t.category] || 'Sonstiges', t.state + (t.why ? ' (' + t.why + ')' : ''), ...(t.entry ? [t.entry] : [])].join(' | '))
    };
  }

  // ---- Abos ----
  function abos() {
    const rows = has('finance_items') ? db.prepare("SELECT * FROM finance_items WHERE status='active' ORDER BY amount DESC").all() : [];
    const show = i => [clip(i.user_name || i.name, 60), CATEGORIES[i.category] || 'Sonstiges', eur(i.amount) + ' ' + (INTERVALS[i.interval] || INTERVALS.monthly).label, eur(perMonth(i)) + ' je Monat', i.next_due ? 'nächstes Mal ' + i.next_due : '', i.business ? 'geschäftlich' : 'privat'].filter(Boolean).join(' | ');
    const out = rows.filter(i => i.direction === 'out'), income = rows.filter(i => i.direction === 'in');
    return { anzahl: out.length, kosten_je_monat: eur(total(out, perMonth)), davon_geschaeftlich: eur(total(out.filter(i => i.business), perMonth)), posten: out.map(show), regelmaessige_eingaenge: income.map(show) };
  }

  // ---- Steuern ----
  async function steuern(q) {
    const year = q.jahr ?? Number(today().slice(0, 4)); if (!Number.isInteger(year)) fail('Bitte ein Jahr angeben.');
    const [vat, tax] = await Promise.all([get('/api/tax?year=' + year), incomeTax(new Request(origin + '/api/local/income-tax?year=' + year)).then(r => r && ok(r))]), r = tax?.result;
    return {
      jahr: year, umsatz: eur(vat.current), kleinunternehmergrenze: eur(vat.limit),
      ...(r && { gewinn: eur(r.profit), varianten: r.scenarios.map(s => ({ ...(r.scenarios.length > 1 && { minijob: s.id === 'flat' ? 'pauschal versteuert' : 'individuell versteuert' }), steuer_gesamt: eur(s.withBusiness.total), davon_durch_das_geschaeft: eur(s.additionalBusinessTax), noch_zuruecklegen: eur(s.reserve), je_monat: eur(s.monthlyReserve) })), vollstaendig: r.complete, hinweise: (r.warnings || []).slice(0, 5) })
    };
  }

  // ---- Offene Punkte ----
  function offenePunkte() {
    const count = (table, where) => has(table) ? db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get().n : 0;
    const missing = entries().filter(e => e.type === 'expense' && e.classification !== 'private' && !e.file_name);
    const questions = [...(has('ai_notes') ? db.prepare("SELECT title FROM ai_notes WHERE kind='frage' AND status='open' ORDER BY created DESC LIMIT 10").all() : []), ...(has('finance_questions') ? db.prepare("SELECT title FROM finance_questions WHERE status='open' ORDER BY created DESC LIMIT 10").all() : [])];
    return { belege_warten_unter_belege: count('receipt_drafts', "status IN ('ready','error')"), bankumsaetze_warten_unter_bankkonto: count('bank_transactions', "status='open'"), rueckfragen: questions.map(n => clip(n.title, 140)), ausgaben_ohne_beleg: { anzahl: missing.length, summe: eur(total(missing)), zeilen: missing.slice(0, 10).map(e => [e.date, clip(e.description, 80), eur(e.amount)].join(' | ')) } };
  }

  const run = { buchungen, rechnungen, bankumsaetze, abos, steuern, offene_punkte: offenePunkte };
  /** Führt ein Werkzeug auf der Leseverbindung aus. Schreiben ist dort technisch unmöglich. */
  const call = async (name, input) => { if (!Object.hasOwn(run, name)) fail('Dieses Werkzeug gibt es nicht.'); return store.readOnly(async () => run[name](input && typeof input === 'object' ? input : {})); };

  // Überblick, der bei jeder Frage mitgeht. Er beantwortet die häufigsten Fragen schon ohne Werkzeug.
  const overview = () => store.readOnly(async () => {
    const now = today(), year = now.slice(0, 4), all = entries().filter(e => e.classification !== 'private'), current = all.filter(e => e.date.startsWith(year)), previous = all.filter(e => e.date.startsWith(String(year - 1)));
    const open = (await invoices()).filter(i => i.remaining > 0), bank = has('bank_transactions') ? db.prepare('SELECT MIN(date) first,MAX(date) last FROM bank_transactions').get() : null;
    const byCategory = type => [...new Set(current.filter(e => e.type === type).map(e => e.category))].sort().map(category => { const rows = current.filter(e => e.type === type && e.category === category); return { kategorie: category, anzahl: rows.length, gebucht: eur(total(rows)), voller_betrag: eur(total(rows, e => grossOf(e).gross)) }; });
    return {
      heute: now, wochentag: new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: 'UTC' }).format(new Date(now + 'T12:00:00Z')),
      buchungen_vorhanden: all.length ? all.at(-1).date + ' bis ' + all[0].date : 'keine', ['jahr_' + year]: { ...sums(current), ausgaben_je_kategorie: byCategory('expense'), einnahmen_je_kategorie: byCategory('income') }, ...(previous.length && { ['jahr_' + (year - 1)]: sums(previous) }),
      alle_kategorien: [...new Set(all.map(e => e.category))].sort(), offene_rechnungen: { anzahl: open.length, offen: eur(total(open, i => i.remaining)), ueberfaellig: open.filter(i => i.late).length }, bankumsaetze_vorhanden: bank?.first ? bank.first + ' bis ' + bank.last : 'keine'
    };
  });
  return { call, overview };
}
