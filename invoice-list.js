// Neue Rechnungsübersicht: Summen, "Zu erledigen", Filter und eine Hauptaktion pro Rechnung.
// Liest dieselben Daten wie die bisherige Liste und löst alle Aktionen über deren
// unveränderte Buttons aus. In allen Umgebungen aktiv.
(() => {
  const list = document.querySelector('#invoicelist');
  if (!list || typeof invoiceRecords === 'undefined') return;
  document.body.classList.add('il-on');

  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const de = iso => iso ? iso.split('-').reverse().join('.') : '';
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const kinds = { standard: 'Rechnung', advance: 'Anzahlung', final: 'Schlussrechnung', cancellation: 'Storno' };
  const relabel = { 'Dokument / PDF': 'PDF ansehen', 'Vorschau': 'Vorschau ansehen', 'PDF / E-Mail': 'Senden: PDF, Link oder E-Mail', 'Rückzahlung': 'Rückzahlung erfassen', 'Storno / Korrektur': 'Stornieren oder korrigieren', 'Entwurf löschen': 'Entwurf löschen' };
  const primaryOrder = ['issue', 'pay', 'finaldraft', 'invedit'];
  const primaryLabel = { issue: 'Ausstellen', pay: 'Zahlung erfassen', finaldraft: 'Schlussrechnung vorbereiten', invedit: 'Bearbeiten' };
  const danger = ['cancelinvoice', 'draftdelete'];

  let filter = 'all', query = '', openMenu = null, rows = [];

  const root = document.createElement('div');
  root.id = 'il-root';
  list.before(root);

  // Ordnet jeder Rechnung ihre bisherige Zeile mit allen Aktionen zu.
  const originals = () => {
    const map = new Map();
    list.querySelectorAll('article.invoiceitem').forEach(article => {
      const first = article.querySelector('.invactions a[href^="/invoice/"]');
      if (first) map.set(decodeURIComponent(first.getAttribute('href').slice(9)), article);
    });
    return map;
  };
  const actionKey = el => Object.keys(el.dataset)[0] || (el.getAttribute('href') || '').split('/').slice(0, 4).join('/');
  const actionsOf = article => article ? [...article.querySelectorAll('.invactions button, .invactions a')].filter(el => !el.disabled && el.offsetParent !== undefined) : [];

  function collect() {
    const map = originals(), now = today(), y = String(year());
    return invoiceRecords.filter(x => { const d = JSON.parse(x.data); return !d.draftDeletedAt && d.date.startsWith(y); }).map(x => {
      const d = JSON.parse(x.data), issued = !!x.number, cancelled = x.status === 'cancelled' || x.kind === 'cancellation';
      const remaining = issued && !cancelled ? (x.remaining ?? x.total) : 0;
      const overdue = remaining > 0 && d.dueDate && d.dueDate < now;
      const final = x.kind === 'advance' && typeof findFinalInvoice === 'function' ? findFinalInvoice(x) : null;
      let sub = '';
      if (d.historical) sub = 'Nachgetragen';
      else if (x.kind === 'final' && d.advanceIds?.length) sub = 'Mit Anzahlung ' + d.advanceIds.map(id => invoiceRecords.find(r => r.id === id)?.number || 'Entwurf').join(', ') + ' verrechnet';
      else if (final) sub = 'Schlussrechnung ' + (final.number || 'als Entwurf vorhanden');
      else if (x.kind === 'advance' && x.status === 'paid') sub = 'Schlussrechnung fehlt noch';
      if (d.externalImport?.paymentDiscrepancy) sub = 'Original-PDF mit abweichenden Zahlungsangaben';
      if (x.paid_amount > 0 && remaining > 0) sub = eur(x.paid_amount) + ' erhalten' + (sub ? ' · ' + sub : '');
      const status = !issued ? 'draft' : cancelled ? 'cancelled' : overdue ? 'overdue' : x.status;
      const statusText = { draft: 'Entwurf', open: 'Offen', partial: 'Teilbezahlt', paid: 'Bezahlt', cancelled: 'Storniert', overdue: 'Überfällig' }[status] || x.status;
      const group = !issued ? 'draft' : cancelled ? 'cancelled' : remaining > 0 ? 'open' : 'paid';
      const els = actionsOf(map.get(x.id));
      const primary = primaryOrder.map(k => els.find(el => el.dataset[k] !== undefined)).find(Boolean) || null;
      return { x, d, issued, remaining, overdue, final, sub, status, statusText, group, els, primary };
    });
  }

  function todos() {
    const out = [];
    for (const r of rows) {
      const who = h(r.d.customer), kind = kinds[r.x.kind] || 'Rechnung';
      const btn = (key, label, quiet) => { const el = r.els.find(e => e.dataset[key] !== undefined); return el ? `<button type="button" class="btn small${quiet ? '' : ' primary'}" data-il-id="${h(r.x.id)}" data-il-act="${key}">${label}</button>` : ''; };
      if (!r.issued) out.push({ order: 1, text: `<strong>${who}</strong>: ${kind} über ${eur(r.x.total)} ist noch ein Entwurf.${r.d.sourceContractId ? ' Aus dem Vertrag ' + h(r.d.sourceContractNumber || '') + ', bitte den Shootingtag (' + de(r.d.serviceDate) + ') prüfen.' : ''}`, actions: btn('invedit', 'Bearbeiten', true) + btn('issue', 'Ausstellen') });
      else if (r.overdue) out.push({ order: 0, text: `<strong>${who}</strong> schuldet noch ${eur(r.remaining)} aus ${h(r.x.number)}. Fällig war die Rechnung am ${de(r.d.dueDate)}.`, actions: btn('delivery', 'Erneut senden', true) + btn('pay', 'Zahlung erfassen') });
      else if (r.x.kind === 'advance' && r.x.status === 'paid' && !r.final && !r.d.historical) out.push({ order: 2, text: `<strong>${who}</strong> hat die Anzahlung ${h(r.x.number)} bezahlt. Die Schlussrechnung fehlt noch.`, actions: btn('finaldraft', 'Schlussrechnung vorbereiten') });
    }
    return out.filter(t => t.actions).sort((a, b) => a.order - b.order);
  }

  function render() {
    const openSum = rows.reduce((s, r) => s + r.remaining, 0), openCount = rows.filter(r => r.remaining > 0).length;
    const overdue = rows.filter(r => r.overdue), overdueSum = overdue.reduce((s, r) => s + r.remaining, 0);
    const received = rows.filter(r => r.issued && r.x.kind !== 'cancellation').reduce((s, r) => s + (r.x.direct_paid ?? r.x.paid_amount ?? 0), 0);
    const counts = { all: rows.length, draft: 0, open: 0, paid: 0, cancelled: 0 };
    rows.forEach(r => counts[r.group]++);
    const tabs = [['all', 'Alle'], ['draft', 'Entwürfe'], ['open', 'Offen'], ['paid', 'Bezahlt'], ['cancelled', 'Storniert']].filter(([k]) => k === 'all' || k === filter || counts[k]);
    const q = query.trim().toLowerCase();
    const shown = rows.filter(r => (filter === 'all' || r.group === filter) && (!q || (r.d.customer || '').toLowerCase().includes(q) || (r.x.number || '').toLowerCase().includes(q)));
    const todo = todos();

    root.innerHTML = `
      <div class="il-summary">
        <div><span>Noch offen</span><strong>${eur(openSum)}</strong><small>${openCount === 1 ? '1 Rechnung' : openCount + ' Rechnungen'}</small></div>
        <div class="${overdueSum ? 'il-warn' : ''}"><span>Überfällig</span><strong>${eur(overdueSum)}</strong><small>${overdue.length ? (overdue.length === 1 ? '1 Rechnung' : overdue.length + ' Rechnungen') : 'Nichts überfällig'}</small></div>
        <div><span>Erhalten ${h(year())}</span><strong>${eur(received)}</strong><small>Zahlungseingänge auf Rechnungen</small></div>
      </div>
      ${todo.length ? `<section class="il-todo" aria-labelledby="il-todo-h"><h3 id="il-todo-h">Zu erledigen</h3>${todo.map(t => `<div class="il-todoitem"><p>${t.text}</p><div class="il-todoactions">${t.actions}</div></div>`).join('')}</section>` : ''}
      <div class="il-toolbar">
        <div class="il-tabs" role="group" aria-label="Rechnungen filtern">${tabs.map(([k, l]) => `<button type="button" data-il-filter="${k}" aria-pressed="${filter === k}">${l} <span>${counts[k]}</span></button>`).join('')}</div>
        <label class="il-search"><span class="il-sr">Rechnungen durchsuchen</span><input type="search" placeholder="Kunde oder Nummer suchen" value="${h(query)}" data-il-search></label>
      </div>
      <div class="il-tablewrap" tabindex="0" aria-label="Rechnungen">
        <table class="il-table">
          <thead><tr><th>Nummer</th><th>Kunde</th><th>Art</th><th>Datum</th><th class="il-num">Betrag</th><th class="il-num">Offen</th><th>Status</th><th><span class="il-sr">Aktionen</span></th></tr></thead>
          <tbody>${shown.length ? shown.map(r => {
            const id = h(r.x.id), menuOpen = openMenu === r.x.id;
            const menu = r.els.filter(el => el !== r.primary);
            menu.sort((a, b) => danger.includes(actionKey(a)) - danger.includes(actionKey(b)));
            return `<tr class="il-row il-${r.status}">
              <td class="il-nr">${r.issued ? h(r.x.number) : '<em>Entwurf</em>'}</td>
              <td><strong>${h(r.d.customer)}</strong>${r.sub ? `<small>${h(r.sub)}</small>` : ''}</td>
              <td>${kinds[r.x.kind] || 'Rechnung'}</td>
              <td>${de(r.d.date)}</td>
              <td class="il-num">${eur(r.x.total)}</td>
              <td class="il-num${r.remaining ? ' il-due' : ' il-muted'}">${r.issued && r.remaining ? eur(r.remaining) : '–'}</td>
              <td><span class="il-chip il-chip-${r.status}">${r.statusText}</span></td>
              <td class="il-actions">${r.primary ? `<button type="button" class="btn small" data-il-id="${id}" data-il-act="${actionKey(r.primary)}">${primaryLabel[actionKey(r.primary)] || h(r.primary.textContent)}</button>` : ''}${menu.length ? `<button type="button" class="il-more" aria-label="Weitere Aktionen für ${h(r.x.number || 'Entwurf ' + r.d.customer)}" aria-expanded="${menuOpen}" data-il-menu="${id}"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg></button>${menuOpen ? `<div class="il-menu" role="menu">${menu.map((el, i) => `<button type="button" role="menuitem" class="${danger.includes(actionKey(el)) ? 'il-danger' : ''}" data-il-id="${id}" data-il-idx="${r.els.indexOf(el)}">${h(relabel[el.textContent.trim()] || el.textContent.trim())}</button>`).join('')}</div>` : ''}` : ''}</td>
            </tr>`;
          }).join('') : `<tr><td colspan="8" class="il-empty">${rows.length ? 'Keine Rechnung passt zu Filter oder Suche.' : 'Noch keine Rechnungen in diesem Jahr. Lege mit „Neue Rechnung“ die erste an.'}</td></tr>`}</tbody>
        </table>
      </div>`;
    if (openMenu) root.querySelector('.il-menu button')?.focus();
  }

  const refresh = () => { if (!invoiceLoaded) { root.innerHTML = '<p class="il-loading">Rechnungen werden geladen …</p>'; return; } rows = collect(); render(); };
  new MutationObserver(refresh).observe(list, { childList: true });
  refresh();

  root.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.ilFilter) { filter = t.dataset.ilFilter; openMenu = null; render(); return; }
    if (t.dataset.ilMenu) { openMenu = openMenu === t.dataset.ilMenu ? null : t.dataset.ilMenu; render(); return; }
    const r = rows.find(row => row.x.id === t.dataset.ilId);
    if (!r) return;
    const target = t.dataset.ilIdx !== undefined ? r.els[+t.dataset.ilIdx] : r.els.find(el => actionKey(el) === t.dataset.ilAct);
    openMenu = null; render();
    target?.click();
  });
  root.addEventListener('input', e => { if (e.target.dataset.ilSearch !== undefined) { query = e.target.value; const pos = e.target.selectionStart; render(); const s = root.querySelector('[data-il-search]'); s.focus(); s.setSelectionRange(pos, pos); } });
  document.addEventListener('click', e => { if (openMenu && !e.target.closest('.il-menu, [data-il-menu]')) { openMenu = null; render(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openMenu) { const id = openMenu; openMenu = null; render(); root.querySelector(`[data-il-menu="${CSS.escape(id)}"]`)?.focus(); } });
})();
