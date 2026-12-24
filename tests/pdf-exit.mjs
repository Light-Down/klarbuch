// PDF-Ausgabe: Chrome darf sich sofort beenden, eine fehlende Datei ist trotzdem ein Fehler.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderPdf } from '../server/store/pdf.ts';
import { tempDir } from './fixtures/klarbuch.mjs';

const dir = tempDir('pdf-exit'), runner = path.join(dir, 'renderer');
const chrome = script => fs.writeFileSync(runner, '#!/bin/sh\n' + script, { mode: 0o700 });
process.env.KLARBUCH_CHROME = runner;
chrome('for arg in "$@"; do\ncase "$arg" in --print-to-pdf=*) target="${arg#--print-to-pdf=}";; esac\ndone\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$target"\n');
assert.match((await renderPdf('<html><body>Test</body></html>', dir)).toString(), /^%PDF-[\s\S]*%%EOF/);
chrome('exit 0\n');
await assert.rejects(() => renderPdf('<html></html>', dir), /fehlgeschlagen/);
console.log('PASS: PDF beim schnellen Prozessende erkannt; fehlende Ausgabedatei weiterhin abgewiesen.');
