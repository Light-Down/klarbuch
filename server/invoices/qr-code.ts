// @ts-nocheck
// Für die Rechnungs-PDF (Server) und die neue Oberfläche (web/src/screens/invoices/qr.ts reicht die Datei durch).
// Kleiner QR-Code-Erzeuger (ISO 18004): Text als UTF-8, Fehlerkorrektur M, Größen 1 bis 13. Das reicht für
// Überweisungs-Codes (höchstens Größe 13 erlaubt) und Zahlungslinks. Ergebnis: Zeilen aus true (dunkel) und false.
const checkWords = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22], blockCount = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9];

const multiply = (a, b) => { let out = 0; for (let bit = 7; bit >= 0; bit--) { out = (out << 1) ^ ((out >>> 7) * 0x11d); out ^= ((b >>> bit) & 1) * a; } return out; };

/** Prüfbytes nach Reed-Solomon. */
function checksum(data, degree) {
  const divisor = Array(degree).fill(0); divisor[degree - 1] = 1;
  for (let i = 0, root = 1; i < degree; i++, root = multiply(root, 2)) for (let j = 0; j < degree; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  const rest = Array(degree).fill(0);
  for (const byte of data) { const factor = byte ^ rest.shift(); rest.push(0); divisor.forEach((value, at) => { rest[at] ^= multiply(value, factor); }); }
  return rest;
}

/** Freie Module für Daten und Prüfbytes. */
function capacity(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) { const align = Math.floor(version / 7) + 2; modules -= (25 * align - 10) * align - 55; if (version >= 7) modules -= 36; }
  return modules >>> 3;
}

export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 1, room = 0;
  for (; ; version++) {
    if (version > 13) throw Error('Der Text ist zu lang für einen QR-Code.');
    room = capacity(version) - checkWords[version - 1] * blockCount[version - 1];
    if (4 + (version < 10 ? 8 : 16) + bytes.length * 8 <= room * 8) break;
  }
  const bits = [], add = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  add(4, 4); add(bytes.length, version < 10 ? 8 : 16); bytes.forEach(byte => add(byte, 8));
  add(0, Math.min(4, room * 8 - bits.length)); add(0, (8 - bits.length % 8) % 8);
  for (let fill = 0xec; bits.length < room * 8; fill ^= 0xec ^ 0x11) add(fill, 8);
  const data = Array.from({ length: room }, (_, at) => bits.slice(at * 8, at * 8 + 8).reduce((byte, bit) => byte << 1 | bit, 0));

  // In Blöcke teilen, Prüfbytes anhängen, verschränken.
  const blocks = blockCount[version - 1], check = checkWords[version - 1], short = Math.floor(room / blocks), longFrom = blocks - room % blocks;
  const parts = [], checks = [];
  for (let i = 0, at = 0; i < blocks; i++) { const length = short + (i >= longFrom ? 1 : 0), part = data.slice(at, at + length); at += length; parts.push(part); checks.push(checksum(part, check)); }
  const stream = [];
  for (let i = 0; i <= short; i++) for (const part of parts) if (i < part.length) stream.push(part[i]);
  for (let i = 0; i < check; i++) for (const part of checks) stream.push(part[i]);

  const size = version * 4 + 17, grid = Array.from({ length: size }, () => Array(size).fill(false)), fixed = grid.map(line => line.map(() => false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { grid[y][x] = dark; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const ring = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, ring !== 2 && ring !== 4); }
  if (version > 1) {
    const count = Math.floor(version / 7) + 2, step = Math.ceil((size - 13) / (count * 2 - 2)) * 2, at = [6];
    for (let place = size - 7; at.length < count; place -= step) at.splice(1, 0, place);
    at.forEach((cx, i) => at.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === count - 1) || (i === count - 1 && j === 0)) return;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }));
  }
  const format = (mask) => {
    let rest = mask; for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const value = (mask << 10 | rest) ^ 0x5412, bit = (i) => ((value >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rest = version; for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const value = version << 12 | rest;
    for (let i = 0; i < 18; i++) { const dark = ((value >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3); set(a, b, dark); set(b, a, dark); }
  }
  for (let right = size - 1, i = 0; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (!fixed[y][x] && i < stream.length * 8) { grid[y][x] = ((stream[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  const masks = [(x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0, (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
  const apply = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && masks[mask](x, y)) grid[y][x] = !grid[y][x]; };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) { apply(mask); format(mask); const score = penalty(grid); if (score < least) { least = score; best = mask; } apply(mask); }
  apply(best); format(best);
  return grid;
}

/** Bewertung nach Norm: Je weniger Punkte, desto besser lesbar. */
function penalty(grid) {
  const size = grid.length; let score = 0, dark = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map(line => line[x]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) { if (i < size && line[i] === line[i - 1]) run++; else { if (run >= 5) score += run - 2; run = 1; } }
    const text = line.map(Number).join('');
    for (const pattern of ['10111010000', '00001011101']) for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (grid[y][x]) dark++;
    if (x && y && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
  }
  return score + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

/** Inhalt des Überweisungs-QR-Codes („GiroCode“, EPC069-12) oder null, wenn die Angaben dafür nicht reichen. */
export function giroCode({ name, iban, cent, reference }) {
  const account = iban.replace(/\s/g, '').toUpperCase(), owner = name.trim().replace(/\s+/g, ' ').slice(0, 70);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(account) || !owner || cent <= 0 || cent > 99999999999) return null;
  return ['BCD', '002', '1', 'SCT', '', owner, account, 'EUR' + (cent / 100).toFixed(2), '', '', reference.slice(0, 140)].join('\n');
}
