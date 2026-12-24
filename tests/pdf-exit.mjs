import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {renderPdf} from '../server/store/pdf.ts';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'klarbuch-pdf-exit-')),previous=process.env.KLARBUCH_CHROME;
try{
 const runner=path.join(dir,'renderer');
 fs.writeFileSync(runner,'#!/bin/sh\nfor pdf_export_arg in "$@"; do\ncase "$pdf_export_arg" in --print-to-pdf=*) pdf_export_target="${pdf_export_arg#--print-to-pdf=}";; esac\ndone\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$pdf_export_target"\n',{mode:0o700});
 process.env.KLARBUCH_CHROME=runner;
 const bytes=await renderPdf('<html><body>Test</body></html>',dir);assert.ok(bytes.toString().startsWith('%PDF-'));assert.ok(bytes.toString().includes('%%EOF'));
 fs.writeFileSync(runner,'#!/bin/sh\nexit 0\n',{mode:0o700});await assert.rejects(()=>renderPdf('<html></html>',dir),/fehlgeschlagen/);
 console.log('PASS: PDF beim schnellen Prozessende erkannt; fehlende Ausgabedatei weiterhin abgewiesen.');
}finally{if(previous===undefined)delete process.env.KLARBUCH_CHROME;else process.env.KLARBUCH_CHROME=previous;fs.rmSync(dir,{recursive:true,force:true});}
