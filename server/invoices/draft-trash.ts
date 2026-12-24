// Papierkorb für Rechnungsentwürfe: verschieben und zurückholen. Ausgestellte oder versendete Rechnungen bleiben.
import { audit, fail, json, now } from '../app/common.ts';
import type { Settings } from '../store/secrets.ts';
import type { Row, Store } from '../store/storage.ts';

export const createDraftTrash = ({ store, settings }: { store: Store; settings: Settings }) => ({
  async route(request: Request) {
    const url = new URL(request.url), match = url.pathname.match(/^\/api\/local\/invoices\/([^/]+)\/(delete-draft|restore-draft)$/);
    if (!match) return null;
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const id = decodeURIComponent(match[1]), deleted = match[2] === 'delete-draft', db = store.sqlite;
    const row: Row | undefined = db.prepare('SELECT * FROM invoices WHERE id=?').get(id);
    if (!row) fail('Entwurf nicht gefunden.', 404);
    if (row.number || row.status !== 'draft' || db.prepare('SELECT id FROM payments WHERE invoice_id=?').get(id)
      || settings.list('delivery/outbox/').some(x => x.invoiceId === id))
      fail('Ausgestellte oder versendete Rechnungen bleiben erhalten. Bitte „Rechnung stornieren“ verwenden.', 409);
    const data = JSON.parse(row.data), { version } = await request.json();
    if (!!data.draftDeletedAt === deleted) return json({ ok: true, id, deleted });
    if (version !== row.version) fail('Der Entwurf wurde inzwischen verändert. Bitte neu laden.', 409);
    if (deleted) data.draftDeletedAt = now();
    else delete data.draftDeletedAt;
    const after = { ...row, data: JSON.stringify(data), version: row.version + 1 };
    db.exec('BEGIN');
    try {
      const change = db
        .prepare('UPDATE invoices SET data=?,version=version+1 WHERE id=? AND version=? AND number IS NULL')
        .run(after.data, id, row.version);
      if (change.changes !== 1) fail('Entwurf inzwischen verändert.', 409);
      const reason = deleted ? 'Unversendeten Entwurf in den Papierkorb verschoben' : 'Entwurf wiederhergestellt';
      audit(store.DB, 'invoice', id, deleted ? 'delete_draft' : 'restore_draft', row, after, reason).execute();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return json({ ok: true, id, deleted });
  },
});
