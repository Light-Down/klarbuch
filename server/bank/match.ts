// @ts-nocheck
// Abgleich Beleg ↔ Bankumsatz ↔ Buchung: gehört zusammen, was denselben Kauf meint?
// Ein Kauf kommt in Klarbuch bis zu dreimal an: als Rechnung/Quittung per E-Mail (sofort), als Abbuchung
// auf dem Konto (bei PayPal-Lastschrift meist ein bis drei Tage später) und als Buchung. Dieser Abgleich
// führt die drei zusammen, damit nichts doppelt gebucht und nichts doppelt gefragt wird:
//   1. Beleg wartet, Buchung gibt es schon      → Beleg anhängen (oder als Zweitbeleg aussortieren).
//   2. Beleg wartet, Abbuchung ist offen        → einmal buchen, Beleg dran, Abbuchung erledigt.
//   3. Abbuchung ist offen, Buchung gibt es schon → Abbuchung als „schon gebucht“ erledigen.
// Das Konto ist die Quelle der Wahrheit (Marks Vorgabe vom 11.12.2026): Belege aus E-Mails werden nur abgelegt und
// warten im Hintergrund, bis die Abbuchung da ist. Erst dann wird gebucht. Bei Belegen in Fremdwährung kommt der
// Euro-Betrag aus der Abbuchung.
// Verglichen werden Anbieter, Bruttobetrag (auch wenn nur ein Anteil gebucht ist), Datum und gemeinsame
// Nummern (Rechnungs-, Beleg-, Transaktionsnummer). Nur eindeutige Fälle werden erledigt; bleibt ein Beleg
// mehrere Tage ohne Abbuchung, bekommt Mark genau eine Frage.
import { merchantOf } from '../finance/finance.ts';
import { vendorWords, bookingFor, missingFor, fxCandidates } from '../receipts/receipt-ai.ts';
import { berlinDate, currentDb } from '../store/storage.ts';

const DAY = 864e5;
// So lange darf eine Abbuchung nach dem Rechnungsdatum kommen (Vodafone bucht z. B. erst nach ~12 Tagen ab).
export const MATCH_DAYS = 21;
// Ältere Barbelege bucht der Abgleich nicht von allein, die sieht Mark sich an.
const CASH_DAYS = 60;
const day = d => Date.parse(d + 'T12:00:00Z');
const de = d => String(d || '').split('-').reverse().join('.');
const euro = c => (Math.abs(c) / 100).toFixed(2).replace('.', ',') + ' €';
const flat = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
const GENERIC = new Set(['paypal', 'unbekannt', 'software', 'services', 'service', 'galerie', 'bild', 'buchhaltungs', 'europe', 'payments', 'online', 'shop', 'store', 'kontofuhrung', 'entgelte', 'bahn']);

// Bruttobetrag und geschäftlicher Anteil einer Buchung. Bei anteiligen Buchungen steht beides im Vermerk
// („87,56 €, davon 80 % geschäftlich“), sonst ist der gebuchte Betrag der Bruttobetrag.
export function grossOf(entry) {
  const m = String(entry?.note || '').match(/(\d[\d.]*),(\d{2}) €, davon (\d{1,3}) % geschäftlich/);
  if (m) { const gross = Number(m[1].replaceAll('.', '')) * 100 + Number(m[2]), share = Number(m[3]); if (share > 0 && share <= 100 && Math.abs(Math.round(gross * share / 100) - entry.amount) <= 1) return { gross, share }; }
  return { gross: entry.amount, share: 100 };
}

// Nummern, an denen sich ein Kauf wiedererkennen lässt: Rechnungs-, Beleg-, Bestell- und Transaktionsnummern.
// Mandatsreferenz und Gläubiger-ID gehören zum Händler, nicht zum einzelnen Kauf, und zählen deshalb nicht.
export function refsOf(...texts) {
  const out = new Set();
  for (const t of texts) {
    const text = String(t || '').replace(/(Mandatsref\w*|Gl[äa]ubiger-ID|Kundenreferenz)\.?\s*:?\s*\S+/gi, ' ').replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{12,30}\b/g, ' ');
    for (const raw of text.split(/[\s,;:·#()„“"'/]+/)) {
      const token = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').replace(/\.(pdf|png|jpe?g|xml)$/i, '');
      const digits = token.replace(/\D/g, '').length;
      if (digits < 5 || /^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(token) || /^\d{4}-\d{2}-\d{2}/.test(token) || /^\d+[.,]\d{2}$/.test(token)) continue;
      // „Invoice-9BF0758D-19628014“ → auch ohne das vorangestellte Wort.
      const parts = token.split(/[-_.]/), start = parts.findIndex(p => /\d/.test(p));
      const core = flat(parts.slice(start).join(''));
      if (core.length >= 6) out.add(core);
    }
  }
  return out;
}
export const sharedRef = (a, b) => { for (const x of a) if (b.has(x)) return x; return null; };

const hay = (...s) => flat(s.join(' '));
// Wörter, an denen der Händler eines Kontoumsatzes in einer Buchung wiederzufinden ist.
export function merchantWords(tx) {
  const m = merchantOf(tx);
  return String(m.name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !GENERIC.has(w));
}
const vendorIn = (vendor, text) => { const h = flat(text); return vendorWords(vendor).some(w => !GENERIC.has(w) && h.includes(w)); };
const nearest = (list, date) => [...list].sort((a, b) => Math.abs(day(a.date) - day(date)) - Math.abs(day(b.date) - day(date)) || a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)))[0];

// Belegangaben für den Vergleich: Nummern aus Rechnungsnummer, Dateiname und Mail-Betreff.
export const draftRefs = (d, meta = {}) => refsOf(d.invoiceNumber, meta.fileName, meta.subject);
const entryRefs = e => refsOf(e.note, e.description, e.file_name);

// 1. Gibt es zu diesem Beleg schon eine Buchung? (gleicher Anbieter, gleicher Bruttobetrag, Buchung 5 Tage vor
//    bis 12 Tage nach dem Belegdatum; eine gemeinsame Nummer schlägt alles andere.)
export function findEntryForDraft(d, entries, meta = {}) {
  if (d.type !== 'expense' || !(d.gross > 0) || !d.date) return null;
  const refs = draftRefs(d, meta), from = day(d.date) - 5 * DAY, to = day(d.date) + (MATCH_DAYS + 2) * DAY;
  const list = entries.filter(e => e.type === 'expense' && !e.archived && day(e.date) >= from && day(e.date) <= to && (grossOf(e).gross === d.gross || e.amount === d.gross));
  const byRef = list.filter(e => sharedRef(refs, entryRefs(e)));
  if (byRef.length) return { entry: nearest(byRef, d.date), same: true };
  const named = list.filter(e => vendorIn(d.vendor, e.description + ' ' + (e.note || '')));
  const free = named.filter(e => !e.file_key);
  if (free.length) return { entry: nearest(free, d.date), same: false };
  // Buchung mit Beleg, aber ohne gemeinsame Nummer: kann derselbe Kauf sein (Rechnung und Quittung) oder ein
  // zweiter gleicher Kauf. Das entscheidet der Abgleich nicht selbst.
  return named.length ? { entry: nearest(named, d.date), same: false, taken: true } : null;
}

// 2. Offene Abbuchung zu diesem Beleg: gleicher Betrag, Händler im Bankumsatz, 3 Tage vor bis 21 Tage nach dem Belegdatum
//    (Lastschriften kommen oft erst ein, zwei Wochen nach dem Rechnungsdatum).
export function findBankForDraft(d, txs) {
  if (d.type !== 'expense' || !(d.gross > 0) || !d.date) return null;
  const from = day(d.date) - 3 * DAY, to = day(d.date) + MATCH_DAYS * DAY;
  const list = txs.filter(t => t.status === 'open' && t.amount === -d.gross && day(t.date) >= from && day(t.date) <= to && vendorIn(d.vendor, t.party + ' ' + t.text));
  return list.length ? nearest(list, d.date) : null;
}

// 3. Buchung zu einer offenen Abbuchung: gleicher Bruttobetrag, Händler in der Buchung, Buchung 21 Tage vor bis
//    3 Tage nach der Abbuchung, und noch mit keinem anderen Bankumsatz verbunden. openTxs: alle offenen Umsätze,
//    damit zwei gleiche Käufe (zwei Abbuchungen, zwei Buchungen) nicht als Doppelbuchung gelten.
export function findEntryForTx(tx, entries, linked = new Set(), openTxs = [tx]) {
  if (!(tx.amount < 0)) return null;
  const words = merchantWords(tx); if (!words.length) return null;
  const amount = -tx.amount, from = day(tx.date) - MATCH_DAYS * DAY, to = day(tx.date) + 3 * DAY;
  const list = entries.filter(e => e.type === 'expense' && !e.archived && !linked.has(e.id) && day(e.date) >= from && day(e.date) <= to && grossOf(e).gross === amount && words.some(w => hay(e.description, e.note).includes(w)));
  if (!list.length) return null;
  const key = merchantOf(tx).key;
  const siblings = openTxs.filter(t => t.amount === tx.amount && Math.abs(day(t.date) - day(tx.date)) <= 3 * DAY && merchantOf(t).key === key).length || 1;
  // Mehr passende Buchungen als Abbuchungen: wahrscheinlich doppelt gebucht. Nicht selbst entscheiden.
  if (list.length > siblings) return { entries: list, double: true, debits: siblings };
  return { entry: nearest(list, tx.date) };
}

// Wie Mark diesen Händler zuletzt gebucht hat (aus erledigten Bankumsätzen). Daraus wird ein Vorschlag,
// damit die KI nicht noch einmal fragt, was Mark schon entschieden hat.
export function historySuggestion(tx, past) {
  const key = merchantOf(tx).key;
  if (!key || GENERIC.has(key) || tx.amount >= 0) return null;
  const same = past.filter(p => p.amount < 0 && p.decision && ['expense', 'private'].includes(p.decision.kind) && merchantOf(p).key === key).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  if (!same.length) return null;
  const sig = p => p.decision.kind === 'private' ? 'private' : 'expense|' + p.decision.category + '|' + p.decision.share;
  if (new Set(same.map(sig)).size !== 1) return null;
  const last = same[0], n = same.length, when = n === 1 ? 'Wie am ' + de(last.date) + ' gebucht' : 'Wie die letzten ' + n + ' Male gebucht';
  if (last.decision.kind === 'private') return { kind: 'private', reason: when + ': privat.', confidence: 'hoch', source: 'verlauf' };
  return { kind: 'expense', description: String(last.decision.description || '').slice(0, 150), category: last.decision.category, share: last.decision.share, reason: when + ' (' + last.decision.share + ' % geschäftlich).', confidence: 'hoch', source: 'verlauf' };
}

// Sätze der KI über ein Buchungsdatum „nach heute“ sind kein Hinweis: Die Bank meldet Lastschriften oft mit dem
// Buchungstag von morgen oder übermorgen. Solche Sätze fliegen aus der Notiz, solange das Datum plausibel ist.
export function dropDateRemark(note, txDate, today) {
  if (!note || !txDate || day(txDate) - day(today) > 5 * DAY || day(txDate) <= day(today)) return note || '';
  const iso = txDate, german = de(txDate), short = german.slice(0, 6);
  return String(note).split(/(?<=[.!?])\s+/).filter(s => !(/(datum|gebucht|buchung|wertstellung)/i.test(s) && (/(nach heute|zukunft|künftig|noch nicht|morgen|später als heute|vorausdatiert|vordatiert)/i.test(s) || s.includes(iso) || s.includes(german) || s.includes(short)))).join(' ').replace(/^(Außerdem|Zudem|Und)\s+/i, '').trim();
}

// Vorschlag für den Umsatz eines Kaufhauses, sobald der Beleg die Ware nennt. Nie automatisch.
export const mixedSuggestion = (d, rule) => rule.work
  ? { kind: 'expense', description: String(d.description || d.vendor).slice(0, 80), category: d.category || 'Material & Waren', share: d.share > 0 ? d.share : 100, reason: rule.reason + '. Bitte selbst entscheiden (sonst privat).', confidence: 'niedrig', source: 'regel', auto: false, ask: true }
  : { kind: 'private', reason: rule.reason + (d.description ? ': ' + String(d.description).slice(0, 120) : '') + '. Vermutlich privat, bitte kurz prüfen.', confidence: 'niedrig', source: 'regel', auto: false, ask: true };

export function createMatcher({ store, receiptAi, reconcile = async () => {}, today = berlinDate, now = () => Date.now(), waitDays = MATCH_DAYS }) {
  const db = currentDb(store);
  const has = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const stamp = () => new Date(now()).toISOString();
  const addNote = (kind, title, text, txId = null) => db.prepare('INSERT INTO ai_notes (id,created,kind,title,text,tx_id,status,updated) VALUES (?,?,?,?,?,?,?,?)').run([...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join(''), stamp(), kind, String(title).slice(0, 160), String(text).slice(0, 1500), txId, kind === 'frage' ? 'open' : 'done', stamp());
  const closeNotes = txId => db.prepare("UPDATE ai_notes SET status='done',updated=? WHERE tx_id=? AND status='open'").run(stamp(), txId);
  const entriesNear = (date, before, after) => db.prepare("SELECT id,date,description,type,amount,category,note,file_key,file_name,archived FROM entries WHERE archived=0 AND type='expense' AND date BETWEEN ? AND ? AND id NOT LIKE 'invpay:%' AND id NOT LIKE 'payment:%'").all(new Date(day(date) - before * DAY).toISOString().slice(0, 10), new Date(day(date) + after * DAY).toISOString().slice(0, 10));
  const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
  // Buchungen, die schon an einem Bankumsatz hängen (gebucht oder als „schon gebucht“ verbunden).
  function linkedEntries() {
    const out = new Set();
    for (const r of db.prepare("SELECT decision,result FROM bank_transactions WHERE status IN ('booked','ignored')").all()) { const a = parse(r.result)?.entryId, b = parse(r.decision)?.entryId; if (a) out.add(a); if (b) out.add(b); }
    return out;
  }
  const asked = new Set();
  const askOnce = (key, title, text, txId = null) => {
    const k = 'abgleich/gefragt/' + key;
    if (asked.has(k) || db.prepare('SELECT 1 FROM settings WHERE key=?').get(k)) return false;
    asked.add(k);
    try { db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').run(k, JSON.stringify({ at: stamp() })); } catch {}
    addNote('frage', title, text, txId); return true;
  };

  // Wie hoch war der geschäftliche Anteil bei diesem Anbieter zuletzt? Maßgeblich ist die jüngste Buchung, egal
  // ob sie aus der Bank, aus einem Beleg oder von Hand kam.
  function lastShare(vendor) {
    const rows = db.prepare("SELECT description,note,amount FROM entries WHERE archived=0 AND type='expense' AND date>=? ORDER BY date DESC, created DESC LIMIT 800").all(new Date(day(today()) - 400 * DAY).toISOString().slice(0, 10));
    const e = rows.find(x => vendorIn(vendor, x.description + ' ' + (x.note || '')));
    return e ? grossOf(e).share : null;
  }

  // Belege aus E-Mails mit 0 % geschäftlich werden nicht gebucht, sondern als „privat“ abgelegt (zurückholbar).
  // Ausnahme: Beim selben Anbieter wurde bisher ein geschäftlicher Anteil gebucht. Dann entscheidet Mark.
  // Belege, die Mark von Hand hochlädt oder zurückgeholt hat, bleiben stehen.
  // Ein Scan wird nur abgelegt, wenn der Kommentar ausdrücklich „privat“ sagt.
  const fileable = r => r.d?.type === 'expense' && r.d.share === 0 && (r.from.kind === 'mail' || (r.from.kind === 'scan' && r.x?.shareFromComment)) && !r.from.restored && !r.x?.rule?.mixed;
  // Anteil fürs Buchen: Marks Wort zum Scan, sonst feste Regel, sonst wie zuletzt bei diesem Anbieter, sonst der Vorschlag.
  const shareFor = (r, d) => r.x.shareFromComment || r.from.shareByHand ? d.share : r.x.rule?.kind === 'business' ? r.x.rule.share : lastShare(d.vendor) ?? d.share;
  function fileZero(r, summary) {
    const hist = r.x?.rule?.kind === 'private' || r.x?.shareFromComment ? null : lastShare(r.d.vendor);
    if (hist > 0) {
      if (askOnce('privat-oder-nicht/' + r.id, 'Privat oder geschäftlich: ' + (r.d.vendor || r.file_name), 'Die KI hält „' + (r.d.description || r.file_name) + '“ (' + euro(r.d.gross) + ') für privat, bei diesem Anbieter hast du zuletzt aber ' + hist + ' % geschäftlich gebucht. Der Beleg liegt unter Belege → Einlesen.')) summary.questions++;
      return false;
    }
    const reason = r.x?.rule?.kind === 'private' ? 'Privat laut deiner Regel: ' + r.x.rule.reason + '. Nicht gebucht.' : r.x?.shareFromComment ? 'Privat laut deinem Kommentar. Nicht gebucht.' : 'Privat (0 % geschäftlich), nicht gebucht.' + (r.x?.shareReason ? ' ' + r.x.shareReason : '');
    if (receiptAi.filePrivate(r.id, reason)) summary.private++;
    return true;
  }

  async function drafts(summary) {
    const all = db.prepare("SELECT id,created,file_name,extraction,draft,origin,version FROM receipt_drafts WHERE status='ready' ORDER BY created").all()
      .map(r => ({ ...r, d: parse(r.draft), x: parse(r.extraction), from: parse(r.origin) || {} }));
    const bookable = r => r.d && r.x?.isReceipt && r.d.type === 'expense' && r.d.date && (r.d.gross > 0 || (r.x.currency && r.x.currency !== 'EUR' && r.x.gross > 0));
    // Kein Beleg, kein Betrag oder kein Datum: lässt sich ohnehin nicht buchen. Bei 0 % gleich ablegen.
    for (const r of all) if (!bookable(r) && fileable(r)) fileZero(r, summary);
    const rows = all.filter(bookable)
      // Die Rechnung zuerst, die Quittung zum selben Kauf wird danach als Zweitbeleg erkannt.
      .sort((a, b) => (/quittung/i.test(a.x.documentType || '') ? 1 : 0) - (/quittung/i.test(b.x.documentType || '') ? 1 : 0) || a.created.localeCompare(b.created));
    for (const r of rows) {
      let { d } = r; const meta = { fileName: r.file_name, subject: r.from.subject };
      try {
        // Fremdwährung: Der Euro-Betrag ist das, was wirklich abgebucht wurde. Genau eine passende Abbuchung → übernehmen.
        if (!(d.gross > 0)) {
          const near = has('bank_transactions') ? db.prepare("SELECT id,date,amount,party,text,status FROM bank_transactions WHERE date BETWEEN date(?, '-3 day') AND date(?, '+11 day')").all(d.date, d.date) : [];
          const hits = fxCandidates(d, r.x, near); if (hits.length !== 1) continue;
          const filled = { ...d, gross: hits[0].amount, note: ('Euro-Betrag vom Kontoumsatz am ' + de(hits[0].date) + ' (Beleg: ' + (r.x.gross / 100).toFixed(2).replace('.', ',') + ' ' + r.x.currency + ')' + (d.note ? ' · ' + d.note : '')).slice(0, 300) };
          if (db.prepare("UPDATE receipt_drafts SET draft=?,updated=?,version=version+1 WHERE id=? AND version=? AND status='ready'").run(JSON.stringify(filled), stamp(), r.id, r.version).changes !== 1) continue;
          d = filled; r.version++;
        }
        const hit = findEntryForDraft(d, entriesNear(d.date, 5, MATCH_DAYS + 2), meta);
        if (hit && !hit.entry.file_key) {
          const e = await receiptAi.attachTo(r.id, hit.entry.id, 'Beleg automatisch angehängt: gleicher Anbieter und Betrag' + (hit.same ? ', gleiche Nummer' : ''));
          addNote('gebucht', 'Beleg angehängt: ' + e.description, (d.vendor || 'Beleg') + ' ' + euro(d.gross) + ' vom ' + de(d.date) + ' gehört zur Buchung vom ' + de(e.date) + (grossOf(e).share < 100 ? ' (gebucht sind ' + grossOf(e).share + ' %, also ' + euro(e.amount) + ')' : '') + '. Die Buchung hat jetzt ihren Beleg.');
          summary.attached++; continue;
        }
        if (hit?.same) {
          receiptAi.discard(r.id);
          addNote('gebucht', 'Zweitbeleg aussortiert: ' + (d.vendor || r.file_name), '„' + r.file_name + '“ gehört zum selben Kauf wie die Buchung „' + hit.entry.description + '“ vom ' + de(hit.entry.date) + ', die schon einen Beleg hat. Nichts doppelt gebucht.');
          summary.discarded++; continue;
        }
        if (fileable(r) && fileZero(r, summary)) continue;
        // Bar bezahlt (nur Scans): Auf dem Konto kommt nie etwas an, also gleich buchen. Nicht bei unsicher gelesenen oder
        // alten Belegen und nicht, wenn es rund um den Tag schon eine Buchung über denselben Betrag gibt.
        if (r.x.paidCash) {
          const share = shareFor(r, d), draft = { ...d, share, note: ['Bar bezahlt', d.note].filter(Boolean).join(' · ').slice(0, 300) }, amount = bookingFor(draft).amount;
          const sure = r.x.confidence === 'hoch' && r.x.rule?.kind !== 'ask' && share > 0 && !missingFor(draft).length && day(today()) - day(d.date) <= CASH_DAYS * DAY;
          if (!sure || hit || entriesNear(d.date, 4, 4).some(e => e.amount === amount || grossOf(e).gross === d.gross)) continue;
          if (db.prepare('UPDATE receipt_drafts SET draft=?,updated=?,version=version+1 WHERE id=? AND version=? AND status=?').run(JSON.stringify(draft), stamp(), r.id, r.version, 'ready').changes !== 1) continue;
          await receiptAi.accept(r.id);
          addNote('gebucht', (d.vendor || 'Beleg') + ': ' + euro(amount) + ' bar gebucht', 'Gescannter Beleg vom ' + de(d.date) + ' über ' + euro(d.gross) + ', bar bezahlt' + (share < 100 ? ', ' + share + ' % geschäftlich' : '') + '. Falls das nicht stimmt: Buchung unter Buchungen ändern.');
          summary.booked++; continue;
        }
        // Buchung mit anderem Beleg (hit.taken): Das kann ein zweiter gleicher Kauf sein. Dann gibt es dazu eine eigene Abbuchung.
        let tx = has('bank_transactions') ? findBankForDraft(d, db.prepare("SELECT id,date,amount,party,text,status FROM bank_transactions WHERE status='open' AND amount<0").all()) : null;
        // Der Kontoumsatz eines Kaufhauses wurde schon als privat aussortiert, bevor der Beleg das Arbeitsmittel gezeigt hat:
        // wieder öffnen und einmal fragen. Selbst entschiedene Umsätze (ohne Regel) bleiben, wie sie sind.
        if (!tx && r.x.rule?.mixed && has('bank_transactions')) {
          const old = findBankForDraft(d, db.prepare("SELECT id,date,amount,party,text,suggestion,'open' status FROM bank_transactions WHERE status='ignored' AND amount<0 AND json_extract(decision,'$.kind')='private' AND json_extract(suggestion,'$.source')='regel'").all());
          // Mark hat den Umsatz als privat bestätigt oder nichts spricht dagegen: dann ist auch der Beleg erledigt.
          if (old && (parse(old.suggestion)?.ask || !r.x.rule.work)) { if (receiptAi.filePrivate(r.id, 'Die Abbuchung ist als privat erledigt. Nicht gebucht.')) summary.private++; continue; }
          if (old && askOnce('rueckfrage/' + r.id, r.x.rule.reason + ': ' + (d.description || r.file_name), euro(d.gross) + ' vom ' + de(d.date) + '. Die Abbuchung hatte ich als privat aussortiert. Ich habe sie wieder geöffnet, weil der Kauf nach Arbeitsmaterial aussieht. Geschäftlich oder privat?', old.id)) {
            db.prepare("UPDATE bank_transactions SET status='open',decision=NULL,suggestion=?,updated=?,version=version+1 WHERE id=? AND status='ignored'").run(JSON.stringify(mixedSuggestion(d, r.x.rule)), stamp(), old.id); summary.questions++;
          }
          if (old) continue;
        }
        // Die Abbuchung liegt schon als privat aussortiert da, der Kommentar zum Scan sagt aber geschäftlich: Marks Wort gilt.
        if (!tx && r.x.shareFromComment && d.share > 0 && r.x.confidence === 'hoch' && !missingFor(d).length && has('bank_transactions')) {
          const old = findBankForDraft(d, db.prepare("SELECT id,date,amount,party,text,'open' status FROM bank_transactions WHERE status='ignored' AND amount<0 AND json_extract(decision,'$.kind')='private'").all());
          if (old && db.prepare("UPDATE bank_transactions SET status='open',decision=NULL,updated=?,version=version+1 WHERE id=? AND status='ignored'").run(stamp(), old.id).changes === 1) tx = old;
        }
        if (tx) {
          // Kaufhaus: Der Beleg nennt die Ware, also steht sie auch beim offenen Umsatz. Ohne Arbeitsmittel reicht das.
          if (r.x.rule?.mixed) {
            const next = JSON.stringify(mixedSuggestion(d, r.x.rule));
            db.prepare("UPDATE bank_transactions SET suggestion=?,updated=?,version=version+1 WHERE id=? AND status='open' AND suggestion IS NOT ?").run(next, stamp(), tx.id, next);
            if (!r.x.rule.work) continue;
          }
          // Kamera, Technik u. Ä.: nie von allein buchen, einmal nachfragen.
          if (r.x.rule?.kind === 'ask') { if (askOnce('rueckfrage/' + r.id, r.x.rule.reason + ': geschäftlich? ' + (d.vendor || r.file_name), euro(d.gross) + ' vom ' + de(d.date) + ' („' + (d.description || r.file_name) + '“). Die Abbuchung ist da. Wenn es fürs Geschäft ist, unter Belege → Einlesen buchen, sonst dort „Privat ablegen“.', tx.id)) summary.questions++; continue; }
          if ((r.x.confidence !== 'hoch' && r.x.rule?.kind !== 'business') || missingFor(d).length) continue;
          const share = shareFor(r, d);
          if (!(share > 0)) continue;
          const draft = { ...d, share, note: [/Kontoumsatz am/.test(d.note || '') ? '' : 'Bankumsatz ' + de(tx.date), merchantOf(tx).via ? 'über ' + merchantOf(tx).via : '', d.note].filter(Boolean).join(' · ').slice(0, 300) };
          if (db.prepare('UPDATE receipt_drafts SET draft=?,updated=?,version=version+1 WHERE id=? AND version=? AND status=?').run(JSON.stringify(draft), stamp(), r.id, r.version, 'ready').changes !== 1) continue;
          // Erst den Bankumsatz reservieren, dann buchen: so kann derselbe Umsatz nicht zweimal gebucht werden.
          const decision = { kind: 'expense', description: draft.description, category: draft.category, share, via: 'beleg' };
          if (db.prepare("UPDATE bank_transactions SET status='booking',decision=?,updated=?,version=version+1 WHERE id=? AND status='open'").run(JSON.stringify(decision), stamp(), tx.id).changes !== 1) continue;
          let entryId;
          try { entryId = await receiptAi.accept(r.id); }
          catch (e) { db.prepare("UPDATE bank_transactions SET status='open',decision=NULL,updated=?,version=version+1 WHERE id=? AND status='booking'").run(stamp(), tx.id); throw e; }
          db.prepare("UPDATE bank_transactions SET status='booked',result=?,updated=?,version=version+1 WHERE id=?").run(JSON.stringify({ entryId, amount: bookingFor(draft).amount, draftId: r.id }), stamp(), tx.id);
          closeNotes(tx.id);
          addNote('gebucht', (d.vendor || 'Beleg') + ': ' + euro(bookingFor(draft).amount) + ' gebucht', 'Beleg vom ' + de(d.date) + ' und Abbuchung vom ' + de(tx.date) + ' über ' + euro(d.gross) + ' gehören zusammen. Einmal gebucht als „' + draft.description + '“' + (share < 100 ? ', ' + share + ' % geschäftlich' + (r.x.shareFromComment ? ' laut deinem Kommentar' : r.from.shareByHand ? '' : ' wie zuletzt bei diesem Anbieter') : '') + ', der Beleg hängt dran. Falls das nicht stimmt: Buchung unter Buchungen ändern.', tx.id);
          summary.booked++; continue;
        }
        // Mit Guthaben bezahlt: Auf dem Konto kommt nie etwas an. Gleich einmal fragen statt drei Wochen zu warten.
        if (r.x.paidFromBalance) {
          if (askOnce('guthaben/' + r.id, 'Mit Guthaben bezahlt: ' + (d.vendor || r.file_name), euro(d.gross) + ' vom ' + de(d.date) + ' („' + (d.description || r.file_name) + '“). Dazu kommt keine Abbuchung aufs Konto. Wenn es fürs Geschäft ist, unter Belege → Einlesen buchen, sonst dort „Privat ablegen“.')) summary.questions++;
          continue;
        }
        // Noch keine Abbuchung: normal in den ersten Tagen. Erst danach genau einmal fragen.
        if (['mail', 'scan'].includes(r.from.kind) && now() - Date.parse(r.created) > waitDays * DAY && day(today()) - day(d.date) > waitDays * DAY)
          if (askOnce('beleg/' + r.id, 'Beleg ohne Abbuchung: ' + (d.vendor || r.file_name), euro(d.gross) + ' vom ' + de(d.date) + '. Auch nach ' + waitDays + ' Tagen finde ich keine passende Abbuchung auf dem Konto. Hast du bar oder mit Guthaben (z. B. PayPal) bezahlt, dann unter Belege → Einlesen von Hand buchen. Wurde der Kauf storniert, dort verwerfen.')) summary.questions++;
      } catch (e) { console.error('Abgleich Beleg:', r.file_name, e?.message || e); }
    }
  }

  function transactions(summary) {
    if (!has('bank_transactions')) return;
    const linked = linkedEntries(), open = db.prepare("SELECT id,date,amount,party,text,status FROM bank_transactions WHERE status='open' AND amount<0 ORDER BY date").all(), done = new Set();
    for (const t of open) {
      const hit = findEntryForTx(t, entriesNear(t.date, MATCH_DAYS, 3), linked, open.filter(o => !done.has(o.id)));
      if (!hit) continue;
      if (hit.double) {
        const n = hit.entries.length, k = hit.debits, names = hit.entries.map(e => '„' + e.description + '“ vom ' + de(e.date) + ' (' + euro(e.amount) + (e.file_key ? ', mit Beleg' : ', ohne Beleg') + ')').join('; ');
        if (askOnce('doppelt/' + hit.entries.map(e => e.id).sort().join('+'), 'Vielleicht doppelt gebucht: ' + merchantOf(t).name + ' ' + euro(t.amount), 'Auf dem Konto sehe ich ' + (k === 1 ? 'eine Abbuchung' : k + ' Abbuchungen') + ' über ' + euro(t.amount) + ' um den ' + de(t.date) + ', in den Buchungen stehen dazu aber ' + n + ': ' + names + '. Bitte ' + (n - k === 1 ? 'eine davon' : (n - k) + ' davon') + ' unter Buchungen löschen' + (hit.entries.some(e => !e.file_key) && hit.entries.some(e => e.file_key) ? ', am besten die ohne Beleg.' : '.'), t.id)) summary.questions++;
        continue;
      }
      const e = hit.entry, g = grossOf(e);
      const decision = { kind: 'skip', reason: 'Schon gebucht: „' + e.description + '“ am ' + de(e.date) + '.', entryId: e.id, auto: true };
      if (db.prepare("UPDATE bank_transactions SET status='ignored',decision=?,suggestion=?,updated=?,version=version+1 WHERE id=? AND status='open'").run(JSON.stringify(decision), JSON.stringify({ kind: 'skip', reason: decision.reason, confidence: 'hoch', source: 'abgleich', entryId: e.id }), stamp(), t.id).changes !== 1) continue;
      linked.add(e.id); done.add(t.id); closeNotes(t.id);
      addNote('gebucht', merchantOf(t).name + ': Abbuchung ' + euro(t.amount) + ' war schon gebucht', 'Die Abbuchung vom ' + de(t.date) + ' gehört zur Buchung „' + e.description + '“ vom ' + de(e.date) + (g.share < 100 ? ' (' + g.share + ' % geschäftlich, ' + euro(e.amount) + ')' : '') + '. Nichts doppelt gebucht, nichts zu tun.', t.id);
      summary.linked++;
    }
  }

  // Fragen zu Umsätzen, die inzwischen erledigt sind, sind keine offenen Fragen mehr.
  function staleNotes() {
    if (!has('bank_transactions') || !has('ai_notes')) return 0;
    return db.prepare("UPDATE ai_notes SET status='done',updated=? WHERE status='open' AND tx_id IS NOT NULL AND tx_id IN (SELECT id FROM bank_transactions WHERE status IN ('booked','ignored'))").run(stamp()).changes;
  }

  let queue = Promise.resolve();
  const run = () => (queue = queue.then(async () => {
    const summary = { attached: 0, discarded: 0, booked: 0, linked: 0, questions: 0, closed: 0, private: 0 };
    try {
      if (has('receipt_drafts')) await drafts(summary);
      transactions(summary);
      summary.closed = staleNotes();
      if (summary.attached || summary.booked) await reconcile().catch(() => {});
    } catch (e) { console.error('Abgleich fehlgeschlagen:', e?.message || e); }
    return summary;
  }));
  // Für Aufrufe „nebenbei“ (nach dem Buchen von Hand): Fehler bleiben im Protokoll, die Antwort wartet nicht.
  const schedule = () => { run().catch(() => {}); };
  return { run, schedule, staleNotes };
}
