// Sammelaufträge (Message Batches) für alles, was nicht eilt: halber Preis, Antwort meist innerhalb einer Stunde, spätestens nach 24 Stunden.
// Ablauf: enqueue() legt einen Auftrag in die Tabelle. tick() (alle 15 Minuten) schickt gesammelte Aufträge als einen Batch ab,
// holt fertige Batches ab und übergibt jedes Ergebnis an den Handler seiner Art. Gespeichert wird nur, was zum Weiterverarbeiten nötig ist.
import Anthropic from '@anthropic-ai/sdk';
import { errorInfo } from '../app/common.ts';
import { currentDb, sha, type Row, type Store } from '../store/storage.ts';
import { readJson, withMoreRoom, type Params } from './assist.ts';
import type { Meter } from './usage.ts';

const SEND_AFTER = 10 * 60 * 1000, SEND_AT = 20, MAX_PER_BATCH = 200, KEEP_DAYS = 14;
type Handler = (data: any, meta: any) => unknown;

function anthropicBatches({ apiKey }: { apiKey: string }) {
  const { batches } = new Anthropic({ apiKey, maxRetries: 2, timeout: 120000 }).messages;
  return {
    create: (requests: { custom_id: string; params: Params }[]) => batches.create({ requests }),
    retrieve: (id: string) => batches.retrieve(id),
    results: (id: string) => batches.results(id),
  };
}
type Client = ReturnType<typeof anthropicBatches>;

interface Options {
  store: Store; apiKey: () => Promise<string | null>; meter: Meter;
  clientFactory?: typeof anthropicBatches; now?: () => number;
}
export function createAiBatch({ store, apiKey, clientFactory = anthropicBatches, meter, now = Date.now }: Options) {
  const db = currentDb(store), handlers = new Map<string, Handler>();
  db.exec(`CREATE TABLE IF NOT EXISTS ai_batch_jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, feature TEXT NOT NULL, params TEXT, meta TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', batch_id TEXT, tries INTEGER NOT NULL DEFAULT 0, error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`);
  db.exec('CREATE INDEX IF NOT EXISTS ai_batch_jobs_status ON ai_batch_jobs (status, batch_id)');
  const stamp = (at = now()) => new Date(at).toISOString();
  const update = (job: Row, values: Row) =>
    db.prepare(`UPDATE ai_batch_jobs SET ${Object.keys(values).map(name => name + '=?,').join('')}updated=? WHERE id=?`)
      .run(...Object.values(values), stamp(), job.id);

  function enqueue(kind: string, key: string, { feature, params, meta = {} }: { feature: string; params: Params; meta?: unknown }) {
    // custom_id darf nur Buchstaben, Ziffern, _ und - enthalten (höchstens 64 Zeichen). Gleiche Art + gleicher Schlüssel = derselbe Auftrag.
    const id = kind.replace(/[^a-z0-9]/gi, '').slice(0, 20) + '_' + sha(kind + '|' + key).slice(0, 40);
    return db.prepare('INSERT OR IGNORE INTO ai_batch_jobs (id,kind,feature,params,meta,created,updated) VALUES (?,?,?,?,?,?,?)')
      .run(id, kind, feature, JSON.stringify(params), JSON.stringify(meta), stamp(), stamp()).changes === 1;
  }

  async function run() {
    const key = await apiKey();
    if (!key) return { skipped: true };
    const client = clientFactory({ apiKey: key }), done = await collect(client), sent = await send(client);
    db.prepare("DELETE FROM ai_batch_jobs WHERE status IN ('done','error') AND updated<?").run(stamp(now() - KEEP_DAYS * 864e5));
    return { sent, done };
  }
  let running: ReturnType<typeof run> | null = null;
  const tick = () => (running ??= run().finally(() => { running = null; }));

  async function send(client: Client) {
    const queued: Row[] = db.prepare("SELECT * FROM ai_batch_jobs WHERE status='queued' ORDER BY created LIMIT ?").all(MAX_PER_BATCH);
    if (!queued.length) return 0;
    if (queued.length < SEND_AT && now() - Date.parse(queued[0]!.created) < SEND_AFTER) return 0; // noch etwas sammeln
    const batch = await client.create(queued.map(job => ({ custom_id: job.id, params: JSON.parse(job.params) })));
    for (const job of queued) update(job, { status: 'sent', batch_id: batch.id, tries: job.tries + 1 });
    return queued.length;
  }
  async function collect(client: Client) {
    let done = 0;
    for (const { batch_id: id } of db.prepare("SELECT DISTINCT batch_id FROM ai_batch_jobs WHERE status='sent'").all() as Row[]) {
      const batch = await client.retrieve(id).catch(() => null);
      if (batch?.processing_status !== 'ended') continue;
      for await (const { custom_id, result } of await client.results(id)) {
        const job: Row | undefined = db.prepare('SELECT * FROM ai_batch_jobs WHERE id=? AND batch_id=?').get(custom_id, id);
        if (!job) continue;
        done++;
        if (result.type === 'succeeded') await finish(job, result.message);
        else retryOrFail(job, result.type);
      }
      // Was im Ergebnis fehlt (sollte nicht vorkommen), kommt wieder in die Warteschlange.
      for (const job of db.prepare("SELECT * FROM ai_batch_jobs WHERE status='sent' AND batch_id=?").all(id)) retryOrFail(job, 'fehlt im Ergebnis');
    }
    return done;
  }
  async function finish(job: Row, message: Anthropic.Message) {
    meter(job.feature, message.model, message.usage, { batch: true });
    try {
      await handlers.get(job.kind)?.(readJson(message), JSON.parse(job.meta));
      update(job, { status: 'done', params: null });
    } catch (e) {
      // Abgeschnitten: im nächsten Sammelauftrag mit mehr Platz noch einmal.
      const more = (e as { truncated?: boolean }).truncated && withMoreRoom(JSON.parse(job.params));
      if (more) retryOrFail(job, 'nicht vollständig', { params: JSON.stringify(more) });
      else update(job, { status: 'error', params: null, error: String(errorInfo(e).message || e).slice(0, 300) });
    }
  }
  const retryOrFail = (job: Row, error: string, change: Row = {}) =>
    update(job, job.tries < 2 ? { ...change, status: 'queued', batch_id: null, error } : { status: 'error', params: null, error });

  return { on: (kind: string, handler: Handler) => { handlers.set(kind, handler); }, enqueue, tick };
}
