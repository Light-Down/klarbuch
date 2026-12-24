import { audit, fail, json, now, today } from '../app/common.ts';
import type { Env } from '../app/worker.ts';
import { monthEnd } from '../finance/calc.ts';
import { invoiceHtml } from '../invoices/html.ts';
import { paymentRows } from '../invoices/invoices.ts';
import { tables, type Db, type Row, type Tables } from '../store/storage.ts';
import { zipStream, type ZipFile } from '../store/zip-write.ts';
import { taxSummary } from '../tax/controls.ts';
import { depreciation } from './assets.ts';
import type { Asset, Entry } from './rows.ts';

const total = (rows: { amount: number }[]) => rows.reduce((sum, x) => sum + x.amount, 0);
const amounts = (...values: unknown[]) => values.every(x => Number.isSafeInteger(x) && Number(x) >= 0);
const entriesIn = async (db: Db, period: string, order = '') =>
  (
    await db
      .prepare('SELECT * FROM entries WHERE archived=0 AND date LIKE ? ' + order)
      .bind(period + '%')
      .all<Entry>()
  ).results;
const activeAssets = async (db: Db) => (await db.prepare('SELECT * FROM assets WHERE archived=0').all<Asset>()).results;

function yearOf(url: URL) {
  const year = Number(url.searchParams.get('year'));
  if (!Number.isInteger(year) || year < 2020 || year > new Date().getFullYear() + 1) fail('Ungültiges Jahr.');
  return year;
}
function monthOf(url: URL) {
  const month = url.searchParams.get('month') || '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('Ungültiger Monat.');
  return month;
}
async function setting(db: Db, key: string) {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  return row ? JSON.parse(row.value) : {};
}
async function saveSetting(db: Db, key: string, data: Row) {
  const old = await setting(db, key);
  await db.batch([
    db
      .prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .bind(key, JSON.stringify(data)),
    audit(db, 'settings', key, 'update', old, data),
  ]);
}

/** Rechnungen, die am Monatsende noch offen waren: Zahlungen und Stornos danach zählen nicht. */
async function openInvoices(db: Db, end: string) {
  const invoices = (await db.prepare("SELECT * FROM invoices WHERE number IS NOT NULL AND kind<>'cancellation'").all()).results;
  const cancellations = (await db.prepare("SELECT parent_id,data FROM invoices WHERE kind='cancellation'").all()).results;
  const cancelled = new Set(cancellations.filter(x => JSON.parse(x.data).date <= end).map(x => x.parent_id));
  const paid = async (id: string) =>
    total(
      ((await paymentRows(db, id)) as Row[]).filter(x => x.date <= end).map(x => ({ amount: x.kind === 'refund' ? -x.amount : x.amount })),
    );
  const open = [];
  for (const invoice of invoices) {
    const data = JSON.parse(invoice.data);
    if (data.date > end || cancelled.has(invoice.id)) continue;
    let remaining = invoice.total - (await paid(invoice.id));
    for (const advance of data.advances || []) remaining -= await paid(advance.id);
    if (remaining > 0) open.push({ id: invoice.id, number: invoice.number, customer: data.customer, due: data.dueDate, remaining });
  }
  return open;
}

async function monthReport(db: Db, month: string) {
  const rows = await entriesIn(db, month, 'ORDER BY date'),
    business = rows.filter(x => x.classification !== 'private');
  const open = await openInvoices(db, monthEnd(month));
  const income = total(business.filter(x => x.type === 'income')),
    expense = total(business.filter(x => x.type === 'expense'));
  return {
    month,
    created: now(),
    rows,
    assets: (await activeAssets(db)).filter(x => x.date.startsWith(month)),
    documents: (await db.prepare('SELECT * FROM documents WHERE substr(created,1,7)=?').bind(month).all()).results,
    open,
    note: await setting(db, 'month:' + month),
    income,
    expense,
    surplus: income - expense,
    missing: business.filter(x => !x.file_name).length,
    openAmount: open.reduce((sum, x) => sum + x.remaining, 0),
  };
}

async function annualPreparation(db: Db, year: number) {
  const entries = await entriesIn(db, String(year)),
    all = await activeAssets(db);
  const operating = (type: Entry['type']) => total(entries.filter(x => x.type === type && x.classification === 'operating'));
  const assets = all.map(asset => ({ ...asset, depreciation: depreciation(asset, year) }));
  const income = operating('income'),
    operatingExpense = operating('expense'),
    written = assets.reduce((sum, x) => sum + x.depreciation, 0);
  return {
    year,
    income,
    operatingExpense,
    depreciation: written,
    preliminaryResult: income - operatingExpense - written,
    assets,
    pending: all.filter(x => x.method === 'pending' && Number(x.date.slice(0, 4)) <= year),
    unassigned: entries.filter(x => x.classification === 'asset' && !all.some(asset => asset.entry_id === x.id)),
    privateEntries: entries.filter(x => x.classification === 'private').length,
  };
}

const readme = (created: string) => `Klarbuch Datensicherung
Erstellt: ${created}

daten.json: alle Buchungen einschließlich Stornos, Rechnungen, Zahlungen, Anlagen, Einstellungen und Änderungsprotokoll.
belege/: Originaldateien einschließlich früherer Belegversionen. Zuordnung in daten.json unter files.
rechnungen/: menschenlesbare Rechnungsdokumente als HTML, im Browser druckbar als PDF.
Historie beginnt mit Einführung der Protokollfunktion; frühere Änderungen fehlen.
Diese ZIP-Datei enthält sensible Daten. Sicher und unabhängig von der App aufbewahren.
Kein automatischer Wiederherstellungsimport. Daten sind für eine spätere technische Wiederherstellung exportiert.
`;
/** Alle Belege, auch frühere aus dem Protokoll. Ein unlesbarer Protokollstand verhindert den Export nicht. */
function receiptFiles(data: Tables) {
  const files = new Map<string, { key: string; name: string }>();
  const collect = (row: Row | null) => {
    const key: string | undefined = row?.file_key;
    if (key && !key.startsWith('invoice:')) files.set(key, { key, name: row!.file_name || row!.name || key.split('/').pop() });
  };
  data.entries.forEach(collect);
  data.documents.forEach(collect);
  for (const event of data.audit_events)
    for (const state of [event.before_json, event.after_json])
      try {
        if (state) collect(JSON.parse(state));
      } catch {}
  return [...files.values()].map((file, i) => ({
    ...file,
    path: `belege/${String(i + 1).padStart(5, '0')}-${file.name.replace(/[^a-zA-Z0-9äöüÄÖÜß._-]/g, '_').slice(0, 140)}`,
  }));
}
async function backup({ DB, BUCKET }: Env) {
  const results = await DB.batch(tables.map(table => DB.prepare('SELECT * FROM ' + table))),
    created = now();
  const rows = Object.fromEntries(tables.map((table, i) => [table, results[i]!.results])) as Tables,
    files = receiptFiles(rows);
  const notice =
    'Vollständiger Datenexport. Änderungen vor Einführung der Historie sind nicht rekonstruierbar. Kein automatischer Wiederherstellungsimport.';
  const data = { format: 'klarbuch-backup', version: 1, created, notice, ...rows, files };
  const text = (name: string, content: () => string): ZipFile => ({ name, open: async () => new TextEncoder().encode(content()) });
  const archive = [
    text('daten.json', () => JSON.stringify(data, null, 2)),
    text('LIES-MICH.txt', () => readme(created)),
    ...rows.invoices.map(row => text('rechnungen/' + row.id + '.html', () => invoiceHtml(row))),
  ];
  for (const file of files) {
    if (!(await BUCKET.head(file.key))) fail('Die Sicherung kann nicht vollständig erstellt werden: Beleg ' + file.name + ' fehlt.', 503);
    const open = async () => (await BUCKET.get(file.key))?.body ?? Promise.reject(Error('Beleg fehlt'));
    archive.push({ name: file.path, open });
  }
  if (archive.length > 60000) fail('Zu viele Dateien für einen einzelnen ZIP-Export. Bitte technischen Support kontaktieren.');
  return new Response(zipStream(archive), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="Klarbuch-Sicherung-${today()}.zip"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function reportsRoute(request: Request, env: Env) {
  const url = new URL(request.url),
    db = env.DB;
  switch (request.method + ' ' + url.pathname) {
    case 'GET /api/tax':
      return json(await taxSummary(db, yearOf(url)));
    case 'POST /api/tax': {
      const year = yearOf(url),
        data = await request.json();
      const founded = Number.isInteger(data.startYear) && data.startYear >= 1900 && data.startYear <= year;
      if (!founded || !amounts(data.priorTurnover, data.estimatedTax, data.paidAdvances))
        fail('Bitte Gründungsjahr, Vorjahresumsatz und Steuerplanung prüfen.');
      await saveSetting(db, 'tax:' + year, data);
      return json(await taxSummary(db, year));
    }
    case 'GET /api/month-note':
      return json(await setting(db, 'month:' + monthOf(url)));
    case 'POST /api/month-note': {
      const month = monthOf(url),
        data = await request.json();
      if (typeof data.note !== 'string' || data.note.length > 1500 || !amounts(data.agreedAmount, data.transferredAmount))
        fail('Bitte Berichtshinweise und Beträge prüfen.');
      await saveSetting(db, 'month:' + month, data);
      return json(data);
    }
    case 'GET /api/month-report':
      return json(await monthReport(db, monthOf(url)));
    case 'GET /api/annual-preparation':
      return json(await annualPreparation(db, yearOf(url)));
    case 'GET /api/backup':
      return backup(env);
  }
  return null;
}
