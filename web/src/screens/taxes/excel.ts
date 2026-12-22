// Excel-Datei der ELSTER-Hilfe (.xlsx, ohne Fremdbibliothek), aus tax-export.js übernommen: Jedes Feld lässt sich über
// die Gliederung (+/− am linken Rand) bis zur einzelnen Buchung aufklappen. Der Test vergleicht beide Dateien Byte für Byte.
import type { Elster, ElsterBooking, ElsterDetail } from './types';

type Value = string | number | null;
type Cell = Value | { v: Value; s: number };
interface Row { cells: Cell[]; level?: number; hidden?: boolean; collapsed?: boolean; style?: number }
interface Sheet { name: string; rows: Row[]; widths: number[] }

const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes: Uint8Array) => { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** ZIP ohne Kompression: reicht für ein paar hundert KB XML. */
function zip(files: [name: string, text: string][]): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [], central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const title = encoder.encode(name), data = encoder.encode(text), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x800, true); head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, title.length, true);
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x800, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, title.length, true); entry.setUint32(42, offset, true);
    parts.push(new Uint8Array(head.buffer), title, data); central.push(new Uint8Array(entry.buffer), title);
    offset += 30 + title.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const xml = (value: Value) => String(value ?? '').replace(/[&<>"]/g, char => entities[char]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Nummern der Formate in `styles` (cellXfs). */
const S = { text: 0, bold: 1, eur: 2, eurBold: 3, pct: 4, head: 5, section: 6, eurSection: 7, pctBold: 8, muted: 9 };
const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="0.0\\ %"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF6B6B6B"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF315B48"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7EFEA"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="10"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="1" applyNumberFormat="1" applyFont="1"/><xf fontId="3" applyFont="1"><alignment wrapText="0"/></xf></cellXfs></styleSheet>`;

function sheetXml(rows: Row[], widths: number[]) {
  const max = Math.max(0, ...rows.map(row => row.level ?? 0));
  const body = rows.map((row, index) => {
    const attributes = [`r="${index + 1}"`, row.level && `outlineLevel="${row.level}"`, row.hidden && 'hidden="1"', row.collapsed && 'collapsed="1"'].filter(Boolean).join(' ');
    const cells = row.cells.map((cell, column) => {
      const value = cell !== null && typeof cell === 'object' ? cell.v : cell, style = cell !== null && typeof cell === 'object' ? cell.s : row.style ?? 0;
      if (value === null || value === '') return '';
      const ref = String.fromCharCode(65 + column) + (index + 1);
      return typeof value === 'number' && Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join('');
    return `<row ${attributes}>${cells}</row>`;
  }).join('');
  const columns = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  return `${header}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><outlinePr summaryBelow="0"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"${max ? ` outlineLevelRow="${max}"` : ''}/><cols>${columns}</cols><sheetData>${body}</sheetData></worksheet>`;
}

function workbook(sheets: Sheet[]): Blob {
  const each = (write: (sheet: Sheet, number: number) => string) => sheets.map((sheet, index) => write(sheet, index + 1)).join('');
  return zip([
    ['[Content_Types].xml', `${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${each((_, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`],
    ['_rels/.rels', `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${header}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${each((sheet, n) => `<sheet name="${xml(sheet.name)}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${each((_, n) => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', styles],
    ...sheets.map((sheet, index): [string, string] => ['xl/worksheets/sheet' + (index + 1) + '.xml', sheetXml(sheet.rows, sheet.widths)])
  ]);
}

const euros = (cent: number) => Math.round(cent) / 100, ratio = (part: number, whole: number) => whole ? part / whole : null;
const day = (iso: string) => iso.split('-').reverse().join('.');
const vendor = (description: string) => (description || 'Ohne Beschreibung').split(' · ')[0]!.trim() || 'Ohne Beschreibung';
const count = (items: unknown[]) => items.length + (items.length === 1 ? ' Buchung' : ' Buchungen');
const total = (items: { amount: number }[]) => items.reduce((sum, item) => sum + item.amount, 0);

/** Gesamtbetrag und Anteil einer Buchung: Bei anteiligen Kosten steht im Hinweis „… 42,98 €, davon 20 % geschäftlich“. */
export function shareOf(note: string, amount: number) {
  const match = note.match(/([\d.]+,\d{2}) €, davon (\d{1,3}) % geschäftlich/);
  return match ? { gross: Math.round(Number(match[1]!.replace(/\./g, '').replace(',', '.')) * 100), share: Number(match[2]) } : { gross: amount, share: 100 };
}
const partsOf = (detail: ElsterDetail) => detail.kind === 'calc' ? { gross: detail.gross, share: detail.share } : shareOf(detail.note, detail.amount);

/** Gruppen nach Summe, größte zuerst. */
function grouped<T extends { amount: number }>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) { const name = key(item), list = groups.get(name); if (list) list.push(item); else groups.set(name, [item]); }
  return [...groups].sort((a, b) => total(b[1]) - total(a[1]));
}

/** ELSTER-Felder, in denen Ausgaben einer Kategorie gelandet sind. Die Zuordnung selbst macht der Server. */
export function fieldsOf(model: Elster, category: string) {
  const id = (item: ElsterBooking) => [item.date, item.description, item.category, item.amount].join('|');
  const wanted = new Set(model.expenses.filter(item => (item.category || 'Sonstiges') === category).map(id));
  return [...new Set(model.groups.flatMap(group => group.items.filter(item => item.details?.some(detail => detail.kind === 'booking' && wanted.has(id(detail)))).map(item => item.field)))].join(' / ');
}

/** `year` und das übrige Modell kommen aus der Antwort des Servers (elster). */
export function buildTaxWorkbook(model: Elster, fieldFor = (category: string) => fieldsOf(model, category)): Blob {
  // Blatt 1: Felder, darunter je Anbieter mit Jahressumme, darunter die einzelnen Buchungen.
  const rows: Row[] = [{ cells: ['Formular', 'Feld / Posten', 'Datum', 'Gesamtbetrag', 'Geschäftlich', 'Angesetzt', 'Anteil am Feld', 'Hinweis'], style: S.head }];
  const note = (detail: ElsterDetail) => ({ v: detail.kind === 'calc' ? '' : [detail.category, detail.note].filter(Boolean).join(' · '), s: S.muted });
  for (const group of model.groups) {
    rows.push({ cells: [group.form, '', '', '', '', '', '', group.lead], style: S.section, level: 0 });
    for (const item of group.items) {
      const details = item.details ?? [], sum = total(details);
      rows.push({ cells: ['', { v: item.field, s: item.sum ? S.bold : S.text }, '', '', '', { v: item.amount === null ? null : euros(item.amount), s: item.sum ? S.eurBold : S.eur }, '', { v: item.hint, s: S.muted }], level: 1, collapsed: details.length > 0 });
      const line = (name: string, detail: ElsterDetail, level: number): Row => {
        const { gross, share } = partsOf(detail);
        return { cells: ['', name, day(detail.kind === 'calc' ? '' : detail.date), { v: euros(gross), s: S.eur }, { v: share / 100, s: S.pct }, { v: euros(detail.amount), s: S.eur }, { v: ratio(detail.amount, sum), s: S.pct }, note(detail)], level, hidden: true };
      };
      for (const [name, list] of grouped(details, detail => detail.kind === 'calc' ? detail.label : vendor(detail.description))) {
        const first = list[0]!, many = list.length > 1;
        if (!many && first.kind === 'booking') { rows.push(line('   ' + first.description, first, 2)); continue; }
        const shares = [...new Set(list.map(detail => partsOf(detail).share))], share = shares[0]!, amount = total(list);
        const text = !many && first.kind === 'calc' ? first.calc : count(list) + (shares.length === 1 && share < 100 ? ', je ' + share + ' % geschäftlich' : '');
        rows.push({ cells: ['', '   ' + name, '', { v: euros(list.reduce((all, detail) => all + partsOf(detail).gross, 0)), s: S.eur }, shares.length === 1 ? { v: share / 100, s: S.pct } : 'gemischt', { v: euros(amount), s: S.eur }, { v: ratio(amount, sum), s: S.pct }, text], level: 2, hidden: true, collapsed: many });
        if (many) for (const detail of [...list].sort((a, b) => String(a.kind === 'calc' ? undefined : a.date).localeCompare(String(b.kind === 'calc' ? undefined : b.date)))) rows.push(line('      ' + (detail.kind === 'calc' ? detail.calc : detail.description), detail, 3));
      }
    }
  }
  rows.push({ cells: [] }, { cells: ['', { v: 'Aufklappen: in Excel auf + am linken Rand klicken oder oben links die Gliederungsstufe 2, 3 oder 4 wählen. ' + model.footer, s: S.muted }] });

  // Blatt 2: Ausgaben nach Kategorie mit Jahressumme und Prozent aller Ausgaben.
  const { expenses } = model, all = total(expenses);
  const categories: Row[] = [{ cells: ['Kategorie', 'Anbieter / Posten', 'Buchungen', 'Summe im Jahr', 'Anteil an allen Ausgaben', 'ELSTER-Feld'], style: S.head }];
  for (const [name, list] of grouped(expenses, item => item.category || 'Sonstiges')) {
    categories.push({ cells: [name, '', list.length, { v: euros(total(list)), s: S.eurSection }, { v: ratio(total(list), all), s: S.pctBold }, fieldFor(name)], style: S.section, collapsed: true });
    for (const [party, items] of grouped(list, item => vendor(item.description))) categories.push({ cells: ['', '   ' + party, items.length, { v: euros(total(items)), s: S.eur }, { v: ratio(total(items), all), s: S.pct }, ''], level: 1, hidden: true });
  }
  categories.push({ cells: ['Alle Ausgaben', '', expenses.length, { v: euros(all), s: S.eurBold }, { v: all ? 1 : null, s: S.pctBold }, ''], style: S.bold });

  // Blatt 3: alles, was nur anteilig zählt, und die Pauschalen.
  const partial: Row[] = [{ cells: ['Posten', 'Datum', 'Gesamtbetrag', 'Geschäftlich', 'Angesetzt', 'Rechnung'], style: S.head }];
  for (const item of model.flat) partial.push({ cells: [item.label, '', { v: euros(item.gross), s: S.eur }, item.share === null ? '' : { v: item.share / 100, s: S.pct }, { v: euros(item.amount), s: S.eurBold }, item.calc], style: S.bold });
  const mixed = new Map<string, (ElsterBooking & { gross: number; share: number })[]>();
  for (const item of expenses) { const parts = shareOf(item.note, item.amount); if (parts.share < 100) mixed.set(vendor(item.description), [...mixed.get(vendor(item.description)) ?? [], { ...item, ...parts }]); }
  for (const [name, list] of mixed) {
    const shares = [...new Set(list.map(item => item.share))];
    partial.push({ cells: [name, '', { v: euros(list.reduce((sum, item) => sum + item.gross, 0)), s: S.eurSection }, shares.length === 1 ? { v: shares[0]! / 100, s: S.pct } : 'gemischt', { v: euros(total(list)), s: S.eurSection }, count(list)], style: S.section, collapsed: true });
    for (const item of [...list].sort((a, b) => a.date.localeCompare(b.date))) partial.push({ cells: ['   ' + item.description, day(item.date), { v: euros(item.gross), s: S.eur }, { v: item.share / 100, s: S.pct }, { v: euros(item.amount), s: S.eur }, { v: item.note, s: S.muted }], level: 1, hidden: true });
  }
  if (partial.length === 1) partial.push({ cells: ['Keine anteiligen Kosten und keine Pauschalen eingetragen.'] });
  partial.push({ cells: [] }, { cells: [{ v: 'Gebucht ist immer nur der geschäftliche Teil. „Gesamtbetrag“ ist der Betrag laut Beleg oder Konto.', s: S.muted }] });

  return workbook([
    { name: 'ELSTER ' + model.year, rows, widths: [22, 58, 12, 15, 13, 14, 14, 70] },
    { name: 'Ausgaben nach Kategorie', rows: categories, widths: [26, 44, 11, 16, 22, 48] },
    { name: 'Anteile und Pauschalen', rows: partial, widths: [44, 12, 15, 13, 14, 60] }
  ]);
}
