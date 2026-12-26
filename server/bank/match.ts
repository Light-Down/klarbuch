// Abgleich Beleg ↔ Bankumsatz ↔ Buchung: gehört zusammen, was denselben Kauf meint?
// Ein Kauf kommt in Klarbuch bis zu dreimal an: als Rechnung/Quittung per E-Mail (sofort), als Abbuchung
// auf dem Konto (bei PayPal-Lastschrift meist ein bis drei Tage später) und als Buchung. Dieser Abgleich
// führt die drei zusammen, damit nichts doppelt gebucht und nichts doppelt gefragt wird:
//   1. Beleg wartet, Buchung gibt es schon      → Beleg anhängen (oder als Zweitbeleg aussortieren).
//   2. Beleg wartet, Abbuchung ist offen        → einmal buchen, Beleg dran, Abbuchung erledigt.
//      Rechnung und PayPal-Mail zum selben Kauf: Die Rechnung bleibt an der Buchung, die PayPal-Mail wird aussortiert.
//   3. Abbuchung ist offen, Buchung gibt es schon → Abbuchung als „schon gebucht“ erledigen.
// Das Konto ist die Quelle der Wahrheit (Marks Vorgabe vom 11.12.2026): Belege aus E-Mails werden nur abgelegt und
// warten im Hintergrund, bis die Abbuchung da ist. Erst dann wird gebucht. Bei Belegen in Fremdwährung kommt der
// Euro-Betrag aus der Abbuchung.
// Nur eindeutige Fälle werden erledigt; bleibt ein Beleg mehrere Tage ohne Abbuchung, bekommt Mark genau eine Frage.
// Wann zwei Dinge denselben Kauf meinen, steht in compare.ts.
import { errorInfo } from '../app/common.ts';
import { merchantOf } from '../finance/finance.ts';
import { bookingFor, fxCandidates, missingFor } from '../receipts/receipt-ai.ts';
import type { DraftFields as Draft, Extraction, Origin } from '../receipts/types.ts';
import { settingsStore } from '../store/secrets.ts';
import { berlinDate, currentDb, type Row, type Store } from '../store/storage.ts';
import {
  findBankForDraft,
  findCounterpart,
  findEntryForDraft,
  findEntryForTx,
  grossOf,
  MATCH_DAYS,
  merchantWords,
  vendorIn,
  type EntryHit,
} from './compare.ts';
import { bookedReason, mixedSuggestion } from './suggest.ts';
import { bankNotes, txMover } from './rows.ts';
import type { OwnerRule } from './rules.ts';
import {
  addDays,
  amountText,
  DAY,
  dayMs,
  euro,
  germanDate,
  near,
  parseJson,
  type BankTx,
  type Entry,
  type Suggestion,
  type TxRow,
} from './shared.ts';

export { grossOf } from './compare.ts';

// Ältere Barbelege bucht der Abgleich nicht von allein, die sieht Mark sich an.
const CASH_DAYS = 60;
const BY_HAND = 'Wenn es fürs Geschäft ist, unter Belege → Einlesen buchen, sonst dort „Privat ablegen“.';

/** Was die KI vom Beleg gelesen hat, dazu passende Regel und Kommentar zum Scan. */
type Reading = Omit<Extraction, 'rule'> & { rule?: OwnerRule };
/** Wartender Beleg: d Entwurf, x Auslesung, from Herkunft. */
interface Waiting {
  id: string;
  created: string;
  file_name: string;
  version: number;
  d: Draft;
  x: Reading;
  from: Partial<NonNullable<Origin>>;
}
interface ReceiptInbox {
  attachTo(id: string, entryId: string, reason: string, options?: { replace?: boolean }): Promise<Row>;
  accept(id: string): Promise<string>;
  discard(id: string): boolean;
  filePrivate(id: string, reason: string): boolean;
}
interface Options {
  store: Store;
  receiptAi: ReceiptInbox;
  reconcile?: () => Promise<unknown>;
  today?: () => string;
  now?: () => number;
}

export function createMatcher({ store, receiptAi, reconcile = async () => {}, today = berlinDate, now = Date.now }: Options) {
  const db = currentDb(store),
    settings = settingsStore(store),
    stamp = () => new Date(now()).toISOString(),
    notes = bankNotes(db, stamp),
    moveTx = txMover(db, stamp);
  const nothing = { attached: 0, discarded: 0, booked: 0, linked: 0, questions: 0, private: 0 };
  let summary = { ...nothing };

  const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const bankRows = (where: string, ...values: string[]) =>
    db.prepare('SELECT * FROM bank_transactions WHERE ' + where).all(...values) as unknown as TxRow[];
  const entriesNear = (date: string, before: number, after: number) =>
    db
      .prepare(
        `SELECT id,date,description,type,amount,category,note,file_key,file_name,archived FROM entries
      WHERE archived=0 AND type='expense' AND date BETWEEN ? AND ? AND id NOT LIKE 'invpay:%' AND id NOT LIKE 'payment:%'`,
      )
      .all(addDays(date, -before), addDays(date, after)) as unknown as Entry[];
  /** Nur die Mail eines Zahlungsdienstes? Ältere Auslesungen kennen das Feld nicht, dann entscheidet der Absender. */
  const isNotice = (x: Partial<Reading> | null, from: Partial<NonNullable<Origin>> | null) =>
    x?.paymentNotice ?? /@([\w-]+\.)*(paypal|klarna)\.[a-z.]+/i.test(from?.from || '');
  /** Dazu, was der Beleg an der Buchung ist (nur bei Belegen, die Klarbuch selbst ausgelesen hat). */
  function withReceipt(e: Entry): Entry {
    if (!e.file_key) return e;
    const row = db
      .prepare("SELECT file_name,extraction,draft,origin FROM receipt_drafts WHERE status='accepted' AND entry_id=? ORDER BY updated DESC LIMIT 1")
      .get(e.id);
    // Wurde der Beleg an der Buchung danach von Hand getauscht, beschreibt die Zeile nicht mehr, was dranhängt.
    if (!row || row.file_name !== e.file_name) return e;
    const x = parseJson(row.extraction as string),
      d = parseJson(row.draft as string);
    return {
      ...e,
      receiptNumber: d?.invoiceNumber || x?.invoiceNumber,
      receiptNotice: isNotice(x, parseJson(row.origin as string)),
      receiptText: [d?.vendor, d?.description, row.file_name].join(' '),
    };
  }
  /** Was schon seinen Partner hat, bekommt keinen zweiten: Buchung mit Rechnung und Zahlungsmail, privater Umsatz mit Beleg. */
  const partner = (id: string) => 'abgleich/partner/' + id,
    complete = (id: string) => !!settings.get(partner(id)),
    markComplete = (id: string, r: Waiting) => settings.set(partner(id), { draftId: r.id, at: stamp() });
  function saveDraft(r: Waiting, draft: Draft) {
    const saved =
      db
        .prepare("UPDATE receipt_drafts SET draft=?,updated=?,version=version+1 WHERE id=? AND version=? AND status='ready'")
        .run(JSON.stringify(draft), stamp(), r.id, r.version).changes === 1;
    if (saved) {
      r.d = draft;
      r.version++;
    }
    return saved;
  }
  /** Dieselbe Frage kommt nur einmal, auch wenn sie unbeantwortet bleibt. */
  function askOnce(topic: string, title: string, text: string, about: { tx?: string; receipt?: string } = {}) {
    const key = 'abgleich/gefragt/' + topic;
    if (settings.get(key)) return false;
    settings.set(key, { at: stamp() });
    notes.add('frage', title, text, about.tx, about.receipt);
    summary.questions++;
    return true;
  }
  const nameOf = (r: Waiting) => r.d.vendor || r.file_name;
  const purchase = (d: Draft) => euro(d.gross) + ' vom ' + germanDate(d.date);
  /** Wie purchase, bei Fremdwährung ohne Euro-Betrag mit dem Betrag auf dem Beleg. */
  const onReceipt = ({ d, x }: Waiting) => (d.gross > 0 ? purchase(d) : `${amountText(x.gross)} ${x.currency} vom ${germanDate(d.date)}`);
  const joined = (...parts: unknown[]) => parts.filter(Boolean).join(' · ').slice(0, 300);

  /** Geschäftlicher Anteil der jüngsten Buchung bei diesem Anbieter, egal ob sie aus der Bank, aus einem Beleg oder von Hand kam. */
  function lastShare(vendor: string) {
    const rows = db
      .prepare(
        `SELECT description,note,amount FROM entries WHERE archived=0 AND type='expense' AND date>=?
      ORDER BY date DESC, created DESC LIMIT 800`,
      )
      .all(addDays(today(), -400)) as unknown as Entry[];
    const entry = rows.find(e => vendorIn(vendor, e.description + ' ' + (e.note || '')));
    return entry ? grossOf(entry).share : null;
  }
  /** Anteil fürs Buchen: Marks Wort zum Scan, sonst feste Regel, sonst wie zuletzt bei diesem Anbieter, sonst der Vorschlag. */
  function shareFor({ d, x, from }: Waiting) {
    if (x.shareFromComment || from.shareByHand) return d.share;
    return x.rule?.kind === 'business' ? x.rule.share : (lastShare(d.vendor) ?? d.share);
  }

  // Belege aus E-Mails mit 0 % geschäftlich werden nicht gebucht, sondern als „privat“ abgelegt (zurückholbar).
  // Belege, die Mark von Hand hochlädt oder zurückgeholt hat, bleiben stehen.
  // Ein Scan wird nur abgelegt, wenn der Kommentar ausdrücklich „privat“ sagt.
  const isPrivate = ({ d, x, from }: Waiting) =>
    d?.type === 'expense' &&
    d.share === 0 &&
    !from.restored &&
    !(x?.rule?.kind === 'ask' && x.rule.mixed) &&
    (from.kind === 'mail' || (from.kind === 'scan' && !!x?.shareFromComment));
  const putAway = (id: string, reason: string) => {
    if (receiptAi.filePrivate(id, reason)) summary.private++;
  };
  /** Ausnahme: Beim selben Anbieter wurde bisher ein geschäftlicher Anteil gebucht. Dann entscheidet Mark (Rückgabe false). */
  function filePrivate(r: Waiting) {
    const rule = r.x?.rule?.kind === 'private' ? r.x.rule : null,
      share = rule || r.x?.shareFromComment ? null : lastShare(r.d.vendor);
    if (share) {
      askOnce(
        'privat-oder-nicht/' + r.id,
        'Privat oder geschäftlich: ' + nameOf(r),
        `Die KI hält „${r.d.description || r.file_name}“ (${euro(r.d.gross)}) für privat, bei diesem Anbieter hast du zuletzt aber ${share} % geschäftlich gebucht. Der Beleg liegt unter Belege → Einlesen.`,
        { receipt: r.id },
      );
      return false;
    }
    putAway(
      r.id,
      rule
        ? `Privat laut deiner Regel: ${rule.reason}. Nicht gebucht.`
        : r.x?.shareFromComment
          ? 'Privat laut deinem Kommentar. Nicht gebucht.'
          : 'Privat (0 % geschäftlich), nicht gebucht.' + (r.x?.shareReason ? ' ' + r.x.shareReason : ''),
    );
    return true;
  }

  /** Fremdwährung: Der Euro-Betrag ist das, was wirklich abgebucht wurde. Nur bei genau einer passenden Abbuchung. */
  function fillEuro(r: Waiting) {
    const { d, x } = r,
      hits = fxCandidates(d, x, bankRows("date BETWEEN date(?, '-3 day') AND date(?, '+11 day')", d.date, d.date));
    if (hits.length !== 1) return false;
    const source = `Euro-Betrag vom Kontoumsatz am ${germanDate(hits[0].date)} (Beleg: ${amountText(x.gross!)} ${x.currency})`;
    return saveDraft(r, { ...d, gross: hits[0].amount, note: joined(source, d.note) });
  }
  async function attach(r: Waiting, hit: EntryHit) {
    const e = await receiptAi.attachTo(
      r.id,
      hit.entry.id,
      'Beleg automatisch angehängt: gleicher Anbieter und Betrag' + (hit.same ? ', gleiche Nummer' : ''),
    );
    const { share } = grossOf(e),
      part = share < 100 ? ` (gebucht sind ${share} %, also ${euro(e.amount)})` : '';
    notes.add(
      'gebucht',
      'Beleg angehängt: ' + e.description,
      `${r.d.vendor || 'Beleg'} ${purchase(r.d)} gehört zur Buchung vom ${germanDate(e.date)}${part}. Die Buchung hat jetzt ihren Beleg.`,
    );
    summary.attached++;
  }
  /** Rechnung kommt nach der Zahlungsmail, die schon an der Buchung hängt: Die Rechnung ist der bessere Beleg. */
  async function replaceNotice(r: Waiting, e: Entry) {
    await receiptAi.attachTo(r.id, e.id, 'Rechnung ersetzt die Zahlungsmail: gleicher Anbieter und Betrag', { replace: true });
    markComplete(e.id, r);
    notes.add(
      'gebucht',
      'Rechnung angehängt: ' + e.description,
      `${nameOf(r)} ${purchase(r.d)} gehört zur Buchung vom ${germanDate(e.date)}. Dort hing bisher nur die Zahlungsmail, jetzt die Rechnung. Nichts doppelt gebucht.`,
    );
    summary.attached++;
  }
  /**
   * Die Abbuchung ist schon als privat erledigt: dann ist es auch der Beleg. PayPal nennt bei Zahlungen an Personen
   * keinen Namen, dort reicht der Betrag, wenn es im Zeitraum nur einen solchen Umsatz gibt.
   */
  function privateDebit(r: Waiting) {
    if (r.from.restored || r.x.shareFromComment || !['mail', 'scan'].includes(r.from.kind!)) return false;
    // Sonst geschäftlicher Anbieter: Das kann ein zweiter Kauf sein, dessen Abbuchung noch kommt.
    if (lastShare(r.d.vendor)) return false;
    const list = bankRows("status='ignored' AND amount<0 AND json_extract(decision,'$.kind')='private'").filter(tx => !complete(tx.id));
    const nameless = isNotice(r.x, r.from)
      ? list.filter(tx => tx.amount === -r.d.gross && near(tx.date, r.d.date, 1, 7) && /paypal/i.test(tx.party) && !merchantWords(tx).length)
      : [];
    const tx = findBankForDraft(r.d, list) ?? (nameless.length === 1 ? nameless[0]! : null);
    if (!tx) return false;
    markComplete(tx.id, r);
    putAway(r.id, `Die Abbuchung vom ${germanDate(tx.date)} ist als privat erledigt. Nicht gebucht.`);
    return true;
  }
  function discardSecond(r: Waiting, e: Entry) {
    receiptAi.discard(r.id);
    notes.add(
      'gebucht',
      'Zweitbeleg aussortiert: ' + nameOf(r),
      `„${r.file_name}“ gehört zum selben Kauf wie die Buchung „${e.description}“ vom ${germanDate(e.date)}, die schon einen Beleg hat. Nichts doppelt gebucht.`,
    );
    summary.discarded++;
  }
  /**
   * Bar bezahlt (nur Scans): Auf dem Konto kommt nie etwas an, also gleich buchen. Nicht bei unsicher gelesenen oder
   * alten Belegen und nicht, wenn es rund um den Tag schon eine Buchung über denselben Betrag gibt.
   */
  async function bookCash(r: Waiting) {
    const { d, x } = r,
      share = shareFor(r),
      draft = { ...d, share, note: joined('Bar bezahlt', d.note) },
      { amount } = bookingFor(draft);
    const sure =
      x.confidence === 'hoch' &&
      x.rule?.kind !== 'ask' &&
      share > 0 &&
      !missingFor(draft).length &&
      dayMs(today()) - dayMs(d.date) <= CASH_DAYS * DAY;
    if (!sure || entriesNear(d.date, 4, 4).some(e => e.amount === amount || grossOf(e).gross === d.gross) || !saveDraft(r, draft)) return;
    await receiptAi.accept(r.id);
    notes.add(
      'gebucht',
      `${d.vendor || 'Beleg'}: ${euro(amount)} bar gebucht`,
      `Gescannter Beleg vom ${germanDate(d.date)} über ${euro(d.gross)}, bar bezahlt${share < 100 ? `, ${share} % geschäftlich` : ''}. Falls das nicht stimmt: Buchung unter Buchungen ändern.`,
    );
    summary.booked++;
  }
  /**
   * Der Kontoumsatz eines Kaufhauses wurde schon als privat aussortiert, bevor der Beleg das Arbeitsmittel gezeigt hat:
   * wieder öffnen und einmal fragen. Selbst entschiedene Umsätze (ohne Regel) bleiben, wie sie sind.
   */
  function reopenMixed(r: Waiting, rule: Extract<OwnerRule, { kind: 'ask' }>) {
    const privateByRule =
      "status='ignored' AND amount<0 AND json_extract(decision,'$.kind')='private' AND json_extract(suggestion,'$.source')='regel'";
    const old = findBankForDraft(r.d, bankRows(privateByRule));
    if (!old) return false;
    // Mark hat den Umsatz als privat bestätigt oder nichts spricht dagegen: dann ist auch der Beleg erledigt.
    if ((parseJson(old.suggestion) as Suggestion).ask || !rule.work) putAway(r.id, 'Die Abbuchung ist als privat erledigt. Nicht gebucht.');
    else if (
      askOnce(
        'rueckfrage/' + r.id,
        rule.reason + ': ' + (r.d.description || r.file_name),
        purchase(r.d) +
          '. Die Abbuchung hatte ich als privat aussortiert. Ich habe sie wieder geöffnet, weil der Kauf nach Arbeitsmaterial aussieht. Geschäftlich oder privat?',
        { tx: old.id },
      )
    )
      moveTx(old.id, 'ignored', 'open', { decision: null, suggestion: mixedSuggestion(r.d, rule) });
    return true;
  }
  /** Die Abbuchung liegt schon als privat aussortiert da, der Kommentar zum Scan sagt aber geschäftlich: Marks Wort gilt. */
  function reopenForComment({ d, x }: Waiting) {
    if (!x.shareFromComment || !(d.share > 0) || x.confidence !== 'hoch' || missingFor(d).length) return null;
    const old = findBankForDraft(d, bankRows("status='ignored' AND amount<0 AND json_extract(decision,'$.kind')='private'"));
    return old && moveTx(old.id, 'ignored', 'open', { decision: null }) ? old : null;
  }
  async function bookWithDebit(r: Waiting, tx: TxRow) {
    const { x } = r,
      rule = x.rule;
    // Kaufhaus: Der Beleg nennt die Ware, also steht sie auch beim offenen Umsatz. Ohne Arbeitsmittel reicht das.
    if (rule?.kind === 'ask' && rule.mixed) {
      const suggestion = mixedSuggestion(r.d, rule);
      if (JSON.stringify(suggestion) !== tx.suggestion) moveTx(tx.id, 'open', 'open', { suggestion });
      if (!rule.work) return;
    }
    // Kamera, Technik u. Ä.: nie von allein buchen, einmal nachfragen.
    if (rule?.kind === 'ask') {
      askOnce(
        'rueckfrage/' + r.id,
        rule.reason + ': geschäftlich? ' + nameOf(r),
        `${purchase(r.d)} („${r.d.description || r.file_name}“). Die Abbuchung ist da. ${BY_HAND}`,
        { tx: tx.id },
      );
      return;
    }
    const share = shareFor(r),
      via = merchantOf(tx).via;
    if ((x.confidence !== 'hoch' && rule?.kind !== 'business') || missingFor(r.d).length || !(share > 0)) return;
    const source = /Kontoumsatz am/.test(r.d.note || '') ? '' : 'Bankumsatz ' + germanDate(tx.date);
    const draft = { ...r.d, share, note: joined(source, via && 'über ' + via, r.d.note) },
      { amount } = bookingFor(draft);
    if (!saveDraft(r, draft)) return;
    // Erst den Bankumsatz reservieren, dann buchen: so kann derselbe Umsatz nicht zweimal gebucht werden.
    const decision = { kind: 'expense', description: draft.description, category: draft.category, share, via: 'beleg' };
    if (!moveTx(tx.id, 'open', 'booking', { decision })) return;
    let entryId: string;
    try {
      entryId = await receiptAi.accept(r.id);
    } catch (e) {
      moveTx(tx.id, 'booking', 'open', { decision: null });
      throw e;
    }
    moveTx(tx.id, 'booking', 'booked', { result: { entryId, amount, draftId: r.id } });
    notes.close(tx.id);
    const why = x.shareFromComment ? ' laut deinem Kommentar' : r.from.shareByHand ? '' : ' wie zuletzt bei diesem Anbieter';
    notes.add(
      'gebucht',
      `${draft.vendor || 'Beleg'}: ${euro(amount)} gebucht`,
      `Beleg vom ${germanDate(draft.date)} und Abbuchung vom ${germanDate(tx.date)} über ${euro(draft.gross)} gehören zusammen. Einmal gebucht als „${draft.description}“${share < 100 ? `, ${share} % geschäftlich${why}` : ''}, der Beleg hängt dran. Falls das nicht stimmt: Buchung unter Buchungen ändern.`,
      tx.id,
    );
    summary.booked++;
  }
  function askAboutDebit(r: Waiting) {
    // Mit Guthaben bezahlt: Auf dem Konto kommt nie etwas an. Gleich einmal fragen statt drei Wochen zu warten.
    if (r.x.paidFromBalance) {
      askOnce(
        'guthaben/' + r.id,
        'Mit Guthaben bezahlt: ' + nameOf(r),
        `${onReceipt(r)} („${r.d.description || r.file_name}“). Dazu kommt keine Abbuchung aufs Konto. ${BY_HAND} Hast du das Guthaben beim Anbieter aufgeladen und die Aufladung schon gebucht, dann den Beleg verwerfen.`,
        { receipt: r.id },
      );
      return;
    }
    // Noch keine Abbuchung: normal in den ersten Tagen. Erst danach genau einmal fragen.
    const wait = MATCH_DAYS * DAY,
      late = now() - Date.parse(r.created) > wait && dayMs(today()) - dayMs(r.d.date) > wait;
    if (late && ['mail', 'scan'].includes(r.from.kind!))
      askOnce(
        'beleg/' + r.id,
        'Beleg ohne Abbuchung: ' + nameOf(r),
        `${onReceipt(r)}. Auch nach ${MATCH_DAYS} Tagen finde ich keine passende Abbuchung auf dem Konto. Hast du bar oder mit Guthaben (z. B. PayPal) bezahlt, dann unter Belege → Einlesen von Hand buchen. Wurde der Kauf storniert, dort verwerfen.`,
        { receipt: r.id },
      );
  }

  async function settleDraft(r: Waiting) {
    if (!(r.d.gross > 0) && !fillEuro(r)) return askAboutDebit(r);
    const entries = entriesNear(r.d.date, 5, MATCH_DAYS + 2).map(withReceipt),
      notice = isNotice(r.x, r.from);
    const hit = findEntryForDraft(r.d, entries, { fileName: r.file_name, subject: r.from.subject });
    if (hit && !hit.entry.file_key) return attach(r, hit);
    const other = findCounterpart(r.d, notice, entries, complete);
    if (hit?.same && !(hit.entry.receiptNotice && !notice)) {
      if (notice && !hit.entry.receiptNotice) markComplete(hit.entry.id, r);
      return discardSecond(r, hit.entry);
    }
    if (notice && other) {
      markComplete(other.id, r);
      return discardSecond(r, other);
    }
    if (isPrivate(r) && filePrivate(r)) return;
    if (r.x.paidCash) return hit ? undefined : bookCash(r);
    // Buchung mit anderem Beleg (hit.taken): Das kann ein zweiter gleicher Kauf sein. Dann gibt es dazu eine eigene Abbuchung.
    const rule = r.x.rule,
      tx = findBankForDraft(r.d, bankRows("status='open' AND amount<0"));
    if (!tx && rule?.kind === 'ask' && rule.mixed && reopenMixed(r, rule)) return;
    const debit = tx ?? reopenForComment(r);
    // Ohne offene Abbuchung kann die Rechnung nur zu der Buchung gehören, an der bisher die Zahlungsmail hängt.
    if (!debit && other) return replaceNotice(r, other);
    if (!debit && privateDebit(r)) return;
    return debit ? bookWithDebit(r, debit) : askAboutDebit(r);
  }
  async function drafts() {
    const all = db
      // Belege zum Zuweisen (ask) ordnet Mark selbst zu, siehe server/receipts/batch.ts.
      .prepare(
        "SELECT id,created,file_name,extraction,draft,origin,version FROM receipt_drafts WHERE status='ready' AND COALESCE(json_extract(origin,'$.kind'),'')<>'ask' ORDER BY created",
      )
      .all()
      .map(
        ({ draft, extraction, origin, ...row }) =>
          ({
            ...row,
            d: parseJson(draft as string),
            x: parseJson(extraction as string),
            from: parseJson(origin as string) || {},
          }) as unknown as Waiting,
      );
    const foreign = (x: Extraction) => !!x.currency && x.currency !== 'EUR' && x.gross! > 0;
    const bookable = ({ d, x }: Waiting) => d && x?.isReceipt && d.type === 'expense' && d.date && (d.gross > 0 || foreign(x));
    // Kein Beleg, kein Betrag oder kein Datum: lässt sich ohnehin nicht buchen. Bei 0 % gleich ablegen.
    for (const r of all) if (!bookable(r) && isPrivate(r)) filePrivate(r);
    // Die Rechnung zuerst, dann die Quittung, zuletzt die Zahlungsmail: Die späteren werden als Zweitbeleg erkannt.
    const isSlip = (r: Waiting) => (isNotice(r.x, r.from) ? 2 : Number(/quittung/i.test(r.x.documentType || '')));
    for (const r of all.filter(bookable).sort((a, b) => isSlip(a) - isSlip(b) || a.created.localeCompare(b.created)))
      try {
        await settleDraft(r);
      } catch (e) {
        console.error('Abgleich Beleg:', r.file_name, errorInfo(e).message || e);
      }
  }

  /** Buchungen, die schon an einem Bankumsatz hängen (gebucht oder als „schon gebucht“ verbunden). */
  const linkedEntries = () =>
    new Set<string>(
      db
        .prepare("SELECT decision,result FROM bank_transactions WHERE status IN ('booked','ignored')")
        .all()
        .flatMap(row => [row.result, row.decision])
        .map(text => parseJson(text as string)?.entryId)
        .filter(Boolean),
    );
  function askAboutDouble(tx: BankTx, { entries, debits }: { entries: Entry[]; debits: number }) {
    const extra = entries.length - debits,
      withReceipt = entries.filter(e => e.file_key).length;
    const names = entries
      .map(e => `„${e.description}“ vom ${germanDate(e.date)} (${euro(e.amount)}, ${e.file_key ? 'mit' : 'ohne'} Beleg)`)
      .join('; ');
    askOnce(
      'doppelt/' +
        entries
          .map(e => e.id)
          .sort()
          .join('+'),
      `Vielleicht doppelt gebucht: ${merchantOf(tx).name} ${euro(-tx.amount)}`,
      `Auf dem Konto sehe ich ${debits === 1 ? 'eine Abbuchung' : debits + ' Abbuchungen'} über ${euro(-tx.amount)} um den ${germanDate(tx.date)}, in den Buchungen stehen dazu aber ${entries.length}: ${names}. Bitte ${extra === 1 ? 'eine' : extra} davon unter Buchungen löschen${withReceipt && withReceipt < entries.length ? ', am besten die ohne Beleg' : ''}.`,
      { tx: tx.id },
    );
  }
  function transactions() {
    const linked = linkedEntries(),
      open = new Set(bankRows("status='open' AND amount<0 ORDER BY date"));
    for (const tx of open) {
      const hit = findEntryForTx(tx, entriesNear(tx.date, MATCH_DAYS, 3), linked, [...open]);
      if (hit?.double) askAboutDouble(tx, hit);
      if (!hit || hit.double) continue;
      const e = hit.entry,
        { share } = grossOf(e),
        done = { kind: 'skip', reason: bookedReason(e), entryId: e.id };
      if (
        !moveTx(tx.id, 'open', 'ignored', {
          decision: { ...done, auto: true },
          suggestion: { ...done, confidence: 'hoch', source: 'abgleich' },
        })
      )
        continue;
      linked.add(e.id);
      open.delete(tx);
      notes.close(tx.id);
      notes.add(
        'gebucht',
        `${merchantOf(tx).name}: Abbuchung ${euro(-tx.amount)} war schon gebucht`,
        `Die Abbuchung vom ${germanDate(tx.date)} gehört zur Buchung „${e.description}“ vom ${germanDate(e.date)}${share < 100 ? ` (${share} % geschäftlich, ${euro(e.amount)})` : ''}. Nichts doppelt gebucht, nichts zu tun.`,
        tx.id,
      );
      summary.linked++;
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  /** Abgleiche laufen nacheinander, damit zwei nie denselben Beleg oder Umsatz anfassen. */
  function run() {
    const next = queue.then(async () => {
      summary = { ...nothing };
      try {
        if (!['receipt_drafts', 'bank_transactions', 'ai_notes'].every(hasTable)) return summary;
        await drafts();
        transactions();
        notes.closeSettled();
        if (summary.attached || summary.booked) await reconcile().catch(() => {});
      } catch (e) {
        console.error('Abgleich fehlgeschlagen:', errorInfo(e).message || e);
      }
      return summary;
    });
    queue = next;
    return next;
  }
  // schedule: für Aufrufe „nebenbei“ (nach dem Buchen von Hand). Fehler bleiben im Protokoll, die Antwort wartet nicht.
  return {
    run,
    schedule: () => {
      void run();
    },
  };
}
