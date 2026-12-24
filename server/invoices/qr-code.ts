// Für die Rechnungs-PDF (Server) und die neue Oberfläche (web/src/screens/invoices/qr.ts reicht die Datei durch).
// Kleiner QR-Code-Erzeuger (ISO 18004): Text als UTF-8, Fehlerkorrektur M, Größen 1 bis 13. Das reicht für
// Überweisungs-Codes (höchstens Größe 13 erlaubt) und Zahlungslinks. Ergebnis: Zeilen aus true (dunkel) und false.
const checkWords = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22], blockCount = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9];

const range = (length: number, from = 0) => Array.from({ length }, (_, i) => from + i);
/** Rest der Polynomdivision, mit der die Norm Format und Größe absichert. */
const remainder = (value: number, bits: number, divisor: number) =>
  range(bits).reduce(rest => (rest << 1) ^ ((rest >>> (bits - 1)) * divisor), value);
const multiply = (a: number, b: number) =>
  [7, 6, 5, 4, 3, 2, 1, 0].reduce((out, bit) => (out << 1) ^ ((out >>> 7) * 0x11d) ^ (((b >>> bit) & 1) * a), 0);

/** Prüfbytes nach Reed-Solomon. */
function checksum(data: number[], degree: number) {
  let divisor = range(degree).map(i => Number(i === degree - 1)), root = 1;
  for (let i = 0; i < degree; i++, root = multiply(root, 2)) divisor = divisor.map((value, j) => multiply(value, root) ^ (divisor[j + 1] ?? 0));
  return data.reduce((rest, byte) => {
    const factor = byte ^ rest[0]!;
    return divisor.map((value, i) => (rest[i + 1] ?? 0) ^ multiply(value, factor));
  }, range(degree).map(() => 0));
}

/** Freie Module für Daten und Prüfbytes. */
function capacity(version: number) {
  let modules = (16 * version + 128) * version + 64;
  const align = Math.floor(version / 7) + 2;
  if (version >= 2) modules -= (25 * align - 10) * align - 55;
  if (version >= 7) modules -= 36;
  return modules >>> 3;
}

export function qrCode(text: string) {
  const bytes = [...new TextEncoder().encode(text)];
  const roomIn = (version: number) => capacity(version) - checkWords[version - 1]! * blockCount[version - 1]!;
  const lengthBits = (version: number) => version < 10 ? 8 : 16;
  const version = range(13, 1).find(version => 4 + lengthBits(version) + bytes.length * 8 <= roomIn(version) * 8);
  if (!version) throw Error('Der Text ist zu lang für einen QR-Code.');
  const room = roomIn(version), bits: number[] = [];
  const add = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  add(4, 4);
  add(bytes.length, lengthBits(version));
  bytes.forEach(byte => add(byte, 8));
  add(0, Math.min(4, room * 8 - bits.length));
  add(0, (8 - bits.length % 8) % 8);
  for (let fill = 0xec; bits.length < room * 8; fill ^= 0xec ^ 0x11) add(fill, 8);
  const data = range(room).map(at => bits.slice(at * 8, at * 8 + 8).reduce((byte, bit) => byte << 1 | bit, 0));

  // In Blöcke teilen, Prüfbytes anhängen, verschränken.
  const blocks = blockCount[version - 1]!, check = checkWords[version - 1]!, short = Math.floor(room / blocks), longFrom = blocks - room % blocks;
  const start = (block: number) => block * short + Math.max(0, block - longFrom);
  const parts = range(blocks).map(block => data.slice(start(block), start(block + 1))), checks = parts.map(part => checksum(part, check));
  const interleave = (lists: number[][], length: number) => range(length).flatMap(i => lists.flatMap(list => list[i] ?? []));
  const stream = [...interleave(parts, short + 1), ...interleave(checks, check)];

  const size = version * 4 + 17, empty = () => range(size).map(() => range(size).map(() => false)), grid = empty(), fixed = empty();
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid[y]![x] = dark;
    fixed[y]![x] = true;
  };
  /** Quadratische Ringe um eine Mitte; light nennt die hellen. */
  const rings = (cx: number, cy: number, radius: number, light: number[]) => {
    for (const y of range(2 * radius + 1, -radius)) for (const x of range(2 * radius + 1, -radius))
      set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))));
  };
  for (const i of range(size)) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) rings(x, y, 4, [2, 4]);
  if (version > 1) {
    const count = Math.floor(version / 7) + 2, step = Math.ceil((size - 13) / (count * 2 - 2)) * 2;
    const places = [6, ...range(count - 1).map(i => size - 7 - i * step).reverse()];
    for (const x of places) for (const y of places) {
      const finder = (x === 6 && y === 6) || (x === 6 && y === size - 7) || (x === size - 7 && y === 6);
      if (!finder) rings(x, y, 2, [1]);
    }
  }
  const format = (mask: number) => {
    const value = (mask << 10 | remainder(mask, 10, 0x537)) ^ 0x5412, bit = (i: number) => ((value >>> i) & 1) === 1;
    for (const i of range(6)) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (const i of range(6, 9)) set(14 - i, 8, bit(i));
    for (const i of range(8)) set(size - 1 - i, 8, bit(i));
    for (const i of range(7, 8)) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    const value = version << 12 | remainder(version, 12, 0x1f25);
    for (const i of range(18)) {
      const dark = ((value >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  for (let right = size - 1, i = 0; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (const step of range(size)) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (fixed[y]![x] || i >= stream.length * 8) continue;
      grid[y]![x] = ((stream[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
      i++;
    }
  }
  const masks: ((x: number, y: number) => number)[] = [
    (x, y) => (x + y) % 2, (_, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2,
  ];
  /** Dreht die Module der Maske um; zweimal angewandt hebt sich das auf. */
  const apply = (mask: number) => {
    for (const y of range(size)) for (const x of range(size)) if (!fixed[y]![x] && masks[mask]!(x, y) === 0) grid[y]![x] = !grid[y]![x];
    format(mask);
  };
  const scores = masks.map((_, mask) => {
    apply(mask);
    const score = penalty(grid);
    apply(mask);
    return score;
  });
  apply(scores.indexOf(Math.min(...scores)));
  return grid;
}

/** Bewertung nach Norm: Je weniger Punkte, desto besser lesbar. */
function penalty(grid: boolean[][]) {
  const size = grid.length, rows = grid.map(line => line.map(Number).join('')), columns = range(size).map(x => rows.map(line => line[x]).join(''));
  let score = 0;
  for (const line of [...rows, ...columns]) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    score += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  for (const y of range(size - 1)) for (const x of range(size - 1)) {
    const color = grid[y]![x];
    if (color === grid[y]![x + 1] && color === grid[y + 1]![x] && color === grid[y + 1]![x + 1]) score += 3;
  }
  const dark = rows.join('').replaceAll('0', '').length;
  return score + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

/** Inhalt des Überweisungs-QR-Codes („GiroCode“, EPC069-12) oder null, wenn die Angaben dafür nicht reichen. */
export function giroCode({ name, iban, cent, reference }: { name: string; iban: string; cent: number; reference: string }) {
  const account = iban.replace(/\s/g, '').toUpperCase(), owner = name.trim().replace(/\s+/g, ' ').slice(0, 70);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(account) || !owner || cent <= 0 || cent > 99999999999) return null;
  return ['BCD', '002', '1', 'SCT', '', owner, account, 'EUR' + (cent / 100).toFixed(2), '', '', reference.slice(0, 140)].join('\n');
}
