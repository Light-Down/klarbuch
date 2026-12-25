// Belege zuweisen (unter Belege und bei „Frag Klarbuch“): mehrere Dateien gemeinsam ansehen, je Beleg die passende Buchung
// vorschlagen, nach einem Klick alle erledigen. Anhängen, ablegen und umbenennen geschieht erst mit confirm(), nie von allein.
// Hier hochgeladene Belege (Herkunft „ask“) lässt der Abgleich in server/bank/match.ts bis dahin liegen: Er sieht jeden
// Beleg einzeln und könnte ihn an die Buchung eines anderen Monats hängen.
// Als neuer Beleg hochgeladen (Herkunft leer), aber die Buchung gibt es schon: erscheint hier auch, damit nichts doppelt gebucht wird.
// Neu gebucht wird hier nicht. Fehlt die Buchung, wartet der Beleg wie ein Scan auf die Abbuchung.
import { errorInfo, fail, now } from '../app/common.ts';
import { findBankForDraft, grossOf, MATCH_DAYS, refsOf, sharedRef, vendorIn } from '../bank/compare.ts';
import { addDays, squash, type BankTx, type Entry } from '../bank/shared.ts';
import type { Settings } from '../store/secrets.ts';
import type { Row } from '../store/storage.ts';
import { bookingFor, daysBetween, dayText } from './draft.ts';
import type { Stored } from './receipt-ai.ts';
import type { BatchAnswer, BatchItem, DraftFields } from './types.ts';

/** So viele Tage vor und nach dem Rechnungsdatum darf die Buchung liegen. Nach einer Rücklastschrift dauert es Wochen. */
const BEFORE = 5, AFTER = 35, MAX = 50;

/** Name des Belegs: Anbieter und Inhalt, z. B. „Beispielfunk Mobilfunk Juni 2026“. */
export function titleOf(d: Pick<DraftFields, 'vendor' | 'description'>) {
  const text = d.description.trim(), vendor = d.vendor.trim();
  return (!vendor || squash(text).includes(squash(vendor)) || vendorIn(vendor, text) ? text : vendor + ' ' + text).slice(0, 120).trim();
}
/** Dateiname mit Rechnungsdatum vorn, ohne Zeichen, an denen sich Mac oder Windows stören. */
export function fileNameFor(d: DraftFields, fileName: string) {
  const title = titleOf(d).replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim();
  return title ? (d.date ? d.date + ' ' : '') + title + '.' + fileName.split('.').pop()!.toLowerCase() : fileName;
}

export interface Candidate { entry: Entry; amount: boolean; vendor: boolean; same: boolean; cost: number }
/** Buchungen, die zu einem Beleg gehören könnten, die passendste zuerst. */
export function candidates(d: DraftFields, fileName: string, entries: Entry[]): Candidate[] {
  if (d.type !== 'expense' || !d.date) return [];
  const refs = refsOf(d.invoiceNumber, fileName), booked = bookingFor(d).amount;
  return entries.flatMap(entry => {
    const days = daysBetween(d.date, entry.date), text = entry.description + ' ' + (entry.note || '');
    if (days < -BEFORE || days > AFTER) return [];
    const amount = d.gross > 0 && (grossOf(entry).gross === d.gross || entry.amount === booked), vendor = vendorIn(d.vendor, text);
    // Bezahlt wird nach der Rechnung. Eine Buchung davor passt nur, wenn es danach keine gibt.
    return amount || vendor ? [{ entry, amount, vendor, same: amount && !!sharedRef(refs, refsOf(text, entry.file_name)), cost: days < 0 ? AFTER - days : days }] : [];
  }).sort((a, b) => rank(a) - rank(b) || a.cost - b.cost || a.entry.id.localeCompare(b.entry.id));
}
const rank = (c: Candidate) => c.same ? 0 : c.amount && c.vendor ? 1 : c.amount ? 2 : 3;

/**
 * Verteilt die Buchungen auf alle Belege zusammen, jede höchstens einmal: gemeinsame Nummer zuerst, dann gleicher Betrag
 * und Anbieter mit dem kürzesten Abstand. Nur der Betrag oder nur der Anbieter reicht nicht für einen Vorschlag.
 */
export function assign(lists: Map<string, Candidate[]>) {
  const pairs = [...lists].flatMap(([id, list]) => list.filter(c => rank(c) < 2).map(c => ({ id, ...c })));
  pairs.sort((a, b) => rank(a) - rank(b) || a.cost - b.cost || a.entry.date.localeCompare(b.entry.date) || a.entry.id.localeCompare(b.entry.id));
  const found = new Map<string, Candidate>(), used = new Set<string>();
  for (const { id, ...c } of pairs) if (!found.has(id) && !used.has(c.entry.id)) { found.set(id, c); used.add(c.entry.id); }
  /** Eine zweite, noch freie Buchung passt genauso gut. */
  const tie = (id: string) => { const hit = found.get(id); return !!hit && lists.get(id)!.some(c => c.entry.id !== hit.entry.id && !used.has(c.entry.id) && rank(c) === rank(hit) && c.cost === hit.cost); };
  return { found, tie };
}

interface Options {
  db: { prepare(sql: string): { all(...values: any[]): any[]; get(...values: any[]): any } };
  settings: Settings;
  today(): string;
  select(where: string, ...values: string[]): Stored[];
  working(r: Stored): boolean;
  update(id: string, changes: Record<string, string | null | object>, from?: string[]): boolean;
  /** Was ein Mensch noch ansehen muss (leer = nichts). */
  check(r: Stored): string;
  attachTo(id: string, entryId: string, reason: string, names: { title?: string | undefined; fileName: string }): Promise<Row>;
  saveDocument(r: Stored, fileName: string): Promise<string>;
  discard(id: string): boolean;
  filePrivate(id: string, reason: string): boolean;
  finished(): Promise<void>;
}
export function createBatch({ db, settings, today, select, working, update, check, attachTo, saveDocument, discard, filePrivate, finished }: Options) {
  const own = "((json_extract(origin,'$.kind')='ask' AND json_extract(origin,'$.later') IS NULL AND status IN ('pending','ready','error')) OR (origin IS NULL AND status='ready'))";
  const inOrder = (rows: Stored[]) => rows.sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));

  /** Rechnungsnummern sind nur je Anbieter eindeutig. */
  const sameVendor = (a: string, b: string) => squash(a) === squash(b) || vendorIn(a, b) || vendorIn(b, a);
  /** Derselbe Beleg ist schon da: gleiche Datei oder gleiche Nummer mit gleichem Betrag vom selben Anbieter. Stornierte Buchungen zählen nicht. */
  function seen(r: Stored) {
    const number = squash(r.draft!.invoiceNumber), before = (o: Stored) => o.created < r.created || (o.created === r.created && o.id < r.id);
    const others = select("id<>? AND status IN ('pending','ready','error','accepted','filed') AND (file_hash=? OR json_extract(draft,'$.gross')=?)", r.id, r.file_hash, r.draft!.gross as unknown as string);
    return others.some(o => {
      if (o.file_hash !== r.file_hash && (number.length < 4 || squash(o.draft?.invoiceNumber ?? '') !== number || !r.draft!.gross || !sameVendor(o.draft!.vendor, r.draft!.vendor))) return false;
      if (o.status === 'accepted') return !!db.prepare('SELECT 1 FROM entries WHERE id=? AND archived=0').get(o.entry_id);
      // Von zweien, die beide noch offen sind, gilt der erste. Eine wartende Mail mit derselben Nummer räumt der Abgleich weg.
      return o.status === 'filed' || (before(o) && (o.file_hash === r.file_hash || o.origin?.kind === 'ask'));
    });
  }
  function debitWaiting(d: DraftFields) {
    try { return !!findBankForDraft(d, db.prepare("SELECT id,date,amount,party,text FROM bank_transactions WHERE status='open' AND amount<0").all() as BankTx[]); } catch { return false; }
  }
  function done(r: Stored): string | null {
    if (r.status === 'accepted') {
      const entry = db.prepare('SELECT description,date FROM entries WHERE id=?').get(r.entry_id) as Row | undefined;
      return entry ? `Hängt an „${entry.description}“ vom ${dayText(entry.date)}` : 'Gebucht';
    }
    if (r.status === 'filed') return 'Liegt bei den Dokumenten';
    if (r.status === 'private') return 'Privat abgelegt';
    if (r.status === 'discarded') return 'Nicht übernommen';
    if (r.origin?.kind === 'ask' ? r.origin.later : r.origin && r.status === 'ready') return r.origin?.kind === 'scan' && !check(r) ? 'Wartet auf die Abbuchung' : 'Liegt unter Belege → Einlesen';
    return null;
  }

  /** Alle Belege zusammen, jeder mit Name, möglichen Buchungen und Vorschlag. Ohne ids: was noch nicht bestätigt ist. Liest nur. */
  function view(ids: string[] | null): BatchAnswer {
    if (ids && ids.length > MAX) fail('Bitte höchstens ' + MAX + ' Belege auf einmal.');
    const rows = inOrder(ids ? ids.length ? select(`id IN (${ids.map(() => '?').join(',')})`, ...ids) : [] : select(own + ' ORDER BY created DESC LIMIT 200'));
    const ready = rows.filter(r => r.status === 'ready' && !working(r) && done(r) === null);
    const days = ready.map(r => r.draft!.date).filter(Boolean).sort();
    const entries = days.length ? db.prepare(`SELECT id,date,description,type,amount,category,note,file_key,file_name FROM entries WHERE archived=0 AND type='expense'
      AND date BETWEEN ? AND ? AND id NOT LIKE 'invpay:%' AND id NOT LIKE 'payment:%'`).all(addDays(days[0]!, -BEFORE), addDays(days.at(-1)!, AFTER)) as Entry[] : [];
    const free = entries.filter(e => !e.file_key), taken = entries.filter(e => e.file_key);
    const twice = new Set(ready.filter(seen).map(r => r.id));
    const lists = new Map(ready.map(r => [r.id, candidates(r.draft!, r.file_name, free)]));
    const plain = (r: Stored) => !twice.has(r.id) && r.extraction!.isReceipt && !r.extraction!.paidFromBalance;
    const { found, tie } = assign(new Map(ready.filter(plain).map(r => [r.id, lists.get(r.id)!])));

    function suggest(r: Stored): { choice: string; hint: string } {
      const d = r.draft!, x = r.extraction!, hit = found.get(r.id);
      if (twice.has(r.id)) return { choice: 'discard', hint: 'Dieser Beleg ist schon in Klarbuch.' };
      if (!x.isReceipt) return { choice: 'later', hint: 'Das sieht nicht wie ein Beleg aus.' };
      if (x.paidFromBalance) return { choice: 'document', hint: 'Aus Guthaben bezahlt, dazu gibt es keine Abbuchung. Es wird nichts gebucht.' };
      if (hit) return { choice: 'entry:' + hit.entry.id, hint: tie(r.id) ? 'Mehrere Buchungen passen gleich gut. Bitte kurz prüfen.' : x.confidence === 'niedrig' ? 'Schlecht zu lesen. Bitte kurz prüfen.' : '' };
      const [old] = candidates(d, r.file_name, taken).filter(c => c.same || (c.amount && c.vendor));
      if (old) return { choice: old.same ? 'discard' : 'later', hint: `Die Buchung „${old.entry.description}“ vom ${dayText(old.entry.date)} hat schon einen Beleg.` };
      if (d.type === 'expense' && d.gross > 0 && d.share === 0) return { choice: 'private', hint: 'Sieht privat aus, dazu gibt es keine Buchung.' };
      const problem = check(r);
      if (problem) return { choice: 'later', hint: problem };
      return daysBetween(d.date, today()) <= MATCH_DAYS || debitWaiting(d)
        ? { choice: 'wait', hint: 'Noch keine Buchung dazu.' } : { choice: 'later', hint: 'Keine passende Buchung gefunden.' };
    }
    const items = rows.map((r): BatchItem => {
      const d = r.draft, x = r.extraction, finishedAs = done(r);
      const base = {
        id: r.id, version: r.version, fileName: r.file_name, hasFile: !['accepted', 'filed', 'discarded'].includes(r.status), title: d ? titleOf(d) : '', newName: d ? fileNameFor(d, r.file_name) : r.file_name, date: d?.date ?? '',
        gross: d?.gross ?? 0, currency: x?.currency ?? 'EUR', original: x?.gross ?? 0, choice: '', hint: '', entries: [],
      };
      if (working(r)) return { ...base, state: 'working' };
      if (finishedAs !== null) return { ...base, state: 'done', hint: finishedAs };
      if (r.status !== 'ready') return { ...base, state: 'error', hint: r.error ?? 'Das Auslesen ist fehlgeschlagen.' };
      // Der Vorschlag muss immer in der Auswahl stehen, auch wenn viele Buchungen gleich gut passen.
      const list = lists.get(r.id)!, hit = found.get(r.id)?.entry.id, shown = list.filter((c, index) => index < 8 || c.entry.id === hit);
      return { ...base, ...suggest(r), state: 'open', entries: shown.map(({ entry: { id, date, description, amount } }) => ({ id, date, description, amount })) };
    });
    // Ohne ids: von den neuen Belegen nur die, zu denen es schon eine Buchung gibt.
    const fresh = new Set(ids ? [] : rows.filter(r => !r.origin).map(r => r.id));
    return { items: items.filter(item => !fresh.has(item.id) || item.choice.startsWith('entry:')) };
  }

  /** Name in der Belegsammlung wie von der KI vergeben, damit sie die Datei nicht noch einmal liest. */
  function remember(source: 'entry' | 'document', id: string, r: Stored) {
    const key = `receipt-name/${source}/${id}`, d = r.draft!, title = (d.vendor || titleOf(d) || r.file_name).slice(0, 80), kind = r.extraction!.documentType;
    if (settings.get(key)) return;
    settings.set(key, { title, party: d.description !== title ? d.description : '', kind: kind === 'Sonstiges' ? 'Dokument' : kind, ...(d.date && { date: d.date }), origin: 'ki', at: now() });
  }
  async function settle({ id, version, choice }: Row, rename: boolean) {
    const [r] = select('id=?', String(id));
    if (!r || r.status !== 'ready' || working(r) || done(r) !== null) return fail('Schon erledigt oder nicht gefunden.', 409);
    if (r.version !== version) fail('Der Beleg wurde inzwischen geändert. Bitte noch einmal ansehen.', 409);
    const fileName = fileNameFor(r.draft!, r.file_name), entryId = /^entry:(.+)$/.exec(String(choice))?.[1];
    if (entryId) {
      const entry = await attachTo(r.id, entryId, 'Beleg zugewiesen' + (rename ? ' und Buchung danach benannt' : ''), { fileName, title: rename ? titleOf(r.draft!) || undefined : undefined });
      return remember('entry', entry.id, r);
    }
    if (choice === 'document') return remember('document', await saveDocument(r, fileName), r);
    const ok = choice === 'wait' ? update(r.id, { origin: { kind: 'scan', via: 'ask' } }, ['ready'])
      : choice === 'later' ? update(r.id, { origin: { kind: 'ask', later: true } }, ['ready'])
      : choice === 'private' ? filePrivate(r.id, 'Beim Zuweisen als privat abgelegt, nicht gebucht.')
      : choice === 'discard' ? discard(r.id) : fail('Bitte auswählen, was mit dem Beleg passieren soll.');
    if (!ok) fail('Schon erledigt oder nicht gefunden.', 409);
  }
  /** Erledigt die bestätigten Belege nacheinander. Scheitert einer, laufen die anderen weiter. */
  async function confirm({ items, rename }: Row) {
    if (!Array.isArray(items) || !items.length || items.length > MAX) fail('Bitte Belege auswählen.');
    const chosen = items.map((item: Row) => String(item?.choice)).filter((choice: string) => choice.startsWith('entry:'));
    if (new Set(chosen).size !== chosen.length) fail('Zwei Belege sollen an dieselbe Buchung. Bitte einen davon ändern.');
    const errors: { id: string; error: string }[] = [];
    for (const item of items as Row[])
      try { await settle(item ?? {}, rename === true); } catch (e) { errors.push({ id: String(item?.id), error: errorInfo(e).message ?? 'Das hat nicht geklappt.' }); }
    const settled = items.length - errors.length;
    if (settled) await finished();
    return { settled, errors };
  }
  return { view, confirm };
}
