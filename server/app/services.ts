// Verdrahtet alle Bereiche und beantwortet die Wege unter /api/local/…, die zu keinem Bereich gehören.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createAsk } from '../ai/ask.ts';
import { createAssist } from '../ai/assist.ts';
import { createAiBatch } from '../ai/batch.ts';
import { createStage } from '../ai/stage.ts';
import { createAiUsage } from '../ai/usage.ts';
import { createBank } from '../bank/bank.ts';
import { createMatcher } from '../bank/match.ts';
import { createIncomeOverview } from '../books/income-overview-route.ts';
import { createContractSync } from '../crm/contract-sync.ts';
import { createCrm } from '../crm/crm.ts';
import { createPaymentLinks } from '../crm/payment-links.ts';
import { createStripeSandbox } from '../crm/stripe.ts';
import { createFinance } from '../finance/finance.ts';
import { createDelivery } from '../invoices/delivery.ts';
import { createDraftTrash } from '../invoices/draft-trash.ts';
import { createHistorical } from '../invoices/historical.ts';
import { createInvoicePdf } from '../invoices/invoice-pdf.ts';
import { migrateStoredLogos } from '../invoices/logo.ts';
import { createMailReceipts } from '../receipts/mail-receipts.ts';
import { createReceiptAi } from '../receipts/receipt-ai.ts';
import { createArchive, openStatus } from '../store/archive.ts';
import { createBackup } from '../store/backup.ts';
import { createErsatzImport } from '../store/ersatz.ts';
import { makeDir, writeNew } from '../store/files.ts';
import { createLiveCopy } from '../store/live-copy.ts';
import { annualCsv, annualHtml, monthHtml, renderPdf } from '../store/pdf.ts';
import { createRestore } from '../store/restore.ts';
import { settingsStore } from '../store/secrets.ts';
import { berlinDate, stamp, tables, type Row, type Store } from '../store/storage.ts';
import { cloudUpload, createYearArchive } from '../store/year-archive.ts';
import { createHomeOffice } from '../tax/home-office.ts';
import { createIncomeTax } from '../tax/income-tax-route.ts';
import { errorInfo, fail, json, today } from './common.ts';
import type { Environment } from './environments.ts';
import type { Worker } from './worker.ts';
import { createWorklog } from './worklog.ts';

type Options<Create extends (options: any) => unknown> = Partial<Parameters<Create>[0]>;
export interface ServiceOptions {
  root: string;
  archiveRoot: string;
  driveRoot: string | null;
  store: Store;
  worker: Worker;
  environment?: Environment;
  origin?: string;
  bankSource?: 'bank' | 'off' | { mirror: string };
  liveSource?: string | null;
  // Für Tests: ersetzt einzelne Bausteine der Bereiche, z. B. den Netzzugriff.
  aiBatchOptions?: Options<typeof createAiBatch>;
  askOptions?: Options<typeof createAsk>;
  assistOptions?: Options<typeof createAssist>;
  bankOptions?: Options<typeof createBank>;
  contractSyncOptions?: Options<typeof createContractSync>;
  deliveryOptions?: Options<typeof createDelivery>;
  financeOptions?: Options<typeof createFinance>;
  liveCopyOptions?: Options<typeof createLiveCopy>;
  mailOptions?: Options<typeof createMailReceipts>;
  matchOptions?: Options<typeof createMatcher>;
  paymentLinkOptions?: Options<typeof createPaymentLinks>;
  receiptAiOptions?: Options<typeof createReceiptAi>;
  stageOptions?: Options<typeof createStage>;
  stripeOptions?: Options<typeof createStripeSandbox>;
  yearArchiveOptions?: Options<typeof createYearArchive>;
}
type Module = { route(request: Request): Promise<Response | null | undefined> | Response | null };

const exec = promisify(execFile);
const brandTypes: Record<string, string> = {
  svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json',
};
const file = (bytes: Uint8Array, type: string, headers: Record<string, string>) =>
  new Response(new Uint8Array(bytes), { headers: { 'Content-Type': type, ...headers } });

/** Feste Dateien außerhalb der Oberfläche: Anleitung und Marke. */
const staticFiles = (root: string): Module => ({
  route({ method, url }) {
    const { pathname } = new URL(url);
    // Anleitung. Eine eigene Fassung (nicht im git) hat Vorrang.
    const guide = method === 'GET' && pathname.match(/^\/anleitung\.(txt|pdf)$/)?.[1];
    if (guide) {
      const own = path.join(root, 'Anleitung.local.' + guide), source = fs.existsSync(own) ? own : path.join(root, 'Anleitung.' + guide);
      return file(fs.readFileSync(source), guide === 'pdf' ? 'application/pdf' : 'text/plain; charset=utf-8', {
        'Content-Disposition': `attachment; filename="Klarbuch-Anleitung.${guide}"`,
      });
    }
    // Logo, Schriften (Geist) und App-Symbole aus brand/. Nur Dateien, die dort wirklich liegen.
    if (method !== 'GET' || !/^\/brand\/(?:(?:logo|fonts)\/)?[\w.@-]+$/.test(pathname)) return null;
    const source = path.join(root, pathname.slice(1)), type = brandTypes[pathname.split('.').pop()!];
    return type && fs.existsSync(source) ? file(fs.readFileSync(source), type, { 'Cache-Control': 'public, max-age=86400' }) : null;
  },
});

export function createServices({
  root, archiveRoot, driveRoot, store, worker,
  environment = { id: 'main', label: 'Buchhaltung', testing: false },
  origin = 'http://127.0.0.1:8787',
  bankSource = 'bank',
  liveSource = null,
  ...options
}: ServiceOptions) {
  const tempRoot = path.join(store.dataRoot, 'work'), settings = settingsStore(store), { status, save } = openStatus(store.dataRoot);
  makeDir(tempRoot);
  const internal = (endpoint: string) =>
    worker.fetch(new Request('http://127.0.0.1:8787' + endpoint), { DB: store.DB, BUCKET: store.BUCKET });
  const read = async (endpoint: string) => {
    const response = await internal(endpoint), body = await response.json();
    if (!response.ok) throw Error(body.error);
    return body;
  };

  const archive = createArchive({
    store, settings, archiveRoot, driveRoot, tempRoot, status, save, invoiceCopies: () => invoicePdf.reconcileCopies(),
  });
  const { structure, issuedPath, reconcile, retryDrivePdfs, mirror } = archive;
  const { backup, needsBackup, backupIdle, dbKey } = createBackup({
    store, environment, archive, archiveRoot, driveRoot, tempRoot, status, save, exportData: () => internal('/api/backup'),
  });
  const restore = createRestore({ root, store, environment, archive, archiveRoot, backup, activated: () => delivery.recover() });

  // Baut die Datei, ohne etwas abzulegen. Der Download (report-file) und die Ablage (exportReport) nutzen dasselbe.
  async function buildReport(kind: string, period: string) {
    if (!['month', 'annual', 'csv'].includes(kind)) fail('Unbekannter Export.');
    if (kind === 'month' && !/^(20\d{2})-(0[1-9]|1[0-2])$/.test(period)) fail('Ungültiger Berichtsmonat.');
    const lastYear = Number(berlinDate().slice(0, 4)) + 1;
    if (kind !== 'month' && (!/^20\d{2}$/.test(period) || Number(period) > lastYear || Number(period) < 2020)) fail('Ungültiges Berichtsjahr.');
    const rows: Row[] = (await read('/api/entries')).sort((a: Row, b: Row) => a.date.localeCompare(b.date));
    if (kind === 'csv')
      return { rows, bytes: Buffer.from(annualCsv(period, rows)), extension: 'csv', folder: 'Jahresabschluss', label: 'Jahresbuchungen' };
    if (kind === 'month') {
      const bytes = await renderPdf(monthHtml(await read('/api/month-report?month=' + period)), tempRoot);
      return { rows, bytes, extension: 'pdf', folder: 'Berichte', label: 'Monatsbericht' };
    }
    const bytes = await renderPdf(annualHtml(period, rows, await read('/api/annual-preparation?year=' + period)), tempRoot);
    return { rows, bytes, extension: 'pdf', folder: 'Jahresabschluss', label: 'Jahresuebersicht' };
  }
  async function exportReport(kind: string, period: string) {
    const { rows, bytes, extension, folder, label } = await buildReport(kind, period), year = period.slice(0, 4);
    structure(year);
    const missingEntries = rows
      .filter(x => x.date.startsWith(period) && x.classification !== 'private' && !x.file_name)
      .map(({ id, date, description, amount, type, category }) => ({ id, date, description, amount, type, category }));
    const target = path.join(archiveRoot, year, folder, period + '_' + label + '_' + stamp() + '.' + extension);
    writeNew(target, bytes);
    const reconstructions = (await read('/api/invoices') as Row[])
      .filter(x => JSON.parse(x.data).historical && x.payments.some((payment: Row) => payment.date.startsWith(period)))
      .map(x => ({ id: x.id, number: x.number, customer: JSON.parse(x.data).customer }));
    return { path: target, name: path.basename(target), missing: missingEntries.length, missingEntries, reconstructions };
  }

  // Jahresarchiv zur Aufbewahrung: am 1. Januar von selbst, angestoßen vom Viertelstunden-Takt in main.ts.
  const yearArchive = createYearArchive({
    store, archiveRoot, driveRoot, environment, reconcile, backup, buildReport, ...options.yearArchiveOptions,
  });
  const historical = createHistorical({ store, environment, tempRoot, reconcile });
  const incomeTax = createIncomeTax({ store, worker, tempRoot });
  // KI-Verbrauch: jeder Claude-Aufruf meldet Tokens (auch Zwischenspeicher) und Kosten, angezeigt im KI-Bereich.
  const aiUsage = createAiUsage({ store }), meter = aiUsage.record;
  const receiptAi = createReceiptAi({ store, worker, origin, reconcile, meter, ...options.receiptAiOptions });
  const apiKey = () => receiptAi.apiKey();
  // Sammelaufträge (halber Preis) für Nicht-Eiliges; abgeschickt und abgeholt alle 15 Minuten in periodic.
  const aiBatch = createAiBatch({ store, apiKey, meter, ...options.aiBatchOptions });
  const stage = createStage({ store, ...options.stageOptions });
  const assist = createAssist({ store, apiKey, meter, prefilterStage: stage, ...options.assistOptions });
  // Abgleich Beleg ↔ Abbuchung ↔ Buchung: läuft nach jedem Bankabruf, nach jedem neuen Beleg und nach dem Buchen von Hand.
  const matcher = createMatcher({ store, receiptAi, reconcile, ...options.matchOptions });
  receiptAi.setHooks({ unmatched: () => matcher.run(), changed: () => matcher.schedule() });
  const bank = createBank({
    store, worker, origin, environment, reconcile, backup, meter, source: bankSource,
    learnedRule: assist.learnedRule, beforeSuggest: () => matcher.run(), changed: () => matcher.schedule(),
    settlePayout: (tx, taken) => stripe.settlePayout(tx, taken), ...options.bankOptions,
  });
  // Finanzen (dritter Arbeitsbereich): liest die Kontoumsätze nur. Jede abgerufene Mail wird nebenbei auf Abo-Hinweise geprüft.
  const finance = createFinance({
    store, apiKey, meter, invoices: () => bank.openInvoices(), batch: aiBatch, ...options.financeOptions,
  });
  // Fragen an Klarbuch: dieselben Umsätze und dieselbe Steuerrechnung, die auch die Bildschirme zeigen.
  const ask = createAsk({
    store, worker, origin, receiptAi, meter, transactions: () => finance.transactions(), incomeTax: incomeTax.route, ...options.askOptions,
  });
  const liveCopy = createLiveCopy({
    store, environment, source: liveSource, archiveRoot, driveRoot, backup, reconcile, workDir: tempRoot, ...options.liveCopyOptions,
  });
  const mailReceipts = createMailReceipts({
    store, receiptAi, renderPdf, workDir: tempRoot,
    prefilter: assist.mailPrefilter, observe: finance.mailSignal, ...options.mailOptions,
  });
  const incomeOverview = createIncomeOverview({ root, store, archiveRoot, tempRoot, exportReport });
  const paymentLinks = createPaymentLinks({
    ...options.paymentLinkOptions, environment, store, worker, origin,
    beforeCreate: reconcile,
    onPayments: async (payments: Row[]) => {
      await autoBook(payments);
      await delivery.confirmPayments(payments);
      await contracts.pushPaymentStatus();
    },
  });
  const invoicePdf = createInvoicePdf({ store, environment, archiveRoot, tempRoot, originalPath: issuedPath, reconcile, backup });
  const delivery = createDelivery({
    ...options.deliveryOptions, store, worker, environment, origin, archiveRoot, reconcile, backup, paymentLinks,
    pdfPath: invoicePdf.current, paymentStatement: invoicePdf.statement,
  });
  const ersatz = createErsatzImport({ store, backup });
  delivery.recover();
  try {
    const shrunk = migrateStoredLogos(store);
    if (shrunk.length) console.log('Klarbuch: Logos verkleinert:', JSON.stringify(shrunk));
  } catch (e) {
    console.error('Logo-Verkleinerung:', errorInfo(e).message);
  }
  const stripeImport = environment.testing ? 'Stripe-Sandbox-Import' : 'Stripe-Import';
  const stripe = createStripeSandbox({
    ...options.stripeOptions, environment, store, worker,
    beforeImport: () => backup('vor ' + stripeImport),
    afterImport: async () => {
      await reconcile();
      await paymentLinks.syncSafe();
      await backup('nach ' + stripeImport);
    },
  });
  const contracts = createContractSync({
    ...options.contractSyncOptions, store, worker, environment, origin, backup, localRoute: route,
    importLead: (lead: Row) => crm.importLead(lead),
    importActivity: (activity: Row) => crm.importActivity(activity),
    reconcileCrm: () => crm.reconcileContracts(),
    autoDeliver: delivery.autoSend, notifyOwner: delivery.notifyOwner,
  });
  const crm = createCrm({ store, origin, delivery, contracts });
  const homeOffice = createHomeOffice({ store, origin, crm, incomeTax }), worklog = createWorklog(store);

  // Zahlungseingänge aus Stripe von selbst buchen, wenn das für die Rechnung eingeschaltet ist.
  let booking = false;
  async function autoBook(payments: Row[] = []) {
    const due = payments.filter(p =>
      p.state === 'ready' && p.transactionId && p.chargeId && (environment.testing ? p.testing !== false : p.testing === false)
      && settings.get('delivery/auto-book/' + p.invoiceId));
    if (booking || !due.length) return;
    booking = true;
    try {
      const result = await stripe.autoImport(due.map(({ transactionId, invoiceId, paidAt }) =>
        ({ transactionId, invoiceId, date: today(paidAt ? new Date(paidAt) : undefined) })));
      status.autoBookError = null;
      if (result.transactions)
        settings.audit('stripe', 'auto-book', 'import', { transactions: result.transactions, payments: result.payments });
    } catch (e) {
      status.autoBookError = 'Automatische Stripe-Buchung: ' + errorInfo(e).message;
    } finally {
      booking = false;
    }
  }

  function fullStatus() {
    const upload = cloudUpload(driveRoot);
    return {
      ...status, ...upload,
      driveError: status.driveError || upload.driveError || null,
      environment,
      yearArchive: yearArchive.status(),
      automations: {
        paymentConfirmations: settings.list('delivery/outbox/').filter(x => x.mode === 'payment-confirmation'),
        feeEvidence: settings.list(environment.testing ? 'stripe-sandbox/evidence/' : 'stripe-live/evidence/'),
      },
      archiveRoot, dataRoot: store.dataRoot, driveRoot,
      backupPolicy: 'Nach Änderungen, beim Start und täglich, solange Klarbuch läuft. Bei ausgeschaltetem Mac nach dem nächsten Start.',
      hasData: tables.slice(0, 6).some(table => store.sqlite.prepare('SELECT COUNT(*) n FROM ' + table).get()!.n),
      pdfAvailable: fs.existsSync(process.env.KLARBUCH_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    };
  }
  async function openFolder(target: string) {
    const folder = { backups: path.join(archiveRoot, 'Backups'), drive: driveRoot, archive: archiveRoot }[target];
    if (!folder) fail('Unbekannter Ablageort.');
    makeDir(folder);
    if (process.platform === 'linux') return { ok: true, path: folder };
    await exec('/usr/bin/open', [folder]);
    return { ok: true };
  }
  const reads: Record<string, (query: URLSearchParams) => unknown> = {
    health: () => ({ app: 'klarbuch-local', version: 3, environment: environment.id }),
    status: fullStatus,
    // Bericht als Datei zum Herunterladen: funktioniert auch am Handy. Schreibt nichts in die Ablage (das macht export).
    'report-file': async query => {
      const period = query.get('period') || '', { bytes, extension, label } = await buildReport(query.get('kind') || '', period);
      const show = query.get('view') === '1' ? 'inline' : 'attachment';
      return file(bytes, extension === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf', {
        'Content-Disposition': `${show}; filename="${period}_${label}.${extension}"`, 'Cache-Control': 'no-store',
      });
    },
  };
  const actions: Record<string, (request: Request) => Promise<unknown>> = {
    backup: async () => {
      await reconcile({ full: true }).catch(() => {}); // Der Fehler steht im Status, gesichert wird trotzdem.
      return backup();
    },
    'retry-archive': async () => {
      await reconcile({ full: true });
      return { ok: true };
    },
    export: async request => {
      const { kind, period } = await request.json();
      return exportReport(kind, String(period));
    },
    open: async request => openFolder((await request.json()).target),
    'restore/preview': async request => {
      const upload = (await request.formData()).get('file');
      if (!(upload instanceof File) || !upload.size || upload.size > 512 * 1024 * 1024) fail('Bitte eine ZIP-Sicherung bis 512 MB wählen.');
      return restore.prepare(new Uint8Array(await upload.arrayBuffer()));
    },
    'restore/confirm': async request => restore.restore((await request.json()).token),
  };
  const local: Module = {
    async route(request) {
      const url = new URL(request.url), { method } = request, [, name] = url.pathname.match(/^\/api\/local\/(.+)$/) || [];
      if (name?.startsWith('stripe/')) return stripe.route(request);
      if (name && method === 'GET' && Object.hasOwn(reads, name)) {
        const result = await reads[name](url.searchParams);
        return result instanceof Response ? result : json(result);
      }
      if (name && method === 'POST') {
        if (request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
        return Object.hasOwn(actions, name) ? json(await actions[name](request)) : fail('Unbekannte lokale Funktion.', 404);
      }
      // Ausgestellte Rechnungen kommen als archiviertes PDF, Entwürfe zeichnet der Bereich Rechnungen.
      if (!url.pathname.startsWith('/invoice/') || method !== 'GET') return null;
      const id = decodeURIComponent(url.pathname.split('/')[2] || '');
      const row: Row | undefined = store.sqlite.prepare('SELECT * FROM invoices WHERE id=?').get(id);
      if (!row?.number) return null;
      await reconcile();
      return file(fs.readFileSync(invoicePdf.current(row)), 'application/pdf', {
        'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(row.number + '.pdf'), 'Cache-Control': 'no-store',
      });
    },
  };
  const modules: Module[] = [
    crm, contracts, incomeOverview, incomeTax, homeOffice, receiptAi, bank, mailReceipts, ask, assist, aiUsage, stage, liveCopy, staticFiles(root),
    finance, createDraftTrash({ store, settings }), historical, paymentLinks, invoicePdf, delivery, ersatz, local,
  ];
  async function route(request: Request) {
    for (const module of modules) {
      const response = await module.route(request);
      if (response) return response;
    }
    return null;
  }

  let reconciledKey = '';
  return {
    route, backup, reconcile, structure, mirror, retryDrivePdfs, needsBackup, backupIdle,
    prepareRequest: delivery.prepareRequest,
    recordWork: worklog.record,
    getStatus: () => status,
    afterMutation: async () => {
      await stripe.retryEvidence();
      // Nach einer Änderung nur aktive Zahlungslinks prüfen (ggf. abschalten). Alle Links samt Zahlungseingängen prüft der
      // Viertelstunden-Abgleich und der Stripe-Lauscher; früher fragte jeder Klick Stripe für jeden alten Link ab.
      await paymentLinks.syncSafe({ activeOnly: true });
      await contracts.pushPaymentStatus();
    },
    // Schneller Vertrags-Check (20 s), voller Abgleich (stündlich) und Viertelstunden-Aufgaben.
    // Bank und Mail haben eigene Zeitpläne (start()).
    contractQuick: contracts.quick,
    contractSync: contracts.sync,
    periodic: async () => {
      await stripe.retryEvidence();
      await paymentLinks.syncSafe();
      await bank.stripePayouts();
      await aiBatch.tick().catch((e: unknown) => console.error('KI-Sammelauftrag:', errorInfo(e).status || '', errorInfo(e).message || e));
      if (reconciledKey !== dbKey() || status.archiveError || !archive.checkedToday()) {
        await reconcile();
        reconciledKey = dbKey();
      } else retryDrivePdfs();
    },
    start: async () => {
      bank.start();
      mailReceipts.start();
      await matcher.run();
      await contracts.sync();
      await stripe.retryEvidence();
      await reconcile();
      await paymentLinks.start();
      await paymentLinks.syncSafe();
      await bank.stripePayouts();
    },
    stop: () => {
      bank.stop();
      return paymentLinks.stop();
    },
    // Beim Öffnen der App: Mails und Bank einmal frisch ansehen (jeweils mit Mindestabstand, siehe dort).
    refresh: () => ({ mail: mailReceipts.refresh() ? 'gestartet' : 'frisch oder aus', bank: bank.refresh() }),
    bank, mailReceipts, matcher, assist, receiptAi, ask, yearArchive,
  };
}
