// Excel-Datei der ELSTER-Hilfe (.xlsx, ohne Fremdbibliothek): Jedes Feld lässt sich über
// die Gliederung (+/− am linken Rand) bis zur einzelnen Buchung aufklappen. Der Test vergleicht beide Dateien Byte für Byte.
import type { Elster, ElsterDetail } from '../../../../server/tax/model.ts';

type Value = string | number | null;
type Styled = { v: Value; s: number };
type Row = { cells: (Value | Styled)[]; level?: number; hidden?: boolean; collapsed?: boolean; style?: number };
type Sheet = { name: string; rows: Row[]; widths: number[] };

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes: Uint8Array) => { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Zahlen hintereinander, das kleinste Byte zuerst: je Zahl der Wert und seine Länge in Byte. */
const packed = (...numbers: [value: number, size: 2 | 4][]) => Uint8Array.from(numbers.flatMap(([value, size]) => Array.from({ length: size }, (_, at) => (value >>> (at * 8)) & 255)));

/** ZIP ohne Kompression: reicht für ein paar hundert KB XML. */
function zip(files: [name: string, text: string][]): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [], central: Uint8Array<ArrayBuffer>[] = [], encoder = new TextEncoder();
  const length = (list: Uint8Array[]) => list.reduce((sum, part) => sum + part.length, 0);
  for (const [name, text] of files) {
    const title = encoder.encode(name), data = encoder.encode(text), offset = length(parts);
    // Version, UTF-8-Namen, ohne Kompression und Uhrzeit, Prüfsumme, Größen: steht vor der Datei und noch einmal im Verzeichnis.
    const about = packed([20, 2], [0x800, 2], [0, 2], [0, 4], [crc32(data), 4], [data.length, 4], [data.length, 4], [title.length, 2], [0, 2]);
    parts.push(packed([0x04034b50, 4]), about, title, data);
    central.push(packed([0x02014b50, 4], [20, 2]), about, packed([0, 4], [0, 2], [0, 4], [offset, 4]), title);
  }
  const end = packed([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [length(central), 4], [length(parts), 4], [0, 2]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const xml = (value: Value) => String(value ?? '').replace(/[&<>"]/g, char => entities[char]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Nummern der Formate in `styles` (cellXfs). */
const S = { text: 0, bold: 1, eur: 2, eurBold: 3, pct: 4, head: 5, section: 6, eurSection: 7, pctBold: 8, muted: 9 };
const styles = `${header}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="0.0\\ %"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF6B6B6B"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF315B48"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7EFEA"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="10"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="1" applyNumberFormat="1" applyFont="1"/><xf fontId="3" applyFont="1"><alignment wrapText="0"/></xf></cellXfs></styleSheet>`;

function sheetXml(rows: Row[], widths: number[]) {
  const max = Math.max(0, ...rows.map(row => row.level ?? 0));
  const body = rows.map((row, index) => {
    const attributes = [`r="${index + 1}"`, row.level && `outlineLevel="${row.level}"`, row.hidden && 'hidden="1"', row.collapsed && 'collapsed="1"'].filter(Boolean).join(' ');
    const cells = row.cells.map((cell, column) => {
      const { v: value, s: style } = cell !== null && typeof cell === 'object' ? cell : { v: cell, s: row.style ?? 0 };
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
    ...sheets.map(({ rows, widths }, index): [string, string] => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(rows, widths)])
  ]);
}

const euros = (cent: number | null, s = S.eur): Styled => ({ v: cent === null ? null : Math.round(cent) / 100, s });
const ratio = (part: number, whole: number, s = S.pct): Styled => ({ v: whole ? part / whole : null, s });
const muted = (v: string): Styled => ({ v, s: S.muted });
const joined = (parts: (string | null)[], between: string) => parts.filter(Boolean).join(between);
const day = (iso: string) => iso.split('-').reverse().join('.');
const vendor = (description: string) => (description || 'Ohne Beschreibung').split(' · ')[0]!.trim() || 'Ohne Beschreibung';
const count = (items: unknown[]) => items.length + (items.length === 1 ? ' Buchung' : ' Buchungen');
const total = (items: { amount: number }[]) => items.reduce((sum, item) => sum + item.amount, 0);

/** Gesamtbetrag und Anteil einer Buchung: Bei anteiligen Kosten steht im Hinweis „… 42,98 €, davon 20 % geschäftlich“. */
export function shareOf(note: string, amount: number) {
  const match = note.match(/([\d.]+,\d{2}) €, davon (\d{1,3}) % geschäftlich/);
  return match ? { gross: Math.round(Number(match[1]!.replace(/\./g, '').replace(',', '.')) * 100), share: Number(match[2]) } : { gross: amount, share: 100 };
}
const partsOf = (detail: ElsterDetail) => detail.kind === 'calc' ? detail : shareOf(detail.note, detail.amount);
const grossOf = (details: ElsterDetail[]) => details.reduce((sum, detail) => sum + partsOf(detail).gross, 0);
/** Der gemeinsame Anteil einer Gruppe, sonst „gemischt“. */
function shareCell(details: ElsterDetail[]) {
  const shares = new Set(details.map(detail => partsOf(detail).share));
  return shares.size === 1 ? ratio([...shares][0]!, 100) : 'gemischt';
}
/** Nach Datum, Pauschalen am Ende. */
const byDate = (a: ElsterDetail, b: ElsterDetail) => a.kind === 'calc' ? Number(b.kind !== 'calc') : b.kind === 'calc' ? -1 : a.date.localeCompare(b.date);

function groups<T>(items: T[], key: (item: T) => string) {
  const found = new Map<string, T[]>();
  for (const item of items) found.set(key(item), [...found.get(key(item)) ?? [], item]);
  return [...found];
}
/** Gruppen nach Summe, größte zuerst. */
const largest = <T extends { amount: number }>(items: T[], key: (item: T) => string) => groups(items, key).sort((a, b) => total(b[1]) - total(a[1]));

/** Blatt 1: Felder, darunter je Anbieter mit Jahressumme, darunter die einzelnen Buchungen. */
function fieldRows({ groups: forms, footer }: Elster) {
  const rows: Row[] = [{ cells: ['Formular', 'Feld / Posten', 'Datum', 'Gesamtbetrag', 'Geschäftlich', 'Angesetzt', 'Anteil am Feld', 'Hinweis'], style: S.head }];
  for (const { form, lead, items } of forms) {
    rows.push({ cells: [form, '', '', '', '', '', '', lead], style: S.section });
    for (const { line, field, sum, amount, entry, hint, details } of items) {
      const all = total(details), title = { v: (line ? `Zeile ${line}: ` : '') + field, s: sum ? S.bold : S.text };
      rows.push({ cells: ['', title, '', '', '', euros(amount, sum ? S.eurBold : S.eur), '', muted(joined([amount === null ? entry : '', hint], '. '))], level: 1, collapsed: details.length > 0 });
      const single = (name: string, detail: ElsterDetail, level: number) => {
        const { gross, share } = partsOf(detail), [when, note] = detail.kind === 'calc' ? ['', ''] : [day(detail.date), joined([detail.category, detail.note], ' · ')];
        rows.push({ cells: ['', name, when, euros(gross), ratio(share, 100), euros(detail.amount), ratio(detail.amount, all), muted(note)], level, hidden: true });
      };
      for (const [name, list] of largest(details, detail => detail.kind === 'calc' ? detail.label : vendor(detail.description))) {
        const first = list[0]!, many = list.length > 1, share = shareCell(list), part = partsOf(first).share;
        if (!many && first.kind === 'booking') { single('   ' + first.description, first, 2); continue; }
        const text = !many && first.kind === 'calc' ? first.calc : count(list) + (share !== 'gemischt' && part < 100 ? `, je ${part} % geschäftlich` : '');
        rows.push({ cells: ['', '   ' + name, '', euros(grossOf(list)), share, euros(total(list)), ratio(total(list), all), text], level: 2, hidden: true, collapsed: many });
        if (many) for (const detail of list.sort(byDate)) single('      ' + (detail.kind === 'calc' ? detail.calc : detail.description), detail, 3);
      }
    }
  }
  rows.push({ cells: [] }, { cells: ['', muted('Aufklappen: in Excel auf + am linken Rand klicken oder oben links die Gliederungsstufe 2, 3 oder 4 wählen. ' + footer)] });
  return rows;
}

/** Blatt 2: Ausgaben nach Kategorie mit Jahressumme und Prozent aller Ausgaben. */
function categoryRows({ expenses }: Elster) {
  const all = total(expenses), rows: Row[] = [{ cells: ['Kategorie', 'Anbieter / Posten', 'Buchungen', 'Summe im Jahr', 'Anteil an allen Ausgaben', 'ELSTER-Feld'], style: S.head }];
  for (const [name, list] of largest(expenses, item => item.category || 'Sonstiges')) {
    const fields = joined([...new Set(list.map(item => item.field))], ' / ');
    rows.push({ cells: [name, '', list.length, euros(total(list), S.eurSection), ratio(total(list), all, S.pctBold), fields], style: S.section, collapsed: true });
    for (const [party, items] of largest(list, item => vendor(item.description))) rows.push({ cells: ['', '   ' + party, items.length, euros(total(items)), ratio(total(items), all), ''], level: 1, hidden: true });
  }
  rows.push({ cells: ['Alle Ausgaben', '', expenses.length, euros(all, S.eurBold), ratio(all, all, S.pctBold), ''], style: S.bold });
  return rows;
}

/** Blatt 3: alles, was nur anteilig zählt, und die Pauschalen. */
function partialRows({ expenses, flat }: Elster) {
  const rows: Row[] = [{ cells: ['Posten', 'Datum', 'Gesamtbetrag', 'Geschäftlich', 'Angesetzt', 'Rechnung'], style: S.head }];
  for (const { label, gross, share, amount, calc } of flat) rows.push({ cells: [label, '', euros(gross), share === null ? '' : ratio(share, 100), euros(amount, S.eurBold), calc], style: S.bold });
  for (const [name, list] of groups(expenses.filter(item => partsOf(item).share < 100), item => vendor(item.description))) {
    rows.push({ cells: [name, '', euros(grossOf(list), S.eurSection), shareCell(list), euros(total(list), S.eurSection), count(list)], style: S.section, collapsed: true });
    for (const item of list.sort(byDate)) rows.push({ cells: ['   ' + item.description, day(item.date), euros(grossOf([item])), shareCell([item]), euros(item.amount), muted(item.note)], level: 1, hidden: true });
  }
  if (rows.length === 1) rows.push({ cells: ['Keine anteiligen Kosten und keine Pauschalen eingetragen.'] });
  rows.push({ cells: [] }, { cells: [muted('Gebucht ist immer nur der geschäftliche Teil. „Gesamtbetrag“ ist der Betrag laut Beleg oder Konto.')] });
  return rows;
}

/** Das Modell kommt aus der Antwort des Servers (elster). */
export const buildTaxWorkbook = (model: Elster) => workbook([
  { name: 'ELSTER ' + model.year, rows: fieldRows(model), widths: [22, 58, 12, 15, 13, 14, 14, 70] },
  { name: 'Ausgaben nach Kategorie', rows: categoryRows(model), widths: [26, 44, 11, 16, 22, 48] },
  { name: 'Anteile und Pauschalen', rows: partialRows(model), widths: [44, 12, 15, 13, 14, 60] },
]);
