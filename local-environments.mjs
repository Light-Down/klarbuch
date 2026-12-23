import path from 'node:path';
import os from 'node:os';

// Separate processes and storage roots: switching never copies accounting data.
export function resolveEnvironment(root, config={}, env=process.env) {
  const id=env.KLARBUCH_PROFILE||'main';
  if(!['main','test'].includes(id))throw Error('Unbekannte Klarbuch-Umgebung.');
  const testing=id==='test',baseArchive=config.archiveRoot||path.dirname(root);
  const port=Number(env.KLARBUCH_PORT||(testing?8789:8787));
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Ungültiger lokaler Port.');
  return {
    environment:{id,label:testing?(port===8794?'Testumgebung 2':'Testumgebung'):'Buchhaltung',testing},
    port,origin:`http://127.0.0.1:${port}`,
    dataRoot:env.KLARBUCH_DATA_DIR||path.join(os.homedir(),'Library','Application Support',testing?'Klarbuch-Test':'Klarbuch'),
    archiveRoot:env.KLARBUCH_ARCHIVE_DIR||(testing?path.join(baseArchive,'Testumgebung'):baseArchive),
    driveRoot:env.KLARBUCH_DRIVE_DIR??(config.driveRoot?(testing?path.join(config.driveRoot,'Testumgebung'):config.driveRoot):null),
    // Die Probe (scripts/probe-lokal.mjs) steht für sich und kennt nur sich selbst.
    urls:testing&&env.KLARBUCH_PROBE==='1'?{test:`http://127.0.0.1:${port}`}:{main:'http://127.0.0.1:8787',test:'http://127.0.0.1:8789',test2:'http://127.0.0.1:8794'}
  };
}

export function environmentPicker({environment,urls,port}, mobile=false) {
  const secondary=environment.testing&&port===8794;
  const chevron='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  return `<details class="environmentpicker${mobile?' mobilepicker':''}"><summary title="Umgebung wechseln" aria-label="Umgebung wechseln: ${environment.label}"><span class="avatar">${secondary?'T2':(environment.testing?'T':'K')}</span><span class="environmentname">${environment.label}<small>${secondary?'Verträge & Stripe':(environment.testing?'Eigene Testdaten':'Dein Finanzarbeitsplatz')}</small></span>${chevron}</summary><nav class="environmentmenu" aria-label="Umgebung">${urls.main?`<a href="${urls.main}" ${environment.testing?'':'aria-current="page"'}><strong>Buchhaltung</strong><small>Deine echten Buchhaltungsdaten</small></a>`:''}<a href="${urls.test}" ${environment.testing&&!secondary?'aria-current="page"':''}><strong>Testumgebung</strong><small>Separat testen und ausprobieren</small></a>${urls.main?`<a href="${urls.test2||'http://127.0.0.1:8794'}" ${secondary?'aria-current="page"':''}><strong>Testumgebung 2</strong><small>Verträge & Stripe</small></a>`:''}</nav></details>`;
}

export function decorateEnvironment(html,profile) {
  const original='<div class="profile"><div class="avatar">K</div><div>Kleinunternehmen<small>Dein Finanzarbeitsplatz</small></div></div>';
  return html.replace('<body>',`<body data-environment="${profile.environment.id}">`)
    .replace(original,`<div class="profile">${environmentPicker(profile)}</div>`)
    .replace('<div class="topright">',`<div class="topright">${environmentPicker(profile,true)}${profile.environment.testing?`<span class="testbadge">${profile.environment.label}</span>`:''}`);
}
