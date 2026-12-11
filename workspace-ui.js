// Ruhigere Struktur für Seitenleiste, Seitenköpfe und Übersicht.
// Ordnet nur vorhandene Elemente neu und ergänzt Hinweise aus bereits geladenen Daten.
// Nichts wird entfernt, was eine Funktion auslöst. In allen Umgebungen aktiv.
// Selten gebrauchte Bereiche (Stripe, Ablage, Online-Abrechnung, Anleitung) liegen in den Einstellungen.
(() => {
  document.body.classList.add('ws-on');
  const $ = s => document.querySelector(s);
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const de = iso => iso ? iso.split('-').reverse().join('.') : '';
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const go = page => document.querySelector(`aside nav.nav [data-page="${page}"]`)?.click();

  // Seitenleiste: drei Gruppen, getrennt durch Linien, ohne Überschriften. Mobil dieselbe Reihenfolge.
  const nav = $('aside nav.nav'), mobile = $('.navmobile');
  const groups = [
    ['overview', 'invoices', 'entries', 'receipts'],
    ['report', 'month', 'taxes', '*']
  ];
  // Diese Bereiche sind über die Einstellungen erreichbar und bleiben nur unsichtbar im DOM.
  const tucked = new Set(['guide', 'online-billing', 'history', 'assets']);
  let arranging = false;
  const arrange = () => {
    if (arranging) return; arranging = true;
    const known = new Set(groups.flat());
    if (nav) {
      const buttons = [...nav.querySelectorAll(':scope > button')];
      const used = new Set(), seps = [...nav.querySelectorAll(':scope > .ws-sep')], wanted = [];
      groups.forEach((group, i) => {
        if (i) { let sep = seps.shift(); if (!sep) { sep = document.createElement('div'); sep.className = 'ws-sep'; sep.setAttribute('aria-hidden', 'true'); } wanted.push(sep); }
        for (const key of group) {
          const picks = key === '*' ? buttons.filter(b => !known.has(b.dataset.page) && !tucked.has(b.dataset.page)) : buttons.filter(b => b.dataset.page === key);
          picks.forEach(b => { if (!used.has(b)) { used.add(b); wanted.push(b); } });
        }
      });
      buttons.filter(b => !used.has(b)).forEach(b => { b.classList.add('ws-tucked'); wanted.push(b); });
      seps.forEach(s => s.remove());
      const current = [...nav.children];
      if (wanted.some((el, i) => el !== current[i])) wanted.forEach(el => nav.append(el));
    }
    if (mobile) {
      const buttons = [...mobile.querySelectorAll(':scope > button')];
      const order = groups.flat().filter(k => k !== '*');
      const rank = b => b.dataset.page === 'settings' ? 1000 : tucked.has(b.dataset.page) ? 2000 : order.includes(b.dataset.page) ? order.indexOf(b.dataset.page) : 500;
      buttons.forEach(b => b.classList.toggle('ws-tucked', tucked.has(b.dataset.page)));
      const sorted = [...buttons].sort((a, b) => rank(a) - rank(b));
      if (sorted.some((b, i) => b !== buttons[i])) sorted.forEach(b => mobile.append(b));
    }
    arranging = false;
  };
  arrange();
  // Spätere Erweiterungen fügen eigene Knöpfe hinzu: dann neu ordnen.
  const watch = el => el && new MutationObserver(muts => { if (muts.some(m => [...m.addedNodes].some(n => n.tagName === 'BUTTON'))) arrange(); }).observe(el, { childList: true });
  watch(nav); watch(mobile);

  const badge = (page, text, warn) => {
    for (const btn of document.querySelectorAll(`aside nav.nav [data-page="${page}"], .navmobile [data-page="${page}"]`)) {
      let b = btn.querySelector('.ws-badge');
      if (!text) { b?.remove(); continue; }
      if (!b) { b = document.createElement('span'); b.className = 'ws-badge'; btn.append(b); }
      b.textContent = text; b.classList.toggle('ws-badge-warn', !!warn);
      b.setAttribute('aria-label', page === 'invoices' ? text + ' Rechnungen zu erledigen' : text + ' fehlende Belege');
    }
  };

  // Seitenköpfe: schlichter Seitenname statt Werbesatz.
  const crumb = $('#crumb'), title = $('#title');
  const plainTitle = () => { if (crumb && title && title.textContent !== crumb.textContent) title.textContent = crumb.textContent; };
  if (crumb) { new MutationObserver(plainTitle).observe(crumb, { childList: true, characterData: true, subtree: true }); plainTitle(); }
  if (title) new MutationObserver(plainTitle).observe(title, { childList: true, characterData: true, subtree: true });

  // Daten für Hinweise
  const invoiceTodos = () => {
    if (typeof invoiceRecords === 'undefined' || !invoiceLoaded) return null;
    const now = today(), out = [];
    for (const x of invoiceRecords) {
      const d = JSON.parse(x.data); if (d.draftDeletedAt || d.historical) continue;
      const cancelled = x.status === 'cancelled' || x.kind === 'cancellation';
      const remaining = x.number && !cancelled ? (x.remaining ?? x.total) : 0;
      if (!x.number) out.push({ order: 1, text: `<strong>${h(d.customer)}</strong>: Rechnungsentwurf über ${eur(x.total)} wartet aufs Ausstellen.` });
      else if (remaining > 0 && d.dueDate && d.dueDate < now) out.push({ order: 0, warn: true, text: `<strong>${h(d.customer)}</strong> schuldet noch ${eur(remaining)} aus ${h(x.number)}, fällig seit ${de(d.dueDate)}.` });
      else if (x.kind === 'advance' && x.status === 'paid' && typeof findFinalInvoice === 'function' && !findFinalInvoice(x)) out.push({ order: 2, text: `<strong>${h(d.customer)}</strong>: Anzahlung bezahlt, die Schlussrechnung fehlt noch.` });
    }
    return out.sort((a, b) => a.order - b.order);
  };
  const invoiceSums = () => {
    if (typeof invoiceRecords === 'undefined' || !invoiceLoaded) return null;
    const now = today(); let open = 0, overdue = 0, drafts = 0, openCount = 0;
    for (const x of invoiceRecords) {
      const d = JSON.parse(x.data); if (d.draftDeletedAt) continue;
      if (!x.number) { drafts++; continue; }
      if (x.status === 'cancelled' || x.kind === 'cancellation') continue;
      const r = x.remaining ?? x.total; if (r > 0) { open += r; openCount++; if (d.dueDate && d.dueDate < now) overdue += r; }
    }
    return { open, overdue, drafts, openCount };
  };
  const missingReceipts = () => { const m = ($('#missingcount')?.textContent || '').match(/^(\d+)/); return m ? +m[1] : 0; };

  // Übersicht: "Zu erledigen" und eine Rechnungskarte statt Werbekarte.
  const overview = $('#overview');
  const todo = document.createElement('section'); todo.className = 'panel ws-todo'; todo.setAttribute('aria-labelledby', 'ws-todo-h');
  const cards = overview?.querySelector('.cards'); if (cards) cards.after(todo);
  const grid = overview?.querySelector('.grid');
  const invoiceCard = document.createElement('article'); invoiceCard.className = 'panel ws-invoicecard';
  if (grid) grid.append(invoiceCard);

  const render = () => {
    const todos = invoiceTodos(), sums = invoiceSums(), missing = missingReceipts();
    const invoiceCount = todos ? todos.length : 0;
    badge('invoices', invoiceCount ? String(invoiceCount) : '', todos?.some(t => t.warn));
    badge('receipts', missing ? String(missing) : '');
    if (!overview) return;
    const items = (todos || []).slice(0, 4).map(t => `<li class="${t.warn ? 'ws-warn' : ''}"><p>${t.text}</p></li>`);
    const extra = todos && todos.length > 4 ? `<p class="ws-more">${todos.length - 4} weitere Rechnungen brauchen dich.</p>` : '';
    todo.innerHTML = `<div class="paneltitle"><h2 id="ws-todo-h">Zu erledigen</h2></div>` + (
      items.length || missing ? `<ul class="ws-list">${items.join('')}${missing ? `<li><p>${missing === 1 ? '1 Buchung hat' : missing + ' Buchungen haben'} noch keinen Beleg.</p></li>` : ''}</ul>${extra}<div class="ws-actions">${items.length ? '<button type="button" class="btn small primary" data-ws-go="invoices">Zu den Rechnungen</button>' : ''}${missing ? '<button type="button" class="btn small" data-ws-go="entries">Belege zuordnen</button>' : ''}</div>`
        : '<p class="ws-done">Alles erledigt. Keine offenen Entwürfe, keine überfälligen Rechnungen und keine fehlenden Belege.</p>');
    invoiceCard.innerHTML = sums ? `<h2>Rechnungen</h2>
      <dl class="ws-sums"><div><dt>Noch offen</dt><dd>${eur(sums.open)}</dd></div><div class="${sums.overdue ? 'ws-warn' : ''}"><dt>Davon überfällig</dt><dd>${eur(sums.overdue)}</dd></div><div><dt>Entwürfe</dt><dd>${sums.drafts}</dd></div></dl>
      <button type="button" class="btn" data-ws-go="invoices">Rechnungen öffnen</button><button type="button" class="ws-link" data-ws-go="report">Jahresübersicht ansehen</button>` : '<h2>Rechnungen</h2><p>Rechnungen werden geladen …</p>';
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-ws-go]'); if (b) go(b.dataset.wsGo); });
  const list = $('#invoicelist'); if (list) new MutationObserver(render).observe(list, { childList: true });
  const mc = $('#missingcount'); if (mc) new MutationObserver(render).observe(mc, { childList: true, characterData: true, subtree: true });
  render();
})();
