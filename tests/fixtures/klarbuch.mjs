// Klarbuch direkt im Testprozess: Wegwerf-Ordner, eigene Datenbank, alle Dienste und Aufrufe wie aus der Oberfläche.
// Ein echter Server mit Port startet dagegen über beispiel-server.mjs. Netz, Mail, Bank und Stripe ersetzt der Test selbst.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../../server/app/worker.ts';
import { createServices } from '../../server/app/services.ts';
import { settingsStore } from '../../server/store/secrets.ts';
import { berlinDate, createStore } from '../../server/store/storage.ts';

// Die Gerätekennung des eigenen Rechners gehört nicht in die Rechnungsnummern der Tests.
delete process.env.KLARBUCH_NODE;

export const root = path.resolve(import.meta.dirname, '../..');
/** Ordner, der am Ende des Tests von selbst verschwindet. */
export function tempDir(name = 'test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'klarbuch-' + name + '-'));
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/** Zugangsspeicher im Arbeitsspeicher statt Schlüsselbund. */
export function memoryVault(start = {}) {
  const values = new Map(Object.entries(start));
  return { values, get: async id => values.get(id) ?? null, set: async (id, value) => void values.set(id, value) };
}
export function formData(values, file) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, String(value));
  if (file) form.set('file', file);
  return form;
}
/** Buchung für POST /api/entries: eine Ausgabe von heute, values ändert einzelne Felder. */
export const entryForm = (values, file) =>
  formData({ date: berlinDate(), type: 'expense', category: 'Software & Abos', classification: 'operating', note: '', ...values }, file);
/** Rechnung über 500 € für POST /api/invoices ({ data, kind }). */
export const invoiceData = values => ({
  sender: 'Erika Beispiel', address: 'Musterweg 1\n12345 Musterstadt', taxId: '1', iban: '', email: '', note: '', advanceIds: [],
  customer: 'Testkunde', customerAddress: 'Testweg 2\n12345 Musterstadt', date: berlinDate(), serviceDate: berlinDate(), dueDate: berlinDate(),
  items: [{ description: 'Fotos', quantity: 1, unit: 'Pauschale', price: 50000 }], ...values,
});
/** Anfrage wie aus der Oberfläche: mit Inhalt ist es ein POST, ein Objekt wird zu JSON. */
export function request(url, body, { method = body === undefined ? 'GET' : 'POST', headers } = {}) {
  const json = body !== undefined && !(body instanceof FormData);
  return new Request(url, {
    method, body: json ? JSON.stringify(body) : body,
    headers: { Origin: new URL(url).origin, ...(json && { 'Content-Type': 'application/json' }), ...headers },
  });
}

/**
 * Startet alle Dienste. options wie bei createServices, name benennt den Ordner, temp und store verwenden vorhandene.
 * send(pfad, inhalt, { method, headers }) liefert die Antwort, api(…) den Inhalt und wirft bei einem Fehler (error.status).
 */
export function klarbuch({ name, temp = tempDir(name), store = createStore(root, path.join(temp, 'data')), ...options } = {}) {
  const { origin = 'http://127.0.0.1:8789' } = options, { dataRoot } = store, archiveRoot = path.join(temp, 'archive');
  const services = createServices({
    root, store, worker, origin, archiveRoot, driveRoot: null, environment: { id: 'test', label: 'Testumgebung', testing: true },
    paymentLinkOptions: { cliEnabled: false }, ...options,
  });
  async function send(pathname, body, settings) {
    const asked = request(origin + pathname, body, settings);
    return await services.route(asked.clone())
      ?? worker.fetch(await services.prepareRequest(asked), { DB: store.DB, BUCKET: store.BUCKET });
  }
  async function api(pathname, body, settings) {
    const response = await send(pathname, body, settings), type = response.headers.get('Content-Type') ?? '';
    const value = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    if (!response.ok) throw Object.assign(Error(value.error ?? response.status + ' ' + pathname), { status: response.status });
    return value;
  }
  function close() {
    services.stop();
    store.close();
  }
  return { temp, dataRoot, archiveRoot: options.archiveRoot ?? archiveRoot, origin, store, db: store.sqlite, settings: settingsStore(store), services, send, api, close };
}
