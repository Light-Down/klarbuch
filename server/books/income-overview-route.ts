// Einnahmenübersicht anzeigen und herunterladen; auf dem Mac jeden Export über „Sichern unter“ an einen gewählten Ort legen.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkOrigin, errorInfo, fail, json } from '../app/common.ts';
import { makeDir, writeNew } from '../store/files.ts';
import { renderPdf } from '../store/pdf.ts';
import { stamp, type Store } from '../store/storage.ts';
import { incomeOverview, overviewCsv, overviewHtml, type Overview } from './income-overview.ts';

const exec = promisify(execFile);
interface Options {
  root: string;
  archiveRoot: string;
  tempRoot: string;
  store: Pick<Store, 'sqlite'>;
  exportReport(kind: string, period: string): Promise<{ path: string }>;
}
const infoPlist =
  '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>de.markolenberg.klarbuch.export</string><key>CFBundleName</key><string>Klarbuch Export</string><key>CFBundleExecutable</key><string>SaveExport</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>';

export function createIncomeOverview({ root, store, archiveRoot, tempRoot, exportReport }: Options) {
  let saving = false;
  const all = (table: string) => store.sqlite.prepare('SELECT * FROM ' + table).all();
  function report(from: string, to: string) {
    const record = store.sqlite.prepare("SELECT value FROM settings WHERE key='customer-import/2026-10-14'").get();
    const source = record ? JSON.parse(String(record.value)) : {};
    try {
      return incomeOverview({ entries: all('entries'), invoices: all('invoices'), payments: all('payments'), source }, from, to);
    } catch (e) {
      fail(errorInfo(e).message ?? '');
    }
  }
  const render = (data: Overview, format: string) => (format === 'pdf' ? renderPdf(overviewHtml(data), tempRoot) : overviewCsv(data));

  /** Öffnet den „Sichern unter“-Dialog des Macs über das kleine Hilfsprogramm mac/SaveExport.swift. */
  async function saveAs(file: string) {
    const contents = path.join(tempRoot, 'Klarbuch Export.app', 'Contents'),
      binary = path.join(contents, 'MacOS', 'SaveExport');
    const source = path.join(root, 'mac', 'SaveExport.swift');
    makeDir(path.dirname(binary));
    fs.writeFileSync(path.join(contents, 'Info.plist'), infoPlist, { mode: 0o600 });
    if (!fs.existsSync(binary) || fs.statSync(binary).mtimeMs < fs.statSync(source).mtimeMs)
      await exec('/usr/bin/swiftc', [source, '-o', binary], { timeout: 60000 });
    return JSON.parse((await exec(binary, [file], { timeout: 10 * 60 * 1000 })).stdout);
  }
  async function exportFile(d: { kind: string; period?: string; format?: string; from: string; to: string }) {
    if (d.kind !== 'income') return (await exportReport(d.kind, String(d.period))).path;
    const format = d.format || 'pdf';
    if (!['pdf', 'csv'].includes(format)) fail('Unbekanntes Dateiformat.');
    const data = report(d.from, d.to);
    const file = path.join(archiveRoot, data.to.slice(0, 4), 'Jahresabschluss', `Einnahmen_${data.from}_${data.to}_${stamp()}.${format}`);
    writeNew(file, await render(data, format));
    return file;
  }

  async function route(request: Request) {
    const url = new URL(request.url),
      query = url.searchParams;
    if (url.pathname === '/api/local/income-overview') {
      if (request.method !== 'GET') fail('Methode nicht erlaubt.', 405);
      const data = report(query.get('from') ?? '', query.get('to') ?? ''),
        format = query.get('format');
      if (format !== 'csv' && format !== 'pdf') return json(data);
      return new Response((await render(data, format)) as BodyInit, {
        headers: {
          'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
          'Content-Disposition': `attachment; filename="Einnahmen_${data.from}_${data.to}.${format}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    if (url.pathname !== '/api/local/export-save-as') return null;
    if (request.method !== 'POST' || !checkOrigin(request)) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (saving) fail('Es ist bereits eine Speicherortauswahl geöffnet.', 409);
    const d = await request.json();
    if (!['income', 'annual', 'month', 'csv'].includes(d.kind)) fail('Unbekannter Export.');
    saving = true;
    try {
      const file = await exportFile(d);
      return json({ ...(await saveAs(file)), archivePath: file });
    } finally {
      saving = false;
    }
  }
  return { route };
}
