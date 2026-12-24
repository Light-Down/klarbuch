// Belegsammlung: alle Belege und Dokumente mit verständlichen Namen. Zuerst aus den eigenen Daten (Rechnung, Kunde,
// Vertragsnummer), sonst aus einem gespeicherten KI- oder Handnamen. Was so nicht klar wird, benennt die KI im Hintergrund.
import fs from 'node:fs';
import { fail, json, now } from '../app/common.ts';
import type { Settings } from '../store/secrets.ts';
import { currentDb, readJson, type Row, type Store } from '../store/storage.ts';
import { clip } from '../bank/shared.ts';
import { dayText, detectType } from './draft.ts';
import type { Extraction, LibraryItem } from './types.ts';

interface Invoice { number: string; kind: string; customer: string; data: string }
export interface Reader {
  configured(): Promise<boolean>;
  read(file: { bytes: Uint8Array; contentType: string; fileName: string }): Promise<Extraction>;
  friendlyError(error: unknown): string;
}

const invoiceKinds: Record<string, string> = { advance: 'Anzahlung', final: 'Schlussrechnung', cancellation: 'Storno' };
const documentKinds: Record<string, string> = { contract: 'Vertrag', receipt: 'Beleg' };
const ownNames = ['Beleg', 'E-Rechnung', 'Kontoauszug', 'Vertrag'], readableTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const invoiceNumber = (text: string) => text.match(/\b(?:RE|ST)-\d{4}-[A-Z]?\d{4}\b/)?.[0] ?? '';
const parsed = (read: () => Row): Row => { try { return read(); } catch { return {}; } };

export function createLibrary({ store, settings, reader }: { store: Store; settings: Settings; reader: Reader }) {
  const db = currentDb(store), naming = new Map<string, Promise<void>>();
  const nameKey = (source: string, id: string) => `receipt-name/${source}/${id}`, failedKey = (source: string, id: string) => nameKey(source, id) + '/failed';

  function known() {
    const byId = new Map<string, Invoice>(), byNumber = new Map<string, Invoice>();
    for (const r of db.prepare('SELECT id,number,kind,data FROM invoices').all() as Row[]) {
      const customer = clip(parsed(() => JSON.parse(r.data)).customer, Infinity);
      const invoice = { number: r.number, kind: invoiceKinds[r.kind] || 'Rechnung', customer, data: r.data };
      byId.set(r.id, invoice);
      if (r.number) byNumber.set(r.number, invoice);
    }
    // Verträge von der Website: documentId → Kunde (contract-sync).
    const contracts = new Map(settings.list('contract-sync/contract/').filter(c => c.documentId).map(c => [c.documentId, c]));
    const contract = (documentId: string, reference: string) => {
      const synced = contracts.get(documentId);
      if (synced?.customer) return { customer: String(synced.customer), number: byId.get(synced.invoiceId)?.number };
      return [...byId.values()].find(invoice => invoice.customer && invoice.data.includes(reference));
    };
    return { byId, byNumber, contract };
  }

  function describeEntry(e: Row, { byId, byNumber }: ReturnType<typeof known>): LibraryItem {
    const fromInvoice = !!e.file_key?.startsWith('invoice:');
    const base = {
      source: 'entry', id: e.id, date: e.date, amount: e.amount, type: e.type, category: e.category, fileName: e.file_name,
      url: '/api/file/' + encodeURIComponent(e.id), readable: !fromInvoice, party: '', origin: 'regel', clear: true,
    } as const;
    const custom = settings.get(nameKey('entry', e.id));
    if (custom) return { ...base, title: custom.title, party: custom.party || '', kind: custom.kind || (e.type === 'income' ? 'Einnahme' : 'Ausgabe'), origin: custom.origin };
    const own = fromInvoice && byId.get(e.file_key.slice(8));
    if (own) return { ...base, title: own.customer || e.description, kind: own.kind + ' ' + (own.number || '') };
    const number = invoiceNumber(e.description), invoice = byNumber.get(number);
    if (/^Stripe-Gebühr/i.test(e.description))
      return { ...base, title: 'Stripe-Gebühr' + (invoice?.customer ? ' · ' + invoice.customer : ''), kind: 'Gebührennachweis' + (number && ' zu ' + number) };
    if (invoice && /^Barzahlung/i.test(e.description)) return { ...base, title: invoice.customer, kind: 'Quittung ' + number };
    if (invoice) return { ...base, title: invoice.customer || e.description, kind: invoice.kind + ' ' + number };
    // Mit der KI gebuchte Belege tragen den Anbieter im Vermerk: „KI-Beleg · Anbieter · Nr. …“.
    const vendor = String(e.note || '').match(/KI-Beleg · ([^·]+?) ·/)?.[1];
    if (vendor) return { ...base, title: vendor.trim(), party: e.description, kind: 'Rechnung' };
    const [title, ...rest] = e.description.split(' · '), income = e.type === 'income';
    // Ausgaben ohne erkennbaren Anbieter liest die KI und setzt den Anbieter als Namen.
    return { ...base, title, party: rest.join(' · '), kind: income ? 'Einnahme' : 'Rechnung', origin: 'buchung', clear: income };
  }

  function describeDocument(d: Row, { byNumber, contract }: ReturnType<typeof known>): LibraryItem {
    const base = {
      source: 'document', id: d.id, date: d.created.slice(0, 10), amount: null, type: null, category: null, fileName: d.name,
      url: '/api/documents/' + encodeURIComponent(d.id), docKind: d.kind, readable: true, party: '', origin: 'regel', clear: true,
    } as const;
    const custom = settings.get(nameKey('document', d.id));
    if (custom) return { ...base, title: custom.title, party: custom.party || '', kind: custom.kind || 'Dokument', date: custom.date || base.date, origin: custom.origin };
    const signed = d.name.match(/MM-(\d{4})(\d{2})(\d{2})-[0-9A-F]{8}/);
    if (signed) {
      const date = signed.slice(1, 4).join('-'), found = contract(d.id, signed[0]);
      return { ...base, title: found ? found.customer : 'Vertrag vom ' + dayText(date), kind: 'Vertrag' + (found?.number ? ' zu ' + found.number : ''), date, clear: !!found };
    }
    const number = invoiceNumber(d.name), invoice = byNumber.get(number);
    if (invoice) return { ...base, title: invoice.customer || number, kind: (/quittung/i.test(d.name) ? 'Quittung' : invoice.kind) + ' ' + number };
    const kind = documentKinds[d.kind] || (ownNames.includes(d.kind) ? d.kind : 'Dokument');
    return { ...base, title: d.name.replace(/\.[a-z]+$/i, ''), kind, origin: 'datei', clear: false };
  }

  function list(year: string) {
    const own = known(), one = /^\d{4}$/.test(year);
    const entries = db.prepare(`SELECT * FROM entries WHERE archived=0${one ? ' AND date LIKE ?' : ''} ORDER BY date DESC, created DESC`).all(...(one ? [year + '%'] : [])) as Row[];
    return {
      receipts: entries.filter(e => e.file_name).map(e => describeEntry(e, own)),
      missing: entries.filter(e => !e.file_name && e.classification !== 'private')
        .map(({ id, date, amount, type, category, description }) => ({ id, date, amount, type, category, title: description })),
      documents: (db.prepare('SELECT * FROM documents ORDER BY created DESC').all() as Row[]).map(d => describeDocument(d, own)),
    };
  }

  const rowOf = (source: string, id: string) => (source === 'entry'
    ? db.prepare('SELECT file_key,file_name name FROM entries WHERE id=?')
    : db.prepare('SELECT file_key,name FROM documents WHERE id=?')).get(id) as Row | undefined;
  /** Datei einer Buchung oder eines Dokuments, null wenn die KI sie nicht lesen kann. */
  function storedFile(source: string, id: string) {
    const row = rowOf(source, id);
    if (!row?.file_key || row.file_key.startsWith('invoice:')) return null;
    const file = store.filePath(row.file_key);
    if (!fs.existsSync(file)) return null;
    const bytes = fs.readFileSync(file), stored = parsed(() => readJson(file + '.json')).contentType;
    const contentType = detectType(row.name || '', bytes) || (readableTypes.includes(stored) ? stored as string : null);
    return contentType ? { bytes, contentType, fileName: row.name as string } : null;
  }

  async function nameWithAi(source: string, id: string) {
    try {
      if (!(await reader.configured())) return;
      const file = storedFile(source, id);
      if (!file) return settings.set(failedKey(source, id), { at: now(), reason: 'Datei nicht lesbar' });
      const r = await reader.read(file), title = (r.vendor || r.description || file.fileName).slice(0, 80);
      settings.set(nameKey(source, id), {
        title, party: r.description !== title ? r.description : '', kind: r.documentType === 'Sonstiges' ? 'Dokument' : r.documentType,
        date: r.invoiceDate || undefined, origin: 'ki', at: now(),
      });
    } catch (e) {
      settings.set(failedKey(source, id), { at: now(), reason: reader.friendlyError(e) });
    }
  }
  /** Jede Datei nur einmal zur gleichen Zeit. */
  function name(source: string, id: string) {
    const key = source + '/' + id;
    if (!naming.has(key)) naming.set(key, nameWithAi(source, id).finally(() => naming.delete(key)));
    return naming.get(key)!;
  }

  async function rename(request: Request, source: string, id: string, byAi: boolean) {
    if (request.method !== 'POST' || request.headers.get('Origin') !== new URL(request.url).origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (!rowOf(source, id)) fail('Beleg nicht gefunden.', 404);
    if (byAi) {
      if (!(await reader.configured())) fail('Bitte zuerst den API-Schlüssel hinterlegen.');
      if (!storedFile(source, id)) fail('Diese Datei kann die KI nicht lesen.');
      settings.remove(failedKey(source, id));
      await name(source, id);
      const failed = settings.get(failedKey(source, id));
      if (failed) fail(failed.reason, 502);
      return json({ ok: true });
    }
    const body = await request.json() as Row, title = clip(body.title, 80);
    if (title) settings.set(nameKey(source, id), { title, party: clip(body.party, 120), kind: clip(body.kind, 40) || undefined, origin: 'hand', at: now() });
    else settings.remove(nameKey(source, id));
    return json({ ok: true });
  }

  /** Wege unter /api/local/receipts/; null, wenn keiner passt. */
  return async function route(request: Request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/api/local/receipts/library' && request.method === 'GET') {
      const out = list(searchParams.get('year') || ''), configured = await reader.configured();
      // Unklare Namen klärt die KI im Hintergrund, je Aufruf höchstens fünf und jeden nur einmal.
      const unclear = configured ? [...out.documents, ...out.receipts].filter(item => !item.clear && !settings.get(failedKey(item.source, item.id))) : [];
      for (const item of unclear.slice(0, 5)) void name(item.source, item.id);
      return json({ ...out, configured, naming: naming.size });
    }
    const [, source, id, verb] = pathname.match(/^\/api\/local\/receipts\/(entry|document)\/([^/]+)\/(name|ai-name)$/) ?? [];
    return source ? rename(request, source, decodeURIComponent(id), verb === 'ai-name') : null;
  };
}
