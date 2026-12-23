// Belege, Rechnungen und Verträge am Handy in der App anzeigen, mit „Zurück“. Als App vom Startbildschirm öffnet das
// iPhone Dateien sonst an Stelle der Seite, und von dort führt kein Weg zurück. Am Rechner bleibt es beim neuen Tab.
(() => {
  const touch = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(pointer: coarse)').matches;
  const isFile = path => /^\/invoice\/./.test(path) || /^\/api\/(file|documents|audit-file)\/./.test(path) || /^\/api\/local\/.+\/(file|pdf|e-invoice|payment-statement|payment-confirmation)$/.test(path);
  const dialog = document.createElement('dialog');
  dialog.className = 'dv'; dialog.setAttribute('aria-labelledby', 'dv-title');
  dialog.innerHTML = '<div class="dv-head"><button type="button" class="dv-back" data-dv-close><span aria-hidden="true">‹</span> Zurück</button><h2 id="dv-title"></h2><button type="button" class="dv-share" hidden>Teilen</button></div><div class="dv-body"></div>';
  document.body.append(dialog);
  const body = dialog.querySelector('.dv-body'), title = dialog.querySelector('h2'), share = dialog.querySelector('.dv-share');
  let round = 0, address = '', file = null;
  const note = text => { const p = document.createElement('p'); p.className = 'dv-note'; p.setAttribute('role', 'status'); p.textContent = text; body.replaceChildren(p); };
  const clear = () => { round++; if (address) URL.revokeObjectURL(address); address = ''; file = null; share.hidden = true; body.replaceChildren(); };
  const fileName = (response, type) => {
    const named = (response.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/i);
    try { if (named) return decodeURIComponent(named[1]); } catch {}
    return 'Datei' + (type.includes('pdf') ? '.pdf' : type.includes('png') ? '.png' : type.startsWith('image/') ? '.jpg' : '');
  };

  async function show(url, name) {
    clear(); const mine = round;
    title.textContent = name; note('Wird geladen …');
    if (!dialog.open) dialog.showModal();
    try {
      const response = await fetch(url), type = response.headers.get('content-type') || '';
      if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'Die Datei konnte nicht geladen werden.');
      const blob = await response.blob(); if (mine !== round) return;
      if (type.startsWith('text/html')) {
        // Vorschau eines Entwurfs. Ohne Skripte, der Inhalt soll nur zu sehen sein.
        const frame = document.createElement('iframe'); frame.title = name; frame.setAttribute('sandbox', ''); frame.srcdoc = await blob.text();
        if (mine === round) body.replaceChildren(frame); return;
      }
      address = URL.createObjectURL(blob); file = new File([blob], fileName(response, type), { type: blob.type });
      share.hidden = !navigator.canShare?.({ files: [file] });
      if (type.startsWith('image/')) {
        const image = document.createElement('img'); image.alt = name; image.src = address;
        image.onerror = () => { if (mine === round) note('Dieses Bild kann der Browser nicht anzeigen.'); };
        image.onclick = () => image.classList.toggle('is-large'); body.replaceChildren(image);
      } else if (type.startsWith('application/pdf')) {
        const frame = document.createElement('iframe'); frame.title = name; frame.src = address + '#view=FitH'; body.replaceChildren(frame);
      } else note('Für diese Datei gibt es keine Vorschau.');
    } catch (error) { if (mine === round) note(error instanceof TypeError ? 'Klarbuch ist gerade nicht erreichbar.' : error.message); }
  }

  share.onclick = () => { if (file) navigator.share({ files: [file] }).catch(() => {}); };
  dialog.querySelector('[data-dv-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', clear);
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[target="_blank"]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || link.origin !== location.origin || !isFile(link.pathname) || !touch()) return;
    event.preventDefault();
    void show(link.href, /^\/invoice\//.test(link.pathname) ? 'Rechnung' : /contracts/.test(link.pathname) ? 'Vertrag' : /documents/.test(link.pathname) ? 'Dokument' : 'Beleg');
  });
})();
