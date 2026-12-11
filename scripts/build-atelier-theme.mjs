import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
// Erzeugt atelier-theme.js (Schriften + design.css + design-ui.js). Die Datei wird
// mit Versions-Parameter und langem Cache ausgeliefert, local.js bleibt reiner Quelltext.
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const marker='\n// BEGIN KLARBUCH ATELIER THEME\n';
const localFile=path.join(root,'local.js'),themeFile=path.join(root,'atelier-theme.js');
const local=fs.readFileSync(localFile,'utf8'),plain=local.split(marker)[0];
if(plain!==local)fs.writeFileSync(localFile,plain.endsWith('\n')?plain:plain+'\n');
const css=['fonts.css','design.css'].map(name=>fs.readFileSync(path.join(root,name),'utf8')).join('\n');
const theme="(() => { const style=document.createElement('style');style.id='klarbuch-atelier-theme';style.textContent="+JSON.stringify(css)+";document.head.append(style);})();\n";
const next='// Generiert von scripts/build-atelier-theme.mjs – nicht von Hand bearbeiten.\n'+theme+fs.readFileSync(path.join(root,'design-ui.js'),'utf8')+'\n';
if(!fs.existsSync(themeFile)||fs.readFileSync(themeFile,'utf8')!==next)fs.writeFileSync(themeFile,next);
