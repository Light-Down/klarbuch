// Designsystem 2: Jahresübersicht als YearOverview (Kennzahlen, Monatsbalken, EÜR-Posten), lange Liste eingeklappt.
// Liest nur die vorhandenen Buchungen (rows()); Berechnung und Export bleiben in app.js.
(() => {
  const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  let animated = false;
  function decorate() {
    const report = document.querySelector('#report'), totals = document.querySelector('#totals');
    if (!report || !totals || typeof rows !== 'function') return;
    const r = rows().filter(x => x.classification !== 'private'), y = year(), now = new Date(), curY = now.getFullYear(), curM = now.getMonth();
    const income = r.filter(x => x.type === 'income').reduce((s, x) => s + x.amount, 0), expense = r.filter(x => x.type === 'expense').reduce((s, x) => s + x.amount, 0), profit = income - expense;
    const months = MONTHS.map((_, i) => ({ i: r.filter(x => x.type === 'income' && +x.date.slice(5, 7) === i + 1).reduce((s, x) => s + x.amount, 0), e: r.filter(x => x.type === 'expense' && +x.date.slice(5, 7) === i + 1).reduce((s, x) => s + x.amount, 0) }));
    const max = Math.max(1, ...months.flatMap(m => [m.i, m.e])), future = i => y > curY || (y === curY && i > curM);
    const best = months.reduce((b, m, i) => m.i > months[b].i ? i : b, 0);
    const bars = months.map((m, i) => `<div class="ko-bars__m"${y === curY && i === curM ? ' aria-current="true"' : ''} title="${MONTHS[i]}: ${money(m.i)} ein, ${money(m.e)} aus"><div class="ko-bars__pair">${future(i) ? '<span class="future" style="height:6%"></span><span class="future" style="height:6%"></span>' : `<span class="in" style="height:${(m.i / max * 100).toFixed(1)}%;animation-delay:${i * 50}ms${animated ? ';animation:none' : ''}"></span><span class="out" style="height:${(m.e / max * 100).toFixed(1)}%;animation-delay:${i * 50 + 25}ms${animated ? ';animation:none' : ''}"></span>`}</div><small>${MONTHS[i]}</small></div>`).join('');
    animated = !report.classList.contains('hide');
    let box = report.querySelector('#rp2-year');
    if (!box) { totals.insertAdjacentHTML('beforebegin', '<div id="rp2-year" class="rp2-year"></div>'); box = report.querySelector('#rp2-year'); }
    totals.hidden = true;
    const closed = y < curY;
    box.innerHTML = `<div class="rp2-head"><span class="ko-badge ${closed ? 'ko-badge--done' : 'ko-badge--draft'}">${closed ? 'Jahr vorbei' : 'Vorläufig'}</span></div>
      <div class="ko-facts"><div><span class="ko-label">Einnahmen</span><strong style="color:var(--positive)">${money(income)}</strong><small>${r.filter(x => x.type === 'income').length} Buchungen</small></div><div><span class="ko-label">Ausgaben</span><strong style="color:var(--negative)">${money(expense)}</strong><small>${r.filter(x => x.type === 'expense').length} Buchungen</small></div><div><span class="ko-label">Überschuss</span><strong style="color:var(--primary)">${money(profit)}</strong><small>${income ? Math.round(profit / income * 100) + ' % der Einnahmen' : 'noch keine Einnahmen'}</small></div></div>
      <div class="rp2-chart"><div class="ko-chart__legend"><span><i style="background:var(--positive)"></i>Einnahmen</span><span><i style="background:var(--negative)"></i>Ausgaben</span>${months[best].i ? `<span class="ko-subtle">Stärkster Monat: ${MONTHS[best]} (${money(months[best].i)})</span>` : ''}</div><div class="ko-bars" role="img" aria-label="Einnahmen und Ausgaben je Monat ${y}">${bars}</div></div>`;
    // Ausgaben nach Kategorie als Zeilen mit Balken
    const cats = {}; rows().filter(x => x.type === 'expense').forEach(x => cats[x.category] = (cats[x.category] || 0) + x.amount);
    const list = Object.entries(cats).sort((a, b) => b[1] - a[1]), top = Math.max(1, ...list.map(c => c[1])), sum = list.reduce((s, c) => s + c[1], 0) || 1;
    const catBox = report.querySelector('#categories');
    if (catBox) catBox.innerHTML = list.length ? `<ul class="ko-ledger rp2-cats">${list.map(([k, v]) => `<li><i></i><span>${esc(k)}<span class="ko-progress rp2-bar"><span style="width:${(v / top * 100).toFixed(1)}%"></span></span></span><span class="num">${money(v)} <small class="ko-subtle">${Math.round(v / sum * 100)} %</small></span></li>`).join('')}<li class="total"><i></i><span>Summe Ausgaben</span><span class="num">${money(sum)}</span></li></ul>` : '<div class="ko-empty"><p>Noch keine Ausgaben in diesem Jahr.</p></div>';
    // Die lange Buchungsliste eingeklappt
    const table = report.querySelector('#reporttable');
    if (table && !table.closest('details.rp2-all')) { table.insertAdjacentHTML('beforebegin', '<details class="ko-collapsed-group rp2-all"><summary></summary></details>'); table.previousElementSibling.append(table); }
    const sumEl = report.querySelector('details.rp2-all > summary');
    if (sumEl) sumEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="width:16px;height:16px"><path d="m6 9 6 6 6-6"/></svg>Alle Buchungen ${y} <span class="ko-count">${rows().length}</span>`;
  }
  const base = window.render;
  if (typeof base === 'function') { window.render = render = function (...a) { const out = base.apply(this, a); try { decorate(); } catch (e) { console.warn(e); } return out; }; }
  const nav = window.navigate;
  if (typeof nav === 'function') { window.navigate = navigate = function (p) { const out = nav.apply(this, arguments); if (p === 'report') { animated = false; try { decorate(); } catch {} } return out; }; }
  try { decorate(); } catch {}
})();
