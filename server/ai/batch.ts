// @ts-nocheck
// Sammelaufträge (Message Batches) für alles, was nicht eilt: halber Preis, Antwort meist innerhalb einer Stunde, spätestens nach 24 Stunden.
// Ablauf: enqueue() legt einen Auftrag in die Tabelle. tick() (alle 15 Minuten) schickt gesammelte Aufträge als einen Batch ab,
// holt fertige Batches ab und übergibt jedes Ergebnis an den Handler seiner Art. Gespeichert wird nur, was zum Weiterverarbeiten nötig ist.
import { currentDb } from '../store/storage.ts';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { readJson, withMoreRoom } from './assist.ts';

const SEND_AFTER = 10 * 60 * 1000, SEND_AT = 20, MAX_PER_BATCH = 200, KEEP_DAYS = 14;

export function anthropicBatches({ apiKey, baseURL }) {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120000, ...(baseURL ? { baseURL } : {}) });
  return {
    create: requests => client.messages.batches.create({ requests }),
    retrieve: id => client.messages.batches.retrieve(id),
    results: async id => { const out = []; for await (const r of await client.messages.batches.results(id)) out.push(r); return out; }
  };
}

export function createAiBatch({ store, apiKey = async () => null, clientFactory = anthropicBatches, meter = () => {}, now = () => Date.now() }) {
  const db = currentDb(store), handlers = new Map();
  db.exec(`CREATE TABLE IF NOT EXISTS ai_batch_jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, feature TEXT NOT NULL, params TEXT, meta TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', batch_id TEXT, tries INTEGER NOT NULL DEFAULT 0, error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`);
  db.exec('CREATE INDEX IF NOT EXISTS ai_batch_jobs_status ON ai_batch_jobs (status, batch_id)');
  const stamp = () => new Date(now()).toISOString();
  // custom_id darf nur Buchstaben, Ziffern, _ und - enthalten (höchstens 64 Zeichen). Gleiche Art + gleicher Schlüssel = derselbe Auftrag.
  const idFor = (kind, key) => kind.replace(/[^a-z0-9]/gi, '').slice(0, 20) + '_' + crypto.createHash('sha256').update(kind + '|' + key).digest('hex').slice(0, 40);

  const on = (kind, handler) => { handlers.set(kind, handler); };
  const has = (kind, key) => !!db.prepare('SELECT 1 FROM ai_batch_jobs WHERE id=?').get(idFor(kind, key));
  function enqueue(kind, key, { feature, params, meta = {} }) {
    return db.prepare('INSERT OR IGNORE INTO ai_batch_jobs (id,kind,feature,params,meta,status,created,updated) VALUES (?,?,?,?,?,?,?,?)')
      .run(idFor(kind, key), kind, feature, JSON.stringify(params), JSON.stringify(meta), 'queued', stamp(), stamp()).changes === 1;
  }

  let running = null;
  async function tick() {
    if (running) return running;
    running = (async () => {
      const key = await apiKey(); if (!key) return { skipped: true };
      const client = clientFactory({ apiKey: key });
      const done = await collect(client), sent = await send(client);
      db.prepare("DELETE FROM ai_batch_jobs WHERE status IN ('done','error') AND updated<?").run(new Date(now() - KEEP_DAYS * 864e5).toISOString());
      return { sent, done };
    })().finally(() => { running = null; });
    return running;
  }
  async function send(client) {
    const queued = db.prepare("SELECT id,params,created FROM ai_batch_jobs WHERE status='queued' ORDER BY created LIMIT ?").all(MAX_PER_BATCH);
    if (!queued.length) return 0;
    if (queued.length < SEND_AT && now() - Date.parse(queued[0].created) < SEND_AFTER) return 0; // noch etwas sammeln
    const batch = await client.create(queued.map(j => ({ custom_id: j.id, params: JSON.parse(j.params) })));
    const mark = db.prepare("UPDATE ai_batch_jobs SET status='sent',batch_id=?,tries=tries+1,updated=? WHERE id=?");
    for (const j of queued) mark.run(batch.id, stamp(), j.id);
    return queued.length;
  }
  async function collect(client) {
    let n = 0;
    for (const { batch_id: id } of db.prepare("SELECT DISTINCT batch_id FROM ai_batch_jobs WHERE status='sent'").all()) {
      const b = await client.retrieve(id).catch(() => null);
      if (!b || b.processing_status !== 'ended') continue;
      const results = await client.results(id), seen = new Set();
      for (const r of results) {
        const job = db.prepare('SELECT * FROM ai_batch_jobs WHERE id=? AND batch_id=?').get(r.custom_id, id); if (!job) continue;
        seen.add(job.id); n++;
        if (r.result?.type !== 'succeeded') { retryOrFail(job, r.result?.type || 'unbekannt'); continue; }
        const message = r.result.message;
        meter(job.feature, message.model, message.usage, { batch: true });
        try {
          await handlers.get(job.kind)?.(readJson(message), JSON.parse(job.meta));
          db.prepare("UPDATE ai_batch_jobs SET status='done',params=NULL,updated=? WHERE id=?").run(stamp(), job.id);
        } catch (e) {
          // Abgeschnitten: im nächsten Sammelauftrag mit mehr Platz noch einmal.
          const more = e?.truncated && withMoreRoom(JSON.parse(job.params));
          if (more) { db.prepare('UPDATE ai_batch_jobs SET params=? WHERE id=?').run(JSON.stringify(more), job.id); retryOrFail(job, 'nicht vollständig'); continue; }
          db.prepare("UPDATE ai_batch_jobs SET status='error',params=NULL,error=?,updated=? WHERE id=?").run(String(e?.message || e).slice(0, 300), stamp(), job.id);
        }
      }
      // Was im Ergebnis fehlt (sollte nicht vorkommen), kommt wieder in die Warteschlange.
      for (const job of db.prepare("SELECT * FROM ai_batch_jobs WHERE status='sent' AND batch_id=?").all(id)) if (!seen.has(job.id)) retryOrFail(job, 'fehlt im Ergebnis');
    }
    return n;
  }
  function retryOrFail(job, reason) {
    if (job.tries < 2) db.prepare("UPDATE ai_batch_jobs SET status='queued',batch_id=NULL,error=?,updated=? WHERE id=?").run(reason, stamp(), job.id);
    else db.prepare("UPDATE ai_batch_jobs SET status='error',params=NULL,error=?,updated=? WHERE id=?").run(reason, stamp(), job.id);
  }
  const status = () => Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM ai_batch_jobs GROUP BY status').all().map(r => [r.status, r.n]));
  return { on, has, enqueue, tick, status };
}
