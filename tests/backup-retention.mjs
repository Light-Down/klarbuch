// Aufbewahrung der Sicherungen nach dem Sohn-Vater-Großvater-Prinzip, und verdichtete Sicherungs-ZIPs.
import assert from 'node:assert/strict'; import { randomBytes } from 'node:crypto';
import { backupsToRemove } from '../server/app/services.ts'; import { zipStream } from '../server/store/zip-write.ts'; import { readZip } from '../server/store/zip-read.ts';
const pad = n => String(n).padStart(2, '0');
const name = (d, i = 0, test = false) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(i)}_abcdef12_Klarbuch${test ? '-Test' : ''}-Sicherung.zip`;
const keptOf = (names, now) => { const drop = new Set(backupsToRemove(names, now)); return names.filter(n => !drop.has(n) && /Sicherung\.zip$/.test(n)).sort().reverse(); };
const count = (list, f) => { const m = new Map(); for (const n of list) m.set(f(n), (m.get(f(n)) || 0) + 1); return m; };

// 800 Tage lang jeden Tag 3 Sicherungen, heute zusätzlich 30
const now = new Date(2026, 11, 10, 22, 0, 0), names = [];
for (let day = 0; day < 800; day++) for (const h of [8, 13, 19]) names.push(name(new Date(2026, 11, 10 - day, h, 0, 0)));
for (let i = 0; i < 30; i++) names.push(name(new Date(2026, 11, 10, 21, i, 0), i));
names.push('fremde-datei.zip', 'notiz.txt', 'Testumgebung', '2026');
const drop = backupsToRemove(names, now), kept = keptOf(names, now), newest = names.filter(n => /Sicherung/.test(n)).sort().reverse();
assert.ok(drop.every(n => /_Klarbuch-Sicherung\.zip$/.test(n)), 'fremde Dateien und Ordner werden nie gelöscht');
assert.deepEqual(kept.slice(0, 5), newest.slice(0, 5), 'die 5 neuesten bleiben immer');
assert.equal(count(kept, n => n.slice(0, 10)).get('2026-12-10'), 5, 'heute bleiben nur die 5 neuesten');
for (let d = 1; d <= 6; d++) { const day = name(new Date(2026, 11, 10 - d, 19, 0, 0)); assert.ok(kept.includes(day), 'Tagessicherung (die neueste des Tages) bleibt: ' + day); }
assert.equal(kept.filter(n => n >= '2026-12-04').length, 5 + 6, '7 Tage mit Sicherung, je eine');
assert.ok(kept.includes(name(new Date(2026, 10, 29, 19, 0, 0))) && kept.includes(name(new Date(2026, 10, 22, 19, 0, 0))), 'Wochensicherungen: Sonntag als letzter Tag der Kalenderwoche');
for (const m of ['2026-11', '2026-10', '2026-06', '2026-01']) assert.ok(kept.some(n => n.startsWith(m)), 'Monatssicherung bleibt: ' + m);
assert.equal(count(kept, n => n.slice(0, 7)).get('2026-06'), 1); assert.ok(kept.includes(name(new Date(2026, 5, 30, 19, 0, 0))), 'pro Monat die neueste');
assert.ok(!kept.some(n => n.startsWith('2025-11')), 'mehr als 12 Monate zurück: kein Monatsplatz mehr');
assert.ok(kept.includes(name(new Date(2025, 11, 31, 19, 0, 0))) && kept.some(n => n.startsWith('2024-')), 'Jahreswechsel: je Jahr bleibt die letzte Sicherung');
assert.ok(kept.length <= 5 + 7 + 4 + 12 + 3, 'insgesamt höchstens rund 30, hier ' + kept.length);
assert.deepEqual(backupsToRemove(kept, now), [], 'stabil: ein zweiter Lauf löscht nichts mehr');

// Grenzfälle
assert.deepEqual(backupsToRemove([], now), []);
assert.deepEqual(backupsToRemove([name(new Date(2020, 0, 1, 8, 0, 0))], now), [], 'die einzige Sicherung bleibt, egal wie alt');
const few = [1, 2, 3].map(d => name(new Date(2026, 11, d, 8, 0, 0))); assert.deepEqual(backupsToRemove(few, now), [], 'weniger Sicherungen als Plätze: nichts löschen');
// Tage ohne Sicherung: die 7 Tagesplätze gelten für Tage MIT Sicherung
const gaps = [0, 3, 9, 20, 41, 70, 100, 130].flatMap(d => [8, 19].map(h => name(new Date(2026, 11, 10 - d, h, 0, 0)))), gk = keptOf(gaps, now);
assert.ok(gk.includes(gaps.sort().reverse()[0]), 'die allerneueste bleibt'); for (const d of [0, 3, 9, 20, 41, 70, 100, 130]) assert.ok(gk.includes(name(new Date(2026, 11, 10 - d, 19, 0, 0))), 'bei Lücken bleibt je Sicherungstag die neueste');
// Jahreswechsel innerhalb einer Kalenderwoche (KW 1/2027 beginnt am 04.01., KW 53/2026 läuft bis 03.01.2027)
const ny = new Date(2027, 0, 6, 12, 0, 0), around = []; for (let d = 0; d < 40; d++) for (const h of [9, 18]) around.push(name(new Date(2027, 0, 6 - d, h, 0, 0)));
const ak = keptOf(around, ny); assert.ok(ak.includes(name(new Date(2026, 11, 31, 18, 0, 0))), 'letzte Sicherung des alten Jahres bleibt'); assert.ok(ak.length >= 9 && ak.length <= 5 + 7 + 4 + 2);
// Testumgebung nutzt dieselbe Regel
assert.equal(backupsToRemove(Array.from({ length: 20 }, (_, i) => name(new Date(2026, 11, 10, 10, i, 0), 0, true)), now).length, 15);

// Sicherungs-ZIP: verdichtet, bleibt lesbar; Unverdichtbares wird unverändert abgelegt; alte unverdichtete ZIPs bleiben lesbar
const json = Buffer.from(JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ id: i, text: 'Buchung ' + i })))), noise = randomBytes(50000);
const files = [{ name: 'daten.json', open: async () => new Uint8Array(json) }, { name: 'belege/scan.jpg', open: async () => new Uint8Array(noise) }, { name: 'leer.txt', open: async () => new Uint8Array(0) }, { name: 'ablage/2026/Über uns.txt', open: async () => new Blob(['hallo '.repeat(1000)]).stream() }];
const zip = Buffer.from(await new Response(zipStream(files)).arrayBuffer()), back = readZip(zip);
assert.ok(back.get('daten.json').equals(json) && back.get('belege/scan.jpg').equals(noise) && back.get('leer.txt').length === 0 && back.get('ablage/2026/Über uns.txt').toString() === 'hallo '.repeat(1000));
assert.ok(zip.length < (json.length + noise.length) / 3, 'deutlich kleiner als unverdichtet: ' + zip.length);
assert.ok(zip.length < json.length / 5 + noise.length + 2000, 'Unverdichtbares wächst nicht');
console.log('PASS: Aufbewahrung (5 neueste, 7 Tage, 4 Wochen, 12 Monate, 1 pro Jahr; ' + kept.length + ' von ' + newest.length + ' bleiben), Grenzfälle, verdichtete Sicherungs-ZIPs lesbar.');
