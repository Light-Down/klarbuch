// Erzeugt night-base.css: die dunkle Fassung aller Farbregeln der Oberfläche.
// Liest die vorhandenen Stylesheets (app.html, design.css und die Bereichs-CSS), rechnet jede Farbe
// in ihr dunkles Gegenstück um und schreibt dieselbe Regel unter html[data-theme=dark] noch einmal.
// So zieht jede neue Regel in einer der Dateien beim nächsten Build automatisch mit.
// Die eigentliche Gestaltung (Flächen, Akzente, Bewegung) steht handgeschrieben in night.css.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sources = ['app.html', 'design.css', 'crm.css', 'invoice-list.css', 'invoice-editor.css', 'workspace-ui.css', 'settings.css', 'receipt-ai.css', 'bank.css', 'ai-assist.css', 'finance.css', 'income-tax.css', 'income-overview.css', 'online-sync.css'];
// Die Seitenleiste ist schon im hellen Design dunkel; sie wird in night.css von Hand gesetzt.
const skip = /(^|[\s>+~(,])(aside|\.navmobile|\.mobile-more|\.brand|\.brandmark|\.tagline|\.navlabel|\.profile|\.environmentpicker|\.environmentname|\.crm-switch)\b|@page|\.invoice-paper|\.sheet\b/;

// ---------- Farbrechnung (sRGB <-> OKLCH) ----------
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const gam = c => { c = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.round(Math.min(1, Math.max(0, c)) * 255); };
function toLch([r, g, b]) {
  r = lin(r); g = lin(g); b = lin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}
function toRgb([L, C, H]) {
  const conv = c => { const A = c * Math.cos(H * Math.PI / 180), B = c * Math.sin(H * Math.PI / 180); const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]; };
  let c = C, rgb = conv(c);
  for (let i = 0; i < 24 && rgb.some(v => v < -0.0005 || v > 1.0005); i++) { c *= 0.92; rgb = conv(c); }
  return rgb.map(gam);
}
const hex2 = n => n.toString(16).padStart(2, '0');
function parseColor(text) {
  let m = text.match(/^#([0-9a-f]{3,8})$/i);
  if (m) { let h = m[1]; if (h.length === 3 || h.length === 4) h = [...h].map(x => x + x).join(''); if (h.length !== 6 && h.length !== 8) return null; return { rgb: [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 }; }
  m = text.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (m) return { rgb: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4] };
  if (/^white$/i.test(text)) return { rgb: [255, 255, 255], a: 1 };
  if (/^black$/i.test(text)) return { rgb: [0, 0, 0], a: 1 };
  return null;
}
const curve = (points, x) => { for (let i = 1; i < points.length; i++) if (x <= points[i][0]) { const [x0, y0] = points[i - 1], [x1, y1] = points[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0 || 1); } return points.at(-1)[1]; };
// Neutrale Flächen: Papier wird zur Karte, Grund zum Hintergrund, Linien bleiben leise.
const surface = [[0, 0.135], [0.35, 0.15], [0.6, 0.36], [0.8, 0.34], [0.88, 0.295], [0.925, 0.265], [0.955, 0.175], [0.975, 0.19], [0.99, 0.212], [1, 0.212]];
const border = [[0, 0.5], [0.5, 0.46], [0.8, 0.36], [0.9, 0.305], [1, 0.27]];
const ink = [[0, 0.95], [0.3, 0.93], [0.45, 0.8], [0.55, 0.72], [0.7, 0.62], [0.85, 0.5], [0.9, 0.95], [1, 0.97]];
// Farbtöne: Markengrün und Salbei werden Violett, Ocker wird Orange, Rotbraun wird Rot.
const hue = h => h >= 95 && h < 200 ? 292 : h >= 55 && h < 95 ? 62 : h < 55 || h >= 340 ? 27 : h;
function night({ rgb, a }, role) {
  const [L, C, H] = toLch(rgb);
  let out;
  if (role === 'shadow') out = [0.05, 0.01, 300];
  else if (C < 0.035) {
    if (role === 'ink') out = [curve(ink, L), 0.012, 300];
    else if (role === 'border') out = [curve(border, L), 0.018, 300];
    else out = [curve(surface, L), 0.014, 300];
  } else {
    const h = hue(H);
    if (role === 'ink') out = L > 0.85 ? [0.96, 0.02, h] : [0.8, Math.min(0.14, Math.max(0.09, C * 1.5)), h];
    else if (role === 'border') out = L > 0.75 ? [0.42, Math.min(0.09, C * 2 + 0.03), h] : [0.62, Math.max(0.1, C * 1.4), h];
    else out = L > 0.8 ? [0.27, Math.min(0.06, C * 1.6 + 0.02), h] : L > 0.6 ? [0.5, Math.max(0.09, C * 1.2), h] : [0.58, Math.max(0.15, C * 2.2), h];
  }
  const [r, g, b] = toRgb(out);
  const alpha = role === 'shadow' ? Math.min(1, a * 2.2) : a;
  return '#' + hex2(r) + hex2(g) + hex2(b) + (alpha < 1 ? hex2(Math.round(alpha * 255)) : '');
}
const colorToken = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b/gi;
function roleOf(prop) {
  if (/^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration(-color)?)$/.test(prop)) return 'ink';
  if (/shadow/.test(prop)) return 'shadow';
  if (/^(border|outline|column-rule)/.test(prop)) return 'border';
  return 'surface';
}
// Eigenschaften (Variablen), die als Schriftfarbe gedacht sind.
const inkVars = /^--(ink|muted|green|dark|sidebar-text|nav-active-ink|chip-ink|focus|[a-z-]*-ink|fin-data|fin-prev|fin-over|fin-in|fin-out)$/;

// ---------- sehr kleiner CSS-Leser ----------
function blocks(css) {
  const out = []; let i = 0;
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while (i < css.length) {
    const open = css.indexOf('{', i); if (open < 0) break;
    const semi = css.indexOf(';', i);
    if (semi >= 0 && semi < open && css.slice(i, semi).trim().startsWith('@')) { i = semi + 1; continue; }
    const prelude = css.slice(i, open).trim(); let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    out.push([prelude, css.slice(open + 1, j - 1)]); i = j;
  }
  return out;
}
const splitTop = (text, sep) => { const parts = []; let depth = 0, cur = ''; for (const ch of text) { if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--; if (ch === sep && !depth) { parts.push(cur); cur = ''; } else cur += ch; } if (cur.trim()) parts.push(cur); return parts; };
let scope = 'html[data-theme=dark]';
function prefix(selector) {
  selector = selector.trim();
  if (!selector || skip.test(selector)) return null;
  if (/^(:root|html)\b/.test(selector)) return selector.replace(/^(:root|html)/, scope);
  return scope + ' ' + selector;
}
function convert(css, map = night) {
  let out = '';
  for (const [prelude, body] of blocks(css)) {
    if (/^@(media|supports|container|layer)/.test(prelude)) { if (/print/.test(prelude)) continue; const inner = convert(body, map); if (inner) out += prelude + '{' + inner + '}\n'; continue; }
    if (prelude.startsWith('@')) continue;
    const decls = [];
    for (const decl of splitTop(body, ';')) {
      const at = decl.indexOf(':'); if (at < 0) continue;
      const prop = decl.slice(0, at).trim().toLowerCase(), value = decl.slice(at + 1).trim();
      if (/url\(/.test(value) && !/gradient/.test(value)) continue;
      const role = prop.startsWith('--') ? (inkVars.test(prop) ? 'ink' : /line|border/.test(prop) ? 'border' : 'surface') : roleOf(prop);
      let changed = false;
      const next = value.replace(colorToken, token => { const c = parseColor(token); if (!c) return token; const next = map(c, role); if (next == null) return token; changed = true; return next; });
      if (changed) decls.push(prop + ':' + next);
    }
    if (!decls.length) continue;
    const selectors = splitTop(prelude, ',').map(prefix).filter(Boolean);
    if (selectors.length) out += selectors.join(',') + '{' + decls.join(';') + '}\n';
  }
  return out;
}

let css = '/* Generiert von scripts/build-night-theme.mjs – nicht von Hand bearbeiten. */\n';
for (const name of sources) {
  const file = path.join(root, name); if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, 'utf8');
  if (name.endsWith('.html')) text = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
  css += '/* ' + name + ' */\n' + convert(text);
}
const target = path.join(root, 'night-base.css');
if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== css) fs.writeFileSync(target, css);

// Helle Fassung (Designsystem 2): Das helle Atelier-Design war grün. Jede grüne/salbeifarbene Farbe bekommt
// den violetten Farbton des Designsystems, Helligkeit und Sättigung bleiben. Neutrale Farben bleiben, wie sie sind.
// Ergebnis: light-base.css unter html[data-theme=light]. Grün für Einnahmen setzt design2.css über Variablen.
function lightShift({ rgb, a }) {
  const [L, C, H] = toLch(rgb);
  if (C < 0.035 || H < 95 || H >= 200) return null;
  const [r, g, b] = toRgb([L, Math.min(0.24, C * 1.25), 292]);
  return '#' + hex2(r) + hex2(g) + hex2(b) + (a < 1 ? hex2(Math.round(a * 255)) : '');
}
scope = 'html[data-theme=light]';
let light = '/* Generiert von scripts/build-night-theme.mjs – nicht von Hand bearbeiten. */\n';
for (const name of sources) {
  const file = path.join(root, name); if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, 'utf8');
  if (name.endsWith('.html')) text = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
  light += '/* ' + name + ' */\n' + convert(text, lightShift);
}
const lightTarget = path.join(root, 'light-base.css');
if (!fs.existsSync(lightTarget) || fs.readFileSync(lightTarget, 'utf8') !== light) fs.writeFileSync(lightTarget, light);
