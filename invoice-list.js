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

  const ICON = {
    doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8m-8 4h5"/>',
    alert: '<path d="M12 9v4m0 4h.01M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    pen: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    flag: '<path d="M4 22V4m0 0h13l-2 4 2 4H4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'
  };
  const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const minus = c => '− ' + eur(Math.abs(c));
  let animate = true, openView = null;

  function todos() {
    const out = [], now = today();
    for (const r of rows) {
      const who = h(r.d.customer), kind = kinds[r.x.kind] || 'Rechnung';
      const btn = (key, label, quiet) => { const el = r.els.find(e => e.dataset[key] !== undefined); return el ? `<button type="button" class="ko-btn ko-btn--${quiet ? 'ghost' : 'secondary'} ko-btn--sm" data-il-id="${h(r.x.id)}" data-il-act="${key}">${label}</button>` : ''; };
      if (!r.issued) out.push({ order: 1, icon: 'pen', tone: 'warn', text: `<strong>${who}</strong>: ${kind} über ${eur(r.x.total)} ist noch ein Entwurf.`, sub: r.d.sourceContractId ? `Aus dem Vertrag ${h(r.d.sourceContractNumber || '')}. Bitte den Shootingtag (${de(r.d.serviceDate)}) prüfen.` : '', actions: btn('issue', 'Ausstellen') + btn('invedit', 'Bearbeiten', true) });
      else if (r.overdue) out.push({ order: 0, icon: 'alert', tone: 'bad', text: `<strong>${who}</strong> schuldet noch ${eur(r.remaining)} aus <span class="ko-mono">${h(r.x.number)}</span>.`, sub: `Seit ${days(r.d.dueDate, now)} Tagen überfällig, fällig war der ${de(r.d.dueDate)}.`, actions: btn('pay', 'Zahlung erfassen') + btn('delivery', 'Erneut senden', true) });
      else if (r.x.kind === 'advance' && r.x.status === 'paid' && !r.final && !r.d.historical) out.push({ order: 2, icon: 'flag', tone: '', text: `<strong>${who}</strong> hat die Anzahlung <span class="ko-mono">${h(r.x.number)}</span> bezahlt.`, sub: 'Die Schlussrechnung fehlt noch.', actions: btn('finaldraft', 'Schlussrechnung vorbereiten') });
    }
    return out.filter(t => t.actions).sort((a, b) => a.order - b.order);
  }

  const badgeClass = { draft: 'draft', open: 'open', partial: 'partial', paid: 'paid', cancelled: 'cancelled', overdue: 'overdue' };
  function badge(r) {
    const text = r.status === 'overdue' ? `Überfällig · ${days(r.d.dueDate, today())} Tage` : r.statusText;
    return `<span class="ko-badge ko-badge--${badgeClass[r.status] || 'draft'}">${text}</span>`;
  }
  function amount(r) {
    if (r.x.kind === 'cancellation' || r.x.total < 0) return { cls: 'num--neg', text: minus(r.x.total) };
    if (r.issued && r.status === 'paid') return { cls: 'num--pos', text: '+ ' + eur(r.x.total) };
    return { cls: '', text: eur(r.x.total) };
  }
  function meta(r) {
    const parts = [];
    if (r.sub) parts.push(h(r.sub));
    if (r.issued && r.remaining > 0 && r.d.dueDate) parts.push(`fällig ${de(r.d.dueDate)}`);
    return parts.join(' · ');
  }
  function actions(r, view) {
    const id = h(r.x.id), menuOpen = openMenu === r.x.id && openView === view;
    const menu = r.els.filter(el => el !== r.primary);
    menu.sort((a, b) => danger.includes(actionKey(a)) - danger.includes(actionKey(b)));
    const strong = false;
    return `${r.primary ? `<button type="button" class="ko-btn ko-btn--${strong ? 'primary' : 'secondary'} ko-btn--sm" data-il-id="${id}" data-il-act="${actionKey(r.primary)}">${primaryLabel[actionKey(r.primary)] || h(r.primary.textContent)}</button>` : ''}${menu.length ? `<span class="iv2-morewrap"><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm ko-btn--icon iv2-more" aria-label="Weitere Aktionen für ${h(r.x.number || 'Entwurf ' + r.d.customer)}" aria-haspopup="menu" aria-expanded="${menuOpen}" data-il-menu="${id}" data-il-view="${view}">${svg('more')}</button>${menuOpen ? `<div class="il-menu iv2-menu" role="menu">${menu.map(el => `<button type="button" role="menuitem" class="${danger.includes(actionKey(el)) ? 'il-danger' : ''}" data-il-id="${id}" data-il-idx="${r.els.indexOf(el)}">${h(relabel[el.textContent.trim()] || el.textContent.trim())}</button>`).join('')}</div>` : ''}</span>` : ''}`;
  }

  function render() {
    const openSum = rows.reduce((s, r) => s + r.remaining, 0), openCount = rows.filter(r => r.remaining > 0).length;
    const overdue = rows.filter(r => r.overdue), overdueSum = overdue.reduce((s, r) => s + r.remaining, 0);
    const received = rows.filter(r => r.issued && r.x.kind !== 'cancellation').reduce((s, r) => s + (r.x.direct_paid ?? r.x.paid_amount ?? 0), 0);
    const billed = rows.filter(r => r.issued && r.group !== 'cancelled' && r.x.kind !== 'cancellation').reduce((s, r) => s + Math.max(0, r.x.total || 0), 0);
    const counts = { all: rows.length, draft: 0, open: 0, paid: 0, cancelled: 0 };
    rows.forEach(r => counts[r.group]++);
    const tabs = [['all', 'Alle'], ['draft', 'Entwürfe'], ['open', 'Offen'], ['paid', 'Bezahlt'], ['cancelled', 'Storniert']].filter(([k]) => k === 'all' || k === filter || counts[k]);
    const q = query.trim().toLowerCase();
    const shown = rows.filter(r => (filter === 'all' || r.group === filter) && (!q || (r.d.customer || '').toLowerCase().includes(q) || (r.x.number || '').toLowerCase().includes(q)));
    const todo = todos();
    const pct = billed ? Math.min(100, Math.round(received / billed * 100)) : 0;
    const n = c => c === 1 ? '1 Rechnung' : c + ' Rechnungen';
    const delay = i => animate ? ` style="animation-delay:${Math.min(i, 12) * 40}ms"` : '';
    const kindTag = r => r.x.kind !== 'standard' && kinds[r.x.kind] ? ` <span class="ko-tag">${kinds[r.x.kind]}</span>` : '';
    const histTag = r => r.d.historical ? ' <span class="ko-badge ko-badge--backfilled">Nachgetragen</span>' : '';

    root.innerHTML = `
      <div class="iv2-kpis">
        <div class="ko-kpi"${animate ? ' style="animation-delay:0ms"' : ''}><span class="ko-label">Noch offen</span><span class="ko-kpi__value num${openSum ? ' iv2-warn' : ''}">${eur(openSum)}</span><div class="ko-kpi__foot">${openCount ? n(openCount) + ' warten auf Zahlung' : 'Alles bezahlt'}</div></div>
        <div class="ko-kpi"${animate ? ' style="animation-delay:80ms"' : ''}><span class="ko-label">Überfällig</span><span class="ko-kpi__value num${overdueSum ? ' iv2-neg' : ''}">${eur(overdueSum)}</span><div class="ko-kpi__foot">${overdue.length ? n(overdue.length) + ' über dem Zahlungsziel' : 'Nichts überfällig'}</div></div>
        <div class="ko-kpi"${animate ? ' style="animation-delay:160ms"' : ''}><span class="ko-label">Erhalten ${h(year())}</span><span class="ko-kpi__value num${received ? ' iv2-pos' : ''}">${eur(received)}</span><div class="ko-kpi__foot">${billed ? `${pct} % von ${eur(billed)} berechnet` : 'Noch nichts berechnet'}</div>${billed ? `<div class="ko-progress iv2-progress" role="img" aria-label="${pct} Prozent erhalten"><span style="width:${pct}%"></span></div>` : ''}</div>
      </div>
      ${todo.length ? `<section class="ko-card iv2-todo" aria-labelledby="il-todo-h"><div class="ko-group-head"><h3 id="il-todo-h">Zu erledigen <span class="ko-count">${todo.length}</span></h3></div><ul class="ko-todo">${todo.map((t, i) => `<li${delay(i)}><span class="ko-todo__icon${t.tone ? ' ko-todo__icon--' + t.tone : ''}">${svg(t.icon)}</span><span class="ko-todo__text">${t.text}${t.sub ? `<small>${t.sub}</small>` : ''}</span><div class="iv2-todoacts">${t.actions}</div></li>`).join('')}</ul></section>` : ''}
      <div class="ko-table-wrap iv2-wrap">
        <div class="ko-toolbar">
          <div class="ko-segment iv2-seg" role="group" aria-label="Rechnungen filtern">${tabs.map(([k, l]) => `<button type="button" data-il-filter="${k}" aria-pressed="${filter === k}">${l} <span class="ko-count">${counts[k]}</span></button>`).join('')}</div>
          <span class="iv2-spacer"></span>
          <label class="ko-search iv2-search">${svg('search')}<input type="search" placeholder="Kunde oder Nummer" aria-label="Rechnungen durchsuchen" value="${h(query)}" data-il-search></label>
        </div>
        ${shown.length ? `<table class="ko-table iv2-table">
          <thead><tr><th>Nr.</th><th>Kunde / Zweck</th><th>Datum</th><th>Status</th><th class="is-num">Betrag</th><th><span class="il-sr">Aktionen</span></th></tr></thead>
          <tbody>${shown.map((r, i) => { const a = amount(r), m = meta(r); return `<tr class="il-row"${delay(i)}>
              <td class="ko-mono iv2-nr">${r.issued ? h(r.x.number) : '<span class="ko-subtle">Entwurf</span>'}</td>
              <td><div class="ko-table__title">${h(r.d.customer)}</div>${m ? `<div class="ko-table__meta">${m}</div>` : ''}</td>
              <td class="num">${de(r.d.date)}</td>
              <td><span class="iv2-badges">${badge(r)}${kindTag(r)}${histTag(r)}</span></td>
              <td class="is-num"><span class="ko-amount num ${a.cls}">${a.text}</span>${r.issued && r.remaining > 0 && r.remaining !== r.x.total ? `<div class="ko-table__meta">noch ${eur(r.remaining)} offen</div>` : ''}</td>
              <td class="iv2-acts">${actions(r, 't')}</td>
            </tr>`; }).join('')}</tbody>
        </table>
        <ul class="ko-list iv2-list">${shown.map((r, i) => { const a = amount(r); return `<li${delay(i)}>
            <span class="ko-list__icon${r.overdue ? ' iv2-ic-bad' : !r.issued ? ' iv2-ic-warn' : ''}">${svg(r.overdue ? 'alert' : !r.issued ? 'pen' : 'doc')}</span>
            <div class="iv2-mid"><div class="ko-table__title">${h(r.d.customer)}</div><div class="ko-table__meta">${r.issued ? `<span class="ko-mono">${h(r.x.number)}</span> · ` : ''}${r.issued && r.remaining > 0 && r.d.dueDate ? 'fällig ' + de(r.d.dueDate) : de(r.d.date)}${r.x.kind !== 'standard' && kinds[r.x.kind] ? ' · ' + kinds[r.x.kind] : ''}</div>${r.sub ? `<div class="ko-table__meta">${h(r.sub)}</div>` : ''}</div>
            <div class="ko-list__right"><span class="num ${a.cls} iv2-lamt">${a.text}</span>${badge(r)}</div>
            <div class="iv2-lacts">${actions(r, 'l')}</div>
          </li>`; }).join('')}</ul>` : `<div class="ko-empty"><span class="ko-empty__mark">${svg('doc')}</span><strong>${rows.length ? 'Nichts gefunden' : 'Noch keine Rechnungen'}</strong>${rows.length ? 'Keine Rechnung passt zu Filter oder Suche.' : `In ${h(year())} gibt es noch keine Rechnung. Lege mit „Neue Rechnung“ die erste an.`}</div>`}
      </div>`;
    animate = false;
    if (openMenu) root.querySelector('.il-menu button')?.focus();
  }

  const refresh = () => { if (!invoiceLoaded) { root.innerHTML = '<p class="il-loading ko-subtle">Rechnungen werden geladen …</p>'; return; } const first = !rows.length; rows = collect(); if (first) animate = true; render(); };
  new MutationObserver(refresh).observe(list, { childList: true });
  refresh();

  root.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.ilFilter) { filter = t.dataset.ilFilter; openMenu = null; render(); return; }
    if (t.dataset.ilMenu) { const same = openMenu === t.dataset.ilMenu && openView === t.dataset.ilView; openMenu = same ? null : t.dataset.ilMenu; openView = same ? null : t.dataset.ilView; render(); return; }
    const r = rows.find(row => row.x.id === t.dataset.ilId);
    if (!r) return;
    const target = t.dataset.ilIdx !== undefined ? r.els[+t.dataset.ilIdx] : r.els.find(el => actionKey(el) === t.dataset.ilAct);
    openMenu = null; render();
    target?.click();
  });
  root.addEventListener('input', e => { if (e.target.dataset.ilSearch !== undefined) { query = e.target.value; const pos = e.target.selectionStart; render(); const s = root.querySelector('[data-il-search]'); s.focus(); s.setSelectionRange(pos, pos); } });
  document.addEventListener('click', e => { if (openMenu && !e.target.closest('.il-menu, [data-il-menu]')) { openMenu = null; render(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openMenu) { const id = openMenu; openMenu = null; render(); root.querySelector(`[data-il-menu="${CSS.escape(id)}"][data-il-view="${openView || 't'}"]`)?.focus(); openView = null; } });
})();
