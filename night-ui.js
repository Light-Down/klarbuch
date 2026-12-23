// Kleine Bewegungen und der Hell/Dunkel-Umschalter. Ändert keine Daten und keine Abläufe.
(() => {
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.theme !== 'dark';

  // Geldbeträge zählen einmal hoch, wenn sie erscheinen oder sich ändern.
  const targets = '#overview .card .amount, .fin-strip strong, #tax-reserve strong, .il-summary strong, .il-summary b';
  const parse = text => { const m = text.match(/-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:,\d+)?/); if (!m) return null; return { value: Number(m[0].replace(/\./g, '').replace(',', '.')), raw: m[0], decimals: (m[0].split(',')[1] || '').length }; };
  const fmt = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const running = new WeakMap(), seen = new WeakMap();
  function countUp(el) {
    if (calm()) return;
    const node = [...el.childNodes].find(n => n.nodeType === 3 && /\d/.test(n.nodeValue)); if (!node) return;
    const text = node.nodeValue, n = parse(text);
    if (!n || !n.value || seen.get(el) === text) return;
    seen.set(el, text); cancelAnimationFrame(running.get(el));
    const start = performance.now(), dur = 650;
    const step = now => {
      const t = Math.min(1, (now - start) / dur), eased = 1 - Math.pow(1 - t, 3);
      node.nodeValue = t < 1 ? text.replace(n.raw, fmt(n.value * eased, n.decimals)) : text;
      if (t < 1) running.set(el, requestAnimationFrame(step));
    };
    node.nodeValue = text.replace(n.raw, fmt(0, n.decimals));
    running.set(el, requestAnimationFrame(step));
  }
  let queued = false;
  const scan = () => { queued = false; document.querySelectorAll(targets).forEach(el => { if (el.offsetParent !== null) countUp(el); else seen.delete(el); }); };
  const queue = () => { if (!queued) { queued = true; setTimeout(scan, 60); } };
  new MutationObserver(records => { if (records.some(r => r.type === 'attributes' || [...r.addedNodes].some(n => n.nodeType === 1))) queue(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-workspace'] });
  queue();


  // Handy: untere Leiste mit vier festen Bereichen und „Mehr“. Das Blatt listet die übrigen Bereiche
  // und löst beim Antippen den vorhandenen Menüpunkt aus.
  const bar = document.querySelector('.navmobile');
  if (bar) {
    const fixed = ['overview', 'bank', 'receipts', 'invoices']; // wie im Designsystem (Navigation)
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'kb-more'; more.setAttribute('aria-haspopup', 'dialog'); more.setAttribute('aria-expanded', 'false');
    more.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span class="kb-more-text">Mehr</span>';
    const sheet = document.createElement('dialog');
    sheet.className = 'kb-sheet'; sheet.setAttribute('aria-label', 'Weitere Bereiche'); sheet.tabIndex = -1;
    bar.append(more); document.body.append(sheet);
    const rest = () => [...bar.querySelectorAll(':scope > button[data-page]')].filter(b => !fixed.includes(b.dataset.page));
    const label = b => b.getAttribute('aria-label') || b.title || b.textContent.trim();
    const mark = () => more.classList.toggle('kb-current', rest().some(b => b.classList.contains('active')));
    more.addEventListener('click', () => {
      const items = rest();
      sheet.innerHTML = '<div class="kb-grip ko-sheet__grab" aria-hidden="true"></div><ul class="ko-sheet__list">' + items.map((b, i) => `<li><button type="button" data-i="${i}"${b.classList.contains('active') ? ' aria-current="page"' : ''}>${b.querySelector('svg')?.outerHTML || ''}<span></span><em class="ko-nav-item__count" hidden></em></button></li>`).join('') + '</ul><a class="btn kb-new" href="/neu/">Neue Ansicht</a>';
      sheet.querySelectorAll('button[data-i]').forEach(btn => { const src = items[Number(btn.dataset.i)]; btn.querySelector('span').textContent = label(src); const n = src.querySelector('.ws-badge:not(.hide)')?.textContent.trim(); if (n) { const c = btn.querySelector('em'); c.textContent = n; c.hidden = false; } btn.addEventListener('click', () => { sheet.close(); src.click(); }); });
      sheet.showModal(); sheet.focus(); more.setAttribute('aria-expanded', 'true');
    });
    sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
    sheet.addEventListener('close', () => { more.setAttribute('aria-expanded', 'false'); mark(); });
    new MutationObserver(mark).observe(bar, { subtree: true, attributes: true, attributeFilter: ['class'] });
    mark();
  }

  // Monatstabellen der Steuerseite: Spaltennamen an die Felder schreiben, damit sie am Handy als Karten lesbar sind.
  const taxPage = document.getElementById('taxes');
  if (taxPage) {
    const labelCells = () => {
      for (const table of taxPage.querySelectorAll('table.tax-months')) {
        const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
        for (const row of table.querySelectorAll('tbody tr')) [...row.cells].forEach((cell, i) => { if (cell.tagName === 'TD' && heads[i] && cell.dataset.label !== heads[i]) cell.dataset.label = heads[i]; });
      }
    };
    let queued = false;
    new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; labelCells(); }); }).observe(taxPage, { childList: true, subtree: true });
    labelCells();
  }

  // Einstellungen: Darstellung umschalten.
  const theme = window.klarbuchTheme;
  if (theme) {
    (window.klarbuchSettings ||= []).push({
      id: 'theme', group: 'general', order: 5, title: 'Darstellung',
      status: () => theme.get() === 'dark' ? 'Dunkel. Die helle Ansicht bleibt als Alternative erhalten.' : 'Hell.',
      action: theme.get() === 'dark' ? 'Hell anzeigen' : 'Dunkel anzeigen',
      open: () => { theme.set(theme.get() === 'dark' ? 'light' : 'dark'); location.reload(); }
    });
    window.klarbuchSettingsRender?.();
  }
})();
