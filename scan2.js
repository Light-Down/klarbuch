// „Beleg scannen“: Knopf in der Kopfleiste und auf der Belege-Seite. Am Handy öffnet er gleich die Kamera, danach kommt
// ein Feld für einen Kommentar. Den Rest macht die KI im Hintergrund (POST /api/local/receipt-ai/upload mit scan=1);
// die Rückmeldung sagt, was daraus geworden ist: gebucht, angehängt, wartet auf die Abbuchung oder bitte ansehen.
(() => {
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SCAN = svg('<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16"/>');
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const money = (c, cur) => { try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format((c || 0) / 100); } catch { return ((c || 0) / 100).toFixed(2) + ' ' + cur; } };
  const dateDe = d => d ? d.split('-').reverse().join('.') : '';
  const MAX_SIDE = 2400, WAIT_MS = 90000;

  const dialog = document.createElement('dialog'); dialog.id = 'scandialog'; dialog.className = 'scan2'; dialog.setAttribute('aria-labelledby', 'scan2-title');
  dialog.innerHTML = `<div class="dialoghead"><h2 id="scan2-title">Beleg scannen</h2><button type="button" class="close" data-scan-close aria-label="Schließen">×</button></div><div class="scan2-body" aria-live="polite"></div>`;
  const picker = (id, attrs) => { const i = document.createElement('input'); i.type = 'file'; i.id = id; i.hidden = true; for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v); return i; };
  const camera = picker('scan2-camera', { accept: 'image/*', capture: 'environment' }), files = picker('scan2-file', { accept: 'image/*,application/pdf,.pdf' });
  document.body.append(dialog, camera, files);
  const body = dialog.querySelector('.scan2-body');
  let file = null, preview = '', round = 0, comment = '';

  const topbar = document.querySelector('main header.topbar .topright');
  if (topbar) { const b = document.createElement('button'); b.type = 'button'; b.className = 'scan2-top'; b.dataset.scan = ''; b.setAttribute('aria-label', 'Beleg scannen'); b.innerHTML = SCAN + '<span>Scannen</span>'; topbar.prepend(b); }

  const show = html => { body.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  const forget = () => { if (preview) URL.revokeObjectURL(preview); preview = ''; file = null; };
  const again = '<button type="button" class="ko-btn ko-btn--secondary" data-scan>Nächsten scannen</button>';
  const choose = () => show(`<p class="scan2-lead">Beleg fotografieren oder ein vorhandenes Bild oder PDF nehmen.</p><div class="scan2-acts"><button type="button" class="ko-btn ko-btn--primary" data-scan>${SCAN}Foto aufnehmen</button><button type="button" class="ko-btn ko-btn--secondary" data-scan-file>Bild oder PDF wählen</button></div>`);

  // Handyfoto (auch HEIC) als JPEG in gut lesbarer Größe. PDF bleibt, wie es ist.
  async function prepare(f) {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return f;
    const url = URL.createObjectURL(f);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .88)); if (!blob) throw Error();
      const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(/:/g, '-').replace(' ', '_');
      return new File([blob], 'Scan_' + stamp + '.jpg', { type: 'image/jpeg' });
    } catch { throw Error('Dieses Bild kann der Browser nicht öffnen. Bitte noch einmal fotografieren.'); }
    finally { URL.revokeObjectURL(url); }
  }

  async function picked(f) {
    if (!f) return;
    const mine = ++round; forget(); comment = '';
    show('<p class="scan2-lead">Bild wird vorbereitet …</p>');
    try { const ready = await prepare(f); if (mine !== round) return; file = ready; } catch (e) { if (mine === round) { choose(); toast(e.message); } return; }
    compose();
  }
  function compose(error) {
    const pdf = file.type === 'application/pdf'; if (!pdf && !preview) preview = URL.createObjectURL(file);
    show(`<form class="scan2-form">${pdf ? `<p class="scan2-pdf">${esc(file.name)}</p>` : `<img class="scan2-img" src="${preview}" alt="Aufgenommener Beleg">`}
      <label>Kommentar (freiwillig)<textarea name="comment" rows="2" maxlength="500" placeholder="z. B. Kabel fürs Studio, geschäftlich, bar bezahlt">${esc(comment)}</textarea></label>
      ${error ? `<p class="scan2-err" role="alert">${esc(error)}</p>` : ''}
      <div class="scan2-acts"><button type="submit" class="ko-btn ko-btn--primary">Eintragen lassen</button><button type="button" class="ko-btn ko-btn--secondary" data-scan>Neu aufnehmen</button></div></form>`);
  }

  async function api(path, form) {
    const r = await fetch('/api/local/receipt-ai' + path, form ? { method: 'POST', body: form } : {}), d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.error || 'Klarbuch ist gerade nicht erreichbar.'); return d;
  }
  async function send() {
    const mine = ++round, form = new FormData(); form.set('file', file); form.set('scan', '1'); form.set('comment', comment);
    show(`<div class="scan2-work"><span class="scan2-spin" aria-hidden="true"></span><strong>Beleg wird gelesen und eingetragen …</strong><p>Du kannst das Fenster schließen, es läuft weiter.</p></div>`);
    let id; try { ({ id } = await api('/upload', form)); } catch (e) { if (mine === round && dialog.open) compose(e.message === 'Failed to fetch' || e.message === 'Load failed' ? 'Keine Verbindung zu Klarbuch. Das Foto ist noch da, bitte gleich noch einmal versuchen.' : e.message); else toast('Beleg nicht hochgeladen: ' + e.message); return; }
    if (mine === round) forget();
    const until = Date.now() + WAIT_MS; let res = null;
    while (Date.now() < until) { await new Promise(r => setTimeout(r, 1200)); try { res = await api('/' + id + '/scan'); } catch { continue; } if (res.state !== 'working') break; }
    const text = describe(res), open = mine === round && dialog.open;
    if (open) result(text, id); else toast(text.title + (text.line ? ': ' + text.line : ''));
    window.klarbuchReceipts?.reload(); if (['booked', 'attached'].includes(res?.state)) try { await window.load?.(); } catch {}
  }
  function describe(r) {
    const d = r?.draft, line = d ? [d.vendor, d.gross ? eur(d.gross) : r.original ? money(r.original, r.currency) : '', dateDe(d.date)].filter(Boolean).join(' · ') : '';
    const share = d && d.share > 0 && d.share < 100 ? ` Geschäftlich sind ${d.share} %, also ${eur(r.amount)}.` : '';
    switch (r?.state) {
      case 'booked': return { ok: true, title: 'Gebucht', line, more: (d?.description || '') + '.' + share };
      case 'attached': return { ok: true, title: 'An die Buchung gehängt', line, more: r.entry ? `War schon gebucht als „${r.entry.description}“ am ${dateDe(r.entry.date)}. Jetzt ist der Beleg dabei.` : '' };
      case 'waiting': return { ok: true, title: 'Vorgemerkt', line, more: `${d.description}. Sobald die Abbuchung auf dem Konto ist, bucht Klarbuch und hängt den Beleg an.${share}` };
      case 'private': return { ok: true, title: 'Privat abgelegt', line, more: 'Nicht gebucht. Du findest ihn auf der Belege-Seite unter „Privat abgelegt“.' };
      case 'duplicate': return { ok: true, title: 'Schon vorhanden', line, more: 'Dieser Kauf ist schon mit Beleg gebucht. Nichts doppelt eingetragen.' };
      case 'check': return { title: 'Bitte kurz ansehen', line, more: r.text, look: true };
      case 'error': return { title: 'Nicht gelesen', line, more: r.text, look: true };
      default: return { title: 'Dauert noch', line: '', more: 'Der Beleg ist gespeichert und wird weiter gelesen. Du findest ihn auf der Belege-Seite.', look: true };
    }
  }
  const result = (t, id) => show(`<div class="scan2-res ${t.ok ? 'is-ok' : 'is-look'}"><span class="scan2-mark" aria-hidden="true">${svg(t.ok ? '<path d="M5 12.5l4.5 4.5L19 7.5"/>' : '<path d="M12 7v6M12 17v.01"/>')}</span><strong>${esc(t.title)}</strong>${t.line ? `<p class="scan2-line">${esc(t.line)}</p>` : ''}${t.more ? `<p>${esc(t.more)}</p>` : ''}</div>
    <div class="scan2-acts">${t.look ? `<button type="button" class="ko-btn ko-btn--primary" data-scan-look="${esc(id)}">Beleg ansehen</button>` : '<button type="button" class="ko-btn ko-btn--primary" data-scan-close>Fertig</button>'}${again}</div>`);

  const take = () => { camera.value = ''; camera.click(); };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button'); if (!b) return;
    if (b.dataset.scan !== undefined) take();
    else if (b.dataset.scanFile !== undefined) { files.value = ''; files.click(); }
    else if (b.dataset.scanClose !== undefined) dialog.close();
    else if (b.dataset.scanLook) { dialog.close(); const ws = document.querySelector('[data-workspace-choice="accounting"]'); if (ws && ws.getAttribute('aria-pressed') !== 'true') ws.click(); window.klarbuchReceipts?.open(b.dataset.scanLook); }
  });
  for (const i of [camera, files]) i.addEventListener('change', () => picked(i.files[0]));
  // Kamera abgebrochen: statt nichts die Auswahl zeigen, damit auch ein vorhandenes Bild geht.
  camera.addEventListener('cancel', () => { if (!dialog.open) choose(); });
  body.addEventListener('input', e => { if (e.target.name === 'comment') comment = e.target.value; });
  body.addEventListener('submit', e => { e.preventDefault(); if (file) { comment = e.target.elements.comment.value.trim(); send(); } });
})();
