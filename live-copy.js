// Testumgebung: „Echte Daten übernehmen“. Zeigt neben dem Test-Schild, ob und von wann echte Daten in der
// Testumgebung liegen, und holt auf Wunsch den aktuellen Stand der Buchhaltung.
(() => {
  const badge = document.querySelector('.topright .testbadge'); if (!badge) return;
  const style = document.createElement('style');
  style.textContent = `
.livecopy{position:relative;display:inline-flex}
.livecopy>button{font:600 12px Manrope,system-ui,sans-serif;color:#315b48;background:#fffef9;border:1px solid #deddd3;border-radius:999px;padding:6px 12px;cursor:pointer;white-space:nowrap}
.livecopy>button:hover{border-color:#315b48}
.livecopy>button.on{background:#e9f0ea;border-color:#c9d8cc}
.livecopy-panel{position:absolute;right:0;top:calc(100% + 10px);z-index:60;width:min(340px,calc(100vw - 32px));background:#fffef9;border:1px solid #deddd3;border-radius:12px;padding:18px;font:400 13px/1.5 Manrope,system-ui,sans-serif;color:#2b2c27;text-align:left}
.livecopy-panel h3{font:700 15px Manrope,system-ui,sans-serif;margin:0 0 8px}
.livecopy-panel p{margin:0 0 10px}
.livecopy-panel .muted{color:#6d6e63;font-size:12px}
.livecopy-panel .row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
.livecopy-panel button{font:600 13px Manrope,system-ui,sans-serif;border-radius:8px;padding:8px 14px;cursor:pointer;border:1px solid #deddd3;background:#fffef9;color:#2b2c27}
.livecopy-panel button.go{background:#315b48;border-color:#315b48;color:#fff}
.livecopy-panel button:disabled{opacity:.6;cursor:default}
.livecopy-panel .err{color:#8a3b2a}
@media(max-width:640px){.livecopy:not([hidden]){display:block;margin-top:12px}.livecopy>button{width:100%;min-height:36px;padding:6px 10px;font-size:12px;overflow:hidden;text-overflow:ellipsis}.livecopy-panel{left:0;right:0;width:auto}}
@media print{.livecopy{display:none!important}}`;
  document.head.append(style);
  const wrap = document.createElement('span'); wrap.className = 'livecopy'; wrap.hidden = true;
  const button = document.createElement('button'); button.type = 'button'; wrap.append(button);
  // Am Handy ist in der Kopfleiste kein Platz: Der Knopf hat die Seite breiter gemacht als den Bildschirm. Dort steht er
  // als eigene Zeile darunter und nennt auch die Umgebung, weil das Schild am Handy fehlt.
  const phone = matchMedia('(max-width: 640px)'), topbar = badge.closest('.topbar');
  const place = () => { if (phone.matches && topbar) topbar.after(wrap); else badge.after(wrap); paint(); };
  const when = iso => iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr' : '';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let state = null, panel = null;
  const close = () => { panel?.remove(); panel = null; };
  function paint() {
    wrap.hidden = !state || (!state.available && !state.info);
    button.className = state?.info ? 'on' : '';
    button.textContent = (phone.matches ? badge.textContent + ' · ' : '') + (state?.info ? 'Echte Daten · ' + when(state.info.sourceAt) : 'Echte Daten übernehmen');
  }
  async function load() { try { const r = await fetch('/api/local/live-copy'); state = r.ok ? await r.json() : null; } catch { state = null; } paint(); }
  function open() {
    if (panel) return close();
    panel = document.createElement('div'); panel.className = 'livecopy-panel';
    const info = state.info;
    panel.innerHTML = `<h3>Echte Daten in der Testumgebung</h3>`
      + (info ? `<p>Hier liegt der Stand der Buchhaltung vom ${esc(when(info.sourceAt))}: ${info.invoices} Rechnungen, ${info.entries} Buchungen, ${info.bank} Bankumsätze.</p>` : `<p>Übernimmt Rechnungen, Buchungen, Belege, Kunden und Bankumsätze aus der Buchhaltung in diese Testumgebung.</p>`)
      + `<p class="muted">Die Buchhaltung selbst bleibt unverändert. Die bisherigen Testdaten werden vorher gesichert und dann ersetzt. Mit echten Daten versendet die Testumgebung keine Mails, und die Bank wird von hier aus nicht abgefragt.</p>`
      + (state.available ? `<p class="muted">Stand der Buchhaltung jetzt: ${esc(when(state.sourceAt))}</p>` : `<p class="err">${esc(state.reason || 'Die Buchhaltung ist gerade nicht erreichbar.')}</p>`)
      + `<p class="err" data-error hidden></p><div class="row"><button type="button" data-close>Schließen</button>${state.available ? `<button type="button" class="go" data-go>${info ? 'Auf aktuellen Stand bringen' : 'Jetzt übernehmen'}</button>` : ''}</div>`;
    wrap.append(panel);
    panel.querySelector('[data-close]').onclick = close;
    const go = panel.querySelector('[data-go]');
    if (go) go.onclick = async () => {
      const error = panel.querySelector('[data-error]'); error.hidden = true; go.disabled = true; go.textContent = 'Wird übernommen …';
      try {
        const r = await fetch('/api/local/live-copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), out = await r.json().catch(() => ({}));
        if (!r.ok) throw Error(out.error || 'Die Übernahme hat nicht geklappt.');
        location.reload();
      } catch (e) { error.textContent = e.message; error.hidden = false; go.disabled = false; go.textContent = info ? 'Auf aktuellen Stand bringen' : 'Jetzt übernehmen'; }
    };
  }
  button.onclick = open;
  phone.addEventListener('change', place); place();
  document.addEventListener('click', e => { if (panel && !wrap.contains(e.target)) close(); });
  load();
})();
