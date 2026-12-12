// Finanzen: dritter Arbeitsbereich neben Buchhaltung und CRM.
// Zeigt, was im Monat ein- und ausgegangen ist, wohin es ging, was noch kommt, welche Abos laufen,
// und rechnet geplante Anschaffungen in eine Rücklage pro Monat um. Liest nur; gebucht wird hier nichts.
(() => {
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const eur0 = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round((c || 0) / 100));
  const de = iso => iso ? iso.split('-').reverse().join('.') : '';
  const monthName = (m, opt = { month: 'long', year: 'numeric' }) => new Date(m + '-15T12:00:00').toLocaleDateString('de-DE', opt);
  const shortMonth = iso => new Date(iso + 'T12:00:00').toLocaleDateString('de-DE', { month: 'short' }).replace('.', '');
  const get = month => api('local/finance' + (month ? '?month=' + encodeURIComponent(month) : ''));
  const post = (path, data) => api('local/finance' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) });
  const chevron = dir => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="${dir < 0 ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'}"/></svg>`;

  // Umschalter: „Finanzen“ neben Buchhaltung und CRM (Seitenleiste und mobile Leisten).
  const choice = '<button type="button" data-workspace-choice="finance" aria-pressed="false">Finanzen</button>';
  document.querySelectorAll('.crm-switch').forEach(s => { s.insertAdjacentHTML('beforeend', choice); s.classList.add('fin-three'); });
  const anchor = document.querySelector('#crm') || document.querySelector('main');
  if (!anchor) return;
  anchor.insertAdjacentHTML('afterend', `<main id="finance" hidden>
    <header class="topbar"><span class="breadcrumb">Finanzen <span style="padding:0 12px">/</span> <span id="fin-crumb">Überblick</span></span><span class="mobilebrand"><svg class="kb-signet" viewBox="0 0 120 120" aria-hidden="true"><path class="kb-leaf" d="M27 13C41 16 52 27 58 40 50 33 38 26.5 27 23Z"/><path class="kb-band" d="M62 40C70 28 82 20 96 14L96 24C84 27 72 33 62 40Z"/><path class="kb-page" d="M14 28.5 14 95.5C30 96.5 46 102.5 56 111L56 106.8C46 99.2 31.5 94 18.6 93.4L18.6 29.2Z"/><path class="kb-page" d="M22 26C34 28 48 34 58 44L58 104C48 96 36 91 22 90Z"/><path class="kb-page" d="M62 44C74 36 88 31 104 30L84 62 104 96C88 96 74 100 62 108Z"/><path class="kb-band" d="M62 78C70 71 77 66.5 84 62L86.4 66.1C79 70 71 74.5 62 84.5Z"/></svg>Klarbuch</span></header>
    <div class="crm-switch crm-switch-mobile fin-three" role="group" aria-label="Arbeitsbereich"><button type="button" data-workspace-choice="accounting" aria-pressed="false">Buchhaltung</button><button type="button" data-workspace-choice="crm" aria-pressed="false">CRM</button>${choice}</div>
    <div id="fin-root"></div>
    <dialog id="fin-dialog" aria-labelledby="fin-dialog-title"></dialog>
  </main>`);
  const main = document.querySelector('#finance'), root = main.querySelector('#fin-root'), dialog = main.querySelector('#fin-dialog');
  const TABS = { overview: 'Überblick', fixed: 'Abos & feste Zahlungen', plan: 'Planung', tx: 'Umsätze' };
  let data = null, tab = 'overview', month = null, busy = false, itemFilter = 'active', tx = { q: '', kind: 'all', category: '' }, error = '';

  document.addEventListener('click', e => {
    const c = e.target.closest('[data-workspace-choice]'); if (!c) return;
    const on = c.dataset.workspaceChoice === 'finance';
    document.body.dataset.workspace = c.dataset.workspaceChoice;
    main.hidden = !on;
    const crm = document.querySelector('#crm'); if (crm && on) crm.hidden = true;
    document.querySelectorAll('[data-workspace-choice]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.workspaceChoice === c.dataset.workspaceChoice)));
    if (on) load();
  });

  async function load(keep = false) {
    if (busy) return; busy = true;
    if (!data && !keep) root.innerHTML = '<p class="fin-empty">Wird geladen …</p>';
    try { data = await get(month); month = data.month; error = ''; } catch (e) { error = e.message; }
    busy = false; render(); shorten();
  }
  // Lange Buchungstexte: Haiku schreibt im Hintergrund eine kurze Zeile dazu (höchstens drei Runden je Seitenaufruf).
  let labelRounds = 0, labelBusy = false;
  async function shorten() {
    if (labelBusy || labelRounds >= 3 || !data?.labelsOpen) return; labelBusy = true; labelRounds++;
    try { const r = await post('/labels'); if (r.unavailable || r.busy) labelRounds = 3; else if (r.labelled) { labelBusy = false; return load(true); } } catch { labelRounds = 3; }
    labelBusy = false;
  }
  const act = async (fn) => { try { await fn(); error = ''; } catch (e) { error = e.message; } await load(true); };

  // ---------- Bausteine ----------
  const statusChip = i => i.status === 'active' ? (i.note === 'neu' ? '<span class="fin-chip new">Neu erkannt</span>' : i.note ? `<span class="fin-chip ask">${h(i.note)}</span>` : '') : i.status === 'candidate' ? '<span class="fin-chip ask">Abo?</span>' : i.status === 'lapsed' ? '<span class="fin-chip ask">Nicht mehr abgebucht</span>' : i.status === 'ended' ? `<span class="fin-chip off">Gekündigt${i.ended ? ' ' + de(i.ended) : ''}</span>` : `<span class="fin-chip off">${h(i.note || 'Einmalig')}</span>`;
  const group = i => i.status === 'active' ? 'active' : ['candidate', 'lapsed'].includes(i.status) ? 'ask' : 'off';

  function strip() {
    const s = data.summary, row = data.outlook.rows[0], prevName = monthName(s.previous.month, { month: 'long' }), name = monthName(data.month, { month: 'long' });
    let compare = '';
    if (s.previous.hasData && data.series.previous.length) {
      const idx = Math.min(data.series.current.length, data.series.previous.length) - 1, before = data.series.previous[idx], diff = s.spent - before;
      compare = data.isCurrent ? (Math.abs(diff) < 500 ? `etwa wie im ${prevName} zum gleichen Tag` : `${eur0(Math.abs(diff))} ${diff > 0 ? 'mehr' : 'weniger'} als im ${prevName} zum gleichen Tag`) : (Math.abs(s.spent - s.previous.spent) < 500 ? `etwa wie im ${prevName}` : `${eur0(Math.abs(s.spent - s.previous.spent))} ${s.spent > s.previous.spent ? 'mehr' : 'weniger'} als im ${prevName}`);
    }
    const cells = [
      `<div><span>Ausgegeben im ${h(name)}</span><strong>${eur(s.spent)}</strong><small>${h(compare || s.categories.length + ' Kategorien')}</small></div>`,
      `<div><span>Eingegangen</span><strong>${eur(s.income)}</strong><small>${data.isCurrent && s.restIn ? 'noch erwartet: ' + eur0(s.restIn) : s.incomeCategories.map(c => h(c.label)).slice(0, 2).join(', ') || 'noch nichts'}</small></div>`
    ];
    if (data.isCurrent) {
      const n = data.upcoming.filter(u => u.direction === 'out' && u.date.startsWith(data.month)).length;
      cells.push(`<div><span>Kommt noch bis Monatsende</span><strong>${eur(s.restOut)}</strong><small>${n} feste ${n === 1 ? 'Zahlung' : 'Zahlungen'}${row.everyday ? ', dazu rund ' + eur0(row.everyday) + ' Alltag' : ''}</small></div>`);
      cells.push(`<div class="fin-key"><span>Voraussichtlich frei</span><strong class="${row.free < 0 ? 'fin-neg' : ''}">${eur(row.free)}</strong><small>am Monatsende, nach festen Zahlungen${row.everyday ? ', Alltag' : ''}${row.reserve ? ' und ' + eur0(row.reserve) + ' Rücklage' : ''}${row.internal ? '. Umbuchungen (' + (row.internal > 0 ? '+' : '−') + eur0(Math.abs(row.internal)) + ') eingerechnet' : ''}</small></div>`);
    } else {
      cells.push(`<div><span>Feste Zahlungen pro Monat</span><strong>${eur(s.fixedPerMonth)}</strong><small>${s.fixedCount} laufende Posten (Stand heute)</small></div>`);
      cells.push(`<div class="fin-key"><span>Übrig geblieben</span><strong class="${s.income + s.internal - s.spent < 0 ? 'fin-neg' : ''}">${eur(s.income + s.internal - s.spent)}</strong><small>Eingänge minus Ausgaben${s.internal ? ', Umbuchungen eingerechnet' : ''}</small></div>`);
    }
    return `<section class="fin-strip" aria-label="Monat in Zahlen">${cells.join('')}</section>`;
  }

  const QA = {
    fehlt: [['cancel', 'Gekündigt'], ['wait', 'Kommt noch'], ['onetime', 'War einmalig']],
    neu: [['confirm', 'Ja, läuft weiter', true], ['onetime', 'Nein, einmalig']],
    preis: [['ok', 'Verstanden']], trotzdem: [['confirm', 'Läuft doch weiter'], ['ok', 'Ich kümmere mich']], kuendigung: [['ok', 'Verstanden']]
  };
  function questions(limit) {
    if (!data.questions.length) return '';
    const list = limit ? data.questions.slice(0, limit) : data.questions;
    return `<section class="fin-questions" aria-label="Fragen an dich">${list.map(q => {
      const mail = q.item_key.startsWith('mail:'), opts = mail && q.kind === 'neu' ? [['add', 'In die Vorschau nehmen', true], ['ok', 'Nein']] : QA[q.kind] || [['ok', 'Erledigt']];
      return `<article class="fin-q"><div><h3>${h(q.title)}</h3><p>${h(q.text)}</p></div><div>${opts.map(([a, label, primary]) => `<button type="button" class="btn small${primary ? ' primary' : ''}" data-fin-q="${h(q.id)}" data-item="${h(q.item || '')}" data-answer="${a}">${label}</button>`).join('')}</div></article>`;
    }).join('')}${limit && data.questions.length > limit ? `<button type="button" class="fin-link" data-fin-tab="fixed">Alle ${data.questions.length} Fragen ansehen</button>` : ''}</section>`;
  }

  // Verlaufslinie: Ausgaben aufaddiert, dieser Monat gegen den Vormonat, gestrichelt die Hochrechnung bis Monatsende.
  function chart() {
    const s = data.series, cur = s.current, prev = s.previous, row = data.outlook.rows[0];
    const proj = data.isCurrent && cur.length < s.days ? (cur.at(-1) || 0) + data.summary.restOut + (row.everyday || 0) : null;
    const max = Math.max(1, ...cur, ...prev, proj || 0), step = [2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000, 1000000].find(x => max / x <= 4.5) || 2000000, top = Math.ceil(max / step) * step;
    const curName = monthName(data.month, { month: 'long' }), prevName = monthName(data.summary.previous.month, { month: 'long' });
    const legend = `<ul class="fin-legend"><li><i></i>${h(curName)}</li>${prev.length ? `<li class="prev"><i></i>${h(prevName)}</li>` : ''}${proj !== null ? '<li class="proj"><i></i>Hochrechnung bis Monatsende</li>' : ''}</ul>`;
    return `<section class="fin-panel"><header><h2>Ausgaben im Monatsverlauf</h2><p>aufaddiert, in Euro</p></header>${legend}<div class="fin-chart" id="fin-chart" data-top="${top}" data-step="${step}" data-proj="${proj ?? ''}" role="img" aria-label="Ausgaben im ${h(curName)} aufaddiert: ${h(eur(cur.at(-1) || 0))}${prev.length ? ', im ' + h(prevName) + ' insgesamt ' + h(eur(prev.at(-1))) : ''}"></div></section>`;
  }
  function drawChart() {
    const el = main.querySelector('#fin-chart'); if (!el || !data) return;
    const s = data.series, cur = s.current, prev = s.previous, top = Number(el.dataset.top), step = Number(el.dataset.step), proj = el.dataset.proj === '' ? null : Number(el.dataset.proj);
    const W = Math.max(320, el.clientWidth), H = Math.round(Math.min(300, Math.max(210, W * 0.42))), L = 8, R = 74, T = 12, B = 26, iw = W - L - R, ih = H - T - B;
    const days = Math.max(s.days, prev.length), x = d => L + (days === 1 ? 0 : (d - 1) / (days - 1) * iw), y = v => T + ih - v / top * ih;
    const path = arr => arr.map((v, i) => (i ? 'L' : 'M') + x(i + 1).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
    let g = '';
    for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${L + iw}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? '#e9e8df' : '#cfcec1'}" stroke-width="1"/><text x="${W}" y="${y(v) + 4}" text-anchor="end">${h(eur0(v))}</text>`;
    for (const d of [1, 5, 10, 15, 20, 25, s.days]) if (d <= days) g += `<text x="${x(d)}" y="${H - 6}" text-anchor="${d === 1 ? 'start' : d === s.days ? 'end' : 'middle'}">${d}.</text>`;
    if (prev.length) g += `<path d="${path(prev)}" fill="none" stroke="#8a8b7d" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (proj !== null && cur.length) g += `<path d="M${x(cur.length)} ${y(cur.at(-1))}L${x(s.days)} ${y(proj)}" fill="none" stroke="#315b48" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/><circle cx="${x(s.days)}" cy="${y(proj)}" r="4" fill="#fffef9" stroke="#315b48" stroke-width="2"/>`;
    if (cur.length) {
      g += `<path d="${path(cur)}" fill="none" stroke="#315b48" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(cur.length)}" cy="${y(cur.at(-1))}" r="5" fill="#315b48" stroke="#fffef9" stroke-width="2"/>`;
      const lx = x(cur.length);
      // Endwert links oberhalb des Punkts, damit er weder die Hochrechnung noch die Linie selbst verdeckt.
      const left = lx > L + 70;
      g += `<text class="fin-end" x="${left ? lx - 8 : lx + 10}" y="${Math.max(T + 12, y(cur.at(-1)) - 12)}" text-anchor="${left ? 'end' : 'start'}" paint-order="stroke" stroke="#fffef9" stroke-width="4" stroke-linejoin="round">${h(eur0(cur.at(-1)))}</text>`;
    }
    g += `<line id="fin-cross" x1="0" x2="0" y1="${T}" y2="${T + ih}" stroke="#68685e" stroke-width="1" visibility="hidden"/><rect x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent" id="fin-hit"/>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${g}</svg><div class="fin-tip" hidden></div>`;
    const tip = el.querySelector('.fin-tip'), cross = el.querySelector('#fin-cross'), hit = el.querySelector('#fin-hit');
    const curName = monthName(data.month, { month: 'short' }), prevName = monthName(data.summary.previous.month, { month: 'short' });
    const move = ev => {
      const box = el.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left;
      const d = Math.min(days, Math.max(1, Math.round((px - L) / iw * (days - 1)) + 1));
      cross.setAttribute('x1', x(d)); cross.setAttribute('x2', x(d)); cross.setAttribute('visibility', 'visible');
      const rows = [];
      if (cur[d - 1] !== undefined) rows.push(`<span>${h(curName)}<b style="display:inline;margin:0">${h(eur(cur[d - 1]))}</b></span>`);
      if (prev[d - 1] !== undefined) rows.push(`<span>${h(prevName)}<b style="display:inline;margin:0">${h(eur(prev[d - 1]))}</b></span>`);
      tip.innerHTML = `<b>bis zum ${d}.</b>${rows.join('') || '<span>noch keine Umsätze</span>'}`; tip.hidden = false;
      const tw = tip.offsetWidth; tip.style.left = Math.min(W - tw, Math.max(0, x(d) + (x(d) > W / 2 ? -tw - 12 : 12))) + 'px'; tip.style.top = T + 'px';
    };
    hit.addEventListener('mousemove', move); hit.addEventListener('touchstart', move, { passive: true }); hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }

  function nextPanel() {
    const end = data.upcoming.filter(u => u.date <= addDays(data.today, 30)), list = end.slice(0, 9);
    const rows = list.map(u => `<li><time datetime="${h(u.date)}"><b>${Number(u.date.slice(8, 10))}</b>${h(shortMonth(u.date))}</time><span>${h(u.name)}<small>${u.due ? 'erwartet seit ' + h(de(u.due)) : h(u.direction === 'in' ? 'Eingang' : (data.categories.find(c => c.id === u.category)?.label || ''))}</small></span><strong class="${u.direction === 'in' ? 'fin-in' : ''}">${u.direction === 'in' ? '+' : '−'}${h(eur(u.amount))}</strong></li>`).join('');
    const out = end.filter(u => u.direction === 'out').reduce((n, u) => n + u.amount, 0);
    return `<section class="fin-panel"><header><h2>Kommt als Nächstes</h2><p>30 Tage: ${h(eur0(out))} Abbuchungen</p></header>${rows ? `<ul class="fin-next">${rows}</ul>` : '<p class="fin-empty">In den nächsten 30 Tagen steht nichts Festes an.</p>'}${end.length > list.length ? `<p class="fin-note"><button type="button" class="fin-link" data-fin-tab="fixed">und ${end.length - list.length} weitere</button></p>` : ''}</section>`;
  }
  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

  function categoriesPanel() {
    const cats = data.summary.categories, max = Math.max(1, ...cats.map(c => c.amount)), total = data.summary.spent || 1;
    const rows = cats.map(c => `<button type="button" class="fin-bar" data-fin-cat="${h(c.id)}" title="${c.count} ${c.count === 1 ? 'Umsatz' : 'Umsätze'} ansehen"><span>${h(c.label)}</span><span class="track"><i style="width:${(c.amount / max * 100).toFixed(1)}%"></i></span><b>${h(eur(c.amount))}<small>${Math.round(c.amount / total * 100)} %</small></b></button>`).join('');
    const extra = [];
    if (data.summary.internal) extra.push('Umbuchungen innerhalb des Kontos (netto ' + eur(data.summary.internal) + ')');
    if (data.summary.reversed) extra.push(data.summary.reversed + (data.summary.reversed === 1 ? ' zurückgegebene Lastschrift' : ' zurückgegebene Lastschriften'));
    return `<section class="fin-panel"><header><h2>Wohin das Geld ging</h2><p>${h(monthName(data.month))}</p></header>${rows ? `<div class="fin-bars">${rows}</div>` : '<p class="fin-empty">In diesem Monat gibt es noch keine Ausgaben.</p>'}${extra.length ? `<p class="fin-note">Nicht mitgezählt: ${h(extra.join(' und '))}.</p>` : ''}${data.unknown ? `<p class="fin-note">${data.unknown} ${data.unknown === 1 ? 'Händler ist' : 'Händler sind'} noch unter „Sonstiges“. <button type="button" class="fin-link" data-fin-action="ai-sort">Von Haiku einordnen lassen</button></p>` : ''}</section>`;
  }
  function fixedSummary() {
    const active = data.items.filter(i => i.status === 'active' && i.direction === 'out').sort((a, b) => b.perMonth - a.perMonth), total = active.reduce((n, i) => n + i.perMonth, 0);
    const rows = active.slice(0, 7).map(i => `<li><span>${h(i.name)} ${i.note === 'neu' ? '<span class="fin-chip new">Neu</span>' : ''}<small>${h(i.intervalLabel)}${i.next ? ' · nächste am ' + h(de(i.next)) : ''}</small></span><strong>${h(eur(i.perMonth))}</strong></li>`).join('');
    const ask = data.items.filter(i => group(i) === 'ask').length;
    return `<section class="fin-panel"><header><h2>Abos & feste Zahlungen</h2><p>${h(eur(total))} im Monat · ${h(eur0(total * 12))} im Jahr</p></header>${rows ? `<ul class="fin-next fin-fixedlist">${rows}</ul>` : '<p class="fin-empty">Noch keine wiederkehrenden Zahlungen erkannt.</p>'}<p class="fin-note"><button type="button" class="fin-link" data-fin-tab="fixed">Alle ${active.length} ansehen${ask ? ', ' + ask + ' zu klären' : ''}</button></p></section>`;
  }

  function itemTable(dir) {
    const list = data.items.filter(i => i.direction === dir && group(i) === itemFilter).sort((a, b) => b.perMonth - a.perMonth);
    if (!list.length) return dir === 'out' ? `<p class="fin-empty">${itemFilter === 'active' ? 'Noch keine wiederkehrenden Zahlungen erkannt.' : itemFilter === 'ask' ? 'Nichts zu klären.' : 'Nichts Beendetes.'}</p>` : '';
    const actions = i => {
      const b = (a, label, primary) => `<button type="button" class="btn small${primary ? ' primary' : ''}" data-fin-item="${h(i.id)}" data-action="${a}">${label}</button>`;
      if (i.manual) return b('edit', 'Bearbeiten') + b('delete', 'Löschen');
      if (i.status === 'active') return b('edit', 'Bearbeiten') + (dir === 'out' ? b('cancel', 'Gekündigt') : b('notsub', 'Kommt nicht mehr'));
      if (i.status === 'candidate') return b('confirm', 'Ist ein Abo', true) + b('onetime', 'Einmalig');
      if (i.status === 'lapsed') return b('wait', 'Kommt noch') + b('cancel', 'Gekündigt') + b('onetime', 'Einmalig');
      return b('reactivate', 'Läuft wieder');
    };
    const rows = list.map(i => `<tr class="${group(i) === 'off' ? 'fin-off' : ''}"><td><strong>${h(i.name)}</strong> ${statusChip(i)}<small>${h(i.label)}${i.business ? ' · geschäftlich' : ''}${i.manual ? ' · von Hand eingetragen' : i.count ? ' · ' + i.count + '× seit ' + h(de(i.first)) : ''}</small></td><td class="num">${h(eur(i.amount))}${i.previous ? `<small>vorher ${h(eur(i.previous))}</small>` : ''}</td><td>${h(i.intervalLabel)}</td><td class="num">${h(eur(i.perMonth))}</td><td>${i.next ? h(de(i.next)) : i.status === 'active' ? '' : 'zuletzt ' + h(de(i.last))}</td><td><div class="fin-row-actions">${actions(i)}</div></td></tr>`).join('');
    const total = list.reduce((n, i) => n + i.perMonth, 0);
    return `<div class="fin-tablewrap"><table class="fin-table fin-items"><thead><tr><th>${dir === 'out' ? 'Posten' : 'Regelmäßige Eingänge'}</th><th class="num">Betrag</th><th>Rhythmus</th><th class="num">pro Monat</th><th>${itemFilter === 'active' ? 'Nächste' : 'Stand'}</th><th></th></tr></thead><tbody>${rows}</tbody>${itemFilter === 'active' ? `<tfoot><tr><td>${list.length} ${dir === 'out' ? 'laufende Posten' : 'Eingänge'}</td><td></td><td></td><td class="num">${h(eur(total))}</td><td colspan="2">${h(eur0(total * 12))} im Jahr</td></tr></tfoot>` : ''}</table></div>`;
  }
  function fixedTab() {
    const n = g => data.items.filter(i => group(i) === g).length;
    const seg = [['active', 'Laufend'], ['ask', 'Zu klären'], ['off', 'Beendet & einmalig']].map(([k, l]) => `<button type="button" data-fin-filter="${k}" aria-pressed="${itemFilter === k}">${l} ${n(k) || ''}</button>`).join('');
    const mails = data.signals.length ? `<section class="fin-panel"><header><h2>Hinweise aus E-Mails</h2><p>von Haiku gelesen</p></header><ul class="fin-next">${data.signals.map(s => `<li><time><b>${Number(s.at.slice(8, 10))}</b>${h(shortMonth(s.at.slice(0, 10)))}</time><span>${h(s.provider)}: ${h({ neu: 'neues Abo', gekuendigt: 'gekündigt', verlaengert: 'verlängert', preis: 'Preisänderung' }[s.kind] || s.kind)}<small>${h(s.summary)}</small></span><strong></strong></li>`).join('')}</ul></section>` : '';
    return `${questions()}<section class="fin-panel"><header><h2>Abos & feste Zahlungen</h2><button type="button" class="btn small" data-fin-action="new-item">Posten hinzufügen</button></header><div class="fin-filters"><div class="fin-seg" role="group" aria-label="Auswahl">${seg}</div></div>${itemTable('out')}${itemTable('in') ? '<div style="height:22px"></div>' + itemTable('in') : ''}<p class="fin-note">Klarbuch erkennt wiederkehrende Abbuchungen am Rhythmus und bekannte Abo-Anbieter schon bei der ersten Zahlung. Bleibt eine Zahlung aus, fällt der Posten aus der Vorschau und landet unter „Zu klären“. Kündigungs- und Abo-Mails aus deinem Klarbuch-Label liest Haiku mit.</p></section>${mails}`;
  }

  function planTab() {
    const cur = data.today.slice(0, 7);
    const plans = data.plans.map(p => {
      const pct = Math.min(100, Math.round(p.covered / p.amount * 100)), open = p.status === 'open';
      const line = !open ? 'Erledigt.' : p.dueNow || p.due <= cur ? `Steht jetzt an. ${p.covered ? eur(p.covered) + ' sind schon zurückgelegt.' : ''}` : p.rate ? `<strong>${h(eur(p.rate))} pro Monat</strong> zurücklegen, ${p.months} ${p.months === 1 ? 'Monat' : 'Monate'} bis ${h(monthName(p.due))}.` : 'Schon vollständig zurückgelegt.';
      return `<article class="fin-plan${open ? '' : ' done'}"><header><h3>${h(p.name)}</h3><b>${h(eur(p.amount))}</b></header><p>${line}</p><div class="fin-meter" role="img" aria-label="${pct} Prozent zurückgelegt"><i style="width:${pct}%"></i></div><footer><span>${h(eur(p.covered))} von ${h(eur(p.amount))} zurückgelegt · fällig ${h(monthName(p.due))}</span><div>${open ? `<button type="button" class="btn small" data-fin-plan="${h(p.id)}" data-action="edit">Ändern</button><button type="button" class="btn small" data-fin-plan="${h(p.id)}" data-action="done">Gekauft</button>` : `<button type="button" class="btn small" data-fin-plan="${h(p.id)}" data-action="reopen">Wieder öffnen</button><button type="button" class="btn small" data-fin-plan="${h(p.id)}" data-action="delete">Löschen</button>`}</div></footer></article>`;
    }).join('');
    const o = data.outlook, cell = (v, sign = '') => v ? sign + h(eur0(v)) : '<span style="color:#b3b3a6">–</span>';
    const rows = o.rows.map((r, k) => `<tr><td><strong>${h(monthName(r.month, { month: 'long' }))}</strong>${k === 0 ? `<small>Rest ab heute</small>` : ''}</td><td class="num">${cell(k === 0 ? r.incomeExpected : r.income)}</td><td class="num">${cell(r.fixedOut)}</td><td class="num">${r.everyday === null ? '?' : cell(r.everyday)}</td><td class="num" title="${h(r.parts.filter(p => p.kind === 'ruecklage').map(p => p.name + ' ' + eur0(p.amount)).join(', '))}">${cell(r.reserve)}</td><td class="num">${r.purchases ? h(eur0(r.purchases)) + `<small>${h(r.parts.filter(p => p.kind === 'kauf').map(p => p.name).join(', '))}${r.fromReserve ? ' · ' + h(eur0(r.fromReserve)) + ' aus Rücklage' : ''}</small>` : cell(0)}</td><td class="num fin-free ${r.free < 0 ? 'fin-neg' : ''}">${h(eur0(r.free))}${k === 0 ? `<small>bisher ${h(eur0(r.incomeSoFar + r.internal - r.spent))}</small>` : ''}</td></tr>`).join('');
    return `<div><section class="fin-panel"><header><h2>Geplante Anschaffungen</h2><button type="button" class="btn small primary" data-fin-action="new-plan">Anschaffung planen</button></header>${plans ? `<div class="fin-plans two">${plans}</div>` : '<p class="fin-empty">Trag ein, was ansteht, zum Beispiel TÜV, Urlaub oder ein neues Objektiv. Klarbuch rechnet aus, wie viel du dafür pro Monat zurücklegen solltest.</p>'}</section>
      <section class="fin-panel"><header><h2>Ausblick</h2><p>was in den nächsten Monaten frei bleibt</p></header><div class="fin-tablewrap"><table class="fin-table fin-outlook"><thead><tr><th>Monat</th><th class="num">Eingänge</th><th class="num">Feste Zahlungen</th><th class="num">Alltag</th><th class="num">Rücklage</th><th class="num">Anschaffung</th><th class="num">Frei</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="fin-note">Eingänge sind nur die regelmäßigen (zum Beispiel Lohn). Kundenzahlungen kommen obendrauf${data.openInvoices.count ? `: aktuell ${data.openInvoices.count} offene ${data.openInvoices.count === 1 ? 'Rechnung' : 'Rechnungen'} über ${h(eur(data.openInvoices.amount))}` : ''}. ${o.everydayPerMonth === null ? 'Für den Alltag fehlen noch ein paar Wochen Umsätze.' : 'Alltag ist der Durchschnitt deiner übrigen Ausgaben (' + h(eur0(o.everydayPerMonth)) + ' pro Monat).'}</p></section></div>`;
  }

  // Kurze, lesbare Zeile statt des rohen Buchungstexts: Nummern, Bankkürzel und Wiederholungen des Händlernamens
  // fallen weg. Bleibt nichts Sinnvolles übrig, steht nur der Händler da. Der volle Text bleibt als Tooltip.
  const tidy = t => {
    const norm = w => w.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
    const names = (t.name + ' ' + (t.via || '')).split(/\s+/).map(norm).filter(w => w.length >= 3);
    const text = String(t.text || '')
      .replace(/PayPal Europe S\.a\.r\.l\. et Cie S\.C\.A\.?/gi, ' ').replace(/\/?PP\.\d+\.PP\/?/gi, ' ')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:]+/g, ' ').replace(/\bKFN \d+ VJ \d+\b/gi, ' ')
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{12,30}\b/g, ' ').replace(/\b[A-Z]{4}DE[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g, ' ')
      .replace(/\b(Ihr Einkauf bei|sagt danke|Kartenzahlung|Lastschrift|Folgeb\.?|End-to-End-Ref\.?:?|Mandatsref\.?:?|Gläubiger-ID:?|SEPA)\b/gi, ' ')
      .replace(/\S*\d{4,}\S*/g, ' ');
    const words = [];
    for (const raw of text.split(/[\s\/]+/)) {
      const w = norm(raw); if (w.length < 2) continue;
      if (names.some(n => w.includes(n) || n.includes(w))) continue;
      if (words.some(x => norm(x) === w)) continue;
      words.push(raw.replace(/^[.,;:\-]+|[.,;:\-]+$/g, ''));
    }
    const out = words.filter(Boolean).join(' ');
    if (out.replace(/[^a-zäöüß]/gi, '').length < 4) return '';
    return out.length > 60 ? out.slice(0, 58).trimEnd() + ' …' : out;
  };
  function txTab() {
    const q = tx.q.trim().toLowerCase();
    const list = data.transactions.filter(t => (tx.kind === 'all' || (tx.kind === 'out' ? t.kind === 'aus' : t.kind === 'ein')) && (!tx.category || (t.category === tx.category && t.kind === 'aus')) && (!q || (t.name + ' ' + t.text + ' ' + t.label).toLowerCase().includes(q)));
    const options = (cur) => data.categories.map(c => `<option value="${h(c.id)}"${c.id === cur ? ' selected' : ''}>${h(c.label)}</option>`).join('');
    const rows = list.slice(0, 400).map(t => {
      const off = ['intern', 'storno', 'hinweis'].includes(t.kind);
      const cat = t.kind === 'aus' ? `<select data-fin-merchant="${h(t.key)}" aria-label="Kategorie für ${h(t.name)}">${options(t.category)}</select>` : off ? `<span class="fin-chip off">${t.kind === 'intern' ? 'Umbuchung' : t.kind === 'storno' ? 'Zurückgegeben' : 'Hinweis'}</span>` : `<span class="fin-chip">${h(t.label)}</span>`;
      return `<tr class="${off ? 'fin-off' : ''}" title="${h(t.text.slice(0, 200))}"><td>${h(de(t.date).slice(0, 6))}</td><td><strong>${h(t.name)}</strong>${t.via ? ' <span class="fin-chip">' + h(t.via) + '</span>' : ''}${t.item ? ' <span class="fin-chip new">fest</span>' : ''}${t.business ? ' <span class="fin-chip">geschäftlich</span>' : ''}${(t.short || tidy(t)) ? '<small>' + h(t.short || tidy(t)) + '</small>' : ''}</td><td>${cat}</td><td class="num ${t.amount > 0 && !off ? 'fin-in' : ''}">${t.amount > 0 ? '+' : '−'}${h(eur(Math.abs(t.amount)))}</td></tr>`;
    }).join('');
    const sum = list.filter(t => t.kind === 'aus' || t.kind === 'ein').reduce((n, t) => n + t.amount, 0);
    return `<section class="fin-panel"><header><h2>Umsätze im ${h(monthName(data.month))}</h2><p>${list.length} Umsätze · Summe ${h(eur(sum))}</p></header>
      <div class="fin-filters"><input type="search" id="fin-search" placeholder="Händler oder Text suchen" value="${h(tx.q)}" aria-label="Umsätze durchsuchen"><div class="fin-seg" role="group" aria-label="Art">${[['all', 'Alle'], ['out', 'Ausgaben'], ['in', 'Eingänge']].map(([k, l]) => `<button type="button" data-fin-kind="${k}" aria-pressed="${tx.kind === k}">${l}</button>`).join('')}</div><select id="fin-catfilter" aria-label="Kategorie"><option value="">Alle Kategorien</option>${options(tx.category)}</select></div>
      ${rows ? `<div class="fin-tablewrap"><table class="fin-table fin-tx"><thead><tr><th>Datum</th><th>Händler</th><th>Kategorie</th><th class="num">Betrag</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="fin-empty">Keine Umsätze für diese Auswahl.</p>'}
      <p class="fin-note">Eine geänderte Kategorie gilt für alle Umsätze dieses Händlers, auch für künftige.</p></section>`;
  }

  function render() {
    if (!data) { root.innerHTML = `<p class="fin-empty">${h(error || 'Wird geladen …')}</p>`; return; }
    const i = data.months.indexOf(data.month), asks = data.questions.length;
    main.querySelector('#fin-crumb').textContent = TABS[tab];
    const head = `<div class="fin-head"><div><h1>Finanzen</h1><p>${data.hasBank ? 'Kontoumsätze vom ' + h(de(data.firstDate)) + ' bis ' + h(de(data.lastDate)) + (data.accounts > 1 ? ' · ' + data.accounts + ' Konten' : '') : 'Noch keine Kontoumsätze. Verbinde dein Konto unter Buchhaltung → Bankkonto.'}</p></div>
      <div class="fin-month" role="group" aria-label="Monat"><button type="button" data-fin-month="${h(data.months[i - 1] || '')}" ${i <= 0 ? 'disabled' : ''} aria-label="Vorheriger Monat">${chevron(-1)}</button><strong>${h(monthName(data.month))}</strong><button type="button" data-fin-month="${h(data.months[i + 1] || '')}" ${i >= data.months.length - 1 ? 'disabled' : ''} aria-label="Nächster Monat">${chevron(1)}</button></div></div>
      <nav class="fin-tabs" aria-label="Finanzen">${Object.entries(TABS).map(([k, v]) => `<button type="button" data-fin-tab="${k}" aria-pressed="${tab === k}">${v}${k === 'fixed' && asks ? `<span class="fin-count">${asks}</span>` : ''}</button>`).join('')}</nav>
      ${error ? `<p class="fin-error" role="alert">${h(error)}</p>` : ''}`;
    const body = tab === 'overview' ? strip() + questions(3) + `<div class="fin-grid"><div class="fin-col">${chart()}${categoriesPanel()}</div><div class="fin-col">${nextPanel()}${fixedSummary()}</div></div>` : tab === 'fixed' ? fixedTab() : tab === 'plan' ? planTab() : txTab();
    const focus = document.activeElement?.id === 'fin-search' ? document.activeElement.selectionStart : null;
    root.innerHTML = head + body;
    if (focus !== null) { const s = root.querySelector('#fin-search'); s.focus(); s.setSelectionRange(focus, focus); }
    drawChart();
  }
  let resizeTimer; window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!main.hidden && tab === 'overview') drawChart(); }, 120); });

  // ---------- Dialoge ----------
  const intervals = { weekly: 'wöchentlich', biweekly: 'alle 2 Wochen', fourweekly: 'alle 4 Wochen', monthly: 'monatlich', quarterly: 'vierteljährlich', halfyearly: 'halbjährlich', yearly: 'jährlich' };
  const intervalOptions = cur => Object.entries(intervals).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');
  function openDialog(html, onSubmit, onInput) {
    dialog.innerHTML = `<form method="dialog" novalidate>${html}<p class="fin-error" role="alert"></p><div class="fin-dialog-actions"><button type="button" class="btn" data-close>Abbrechen</button><button type="submit" class="btn primary">Speichern</button></div></form>`;
    const form = dialog.querySelector('form'), err = dialog.querySelector('.fin-error');
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    if (onInput) { form.addEventListener('input', () => onInput(form)); onInput(form); }
    form.addEventListener('submit', async e => { e.preventDefault(); try { await onSubmit(Object.fromEntries(new FormData(form))); dialog.close(); await load(true); } catch (x) { err.textContent = x.message; } });
    dialog.showModal();
  }
  function planDialog(p) {
    const cur = data.today.slice(0, 7), next = p?.due || (() => { const [y, m] = cur.split('-').map(Number); const t = y * 12 + m - 1 + 3; return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0'); })();
    openDialog(`<h2 id="fin-dialog-title">${p ? 'Anschaffung ändern' : 'Anschaffung planen'}</h2><p>Was steht an, wann, und was kostet es ungefähr?</p>
      <div class="fin-fields"><label class="wide">Wofür<input name="name" required maxlength="80" placeholder="z. B. TÜV fürs Auto" value="${h(p?.name || '')}"></label>
      <label>Geschätzter Betrag in €<input name="amount" inputmode="decimal" required placeholder="700" value="${p ? String(p.amount / 100).replace('.', ',') : ''}"></label>
      <label>Fällig im<input name="due" type="month" required min="${h(cur)}" value="${h(next)}"></label>
      <label class="wide">Schon zurückgelegt in € (optional)<input name="saved" inputmode="decimal" placeholder="0" value="${p?.saved ? String(p.saved / 100).replace('.', ',') : ''}"></label></div><p class="fin-hint" aria-live="polite"></p>`,
      v => p ? post('/plans/' + p.id, { action: 'edit', ...v }) : post('/plans', v),
      form => {
        const num = s => Math.round(Number(String(s || '').replace(/\./g, '').replace(',', '.')) * 100) || 0, a = num(form.amount.value), s = Math.min(a, num(form.saved.value)), due = form.due.value, hint = form.querySelector('.fin-hint');
        if (!a || !/^\d{4}-\d{2}$/.test(due)) { hint.textContent = ''; return; }
        const [y1, m1] = cur.split('-').map(Number), [y2, m2] = due.split('-').map(Number), months = (y2 - y1) * 12 + m2 - m1;
        hint.textContent = months <= 0 ? 'Fällig in diesem Monat: der ganze Betrag zählt jetzt.' : a - s <= 0 ? 'Schon vollständig zurückgelegt.' : `Das sind ${eur(Math.ceil((a - s) / months))} pro Monat über ${months} ${months === 1 ? 'Monat' : 'Monate'}.`;
      });
  }
  function itemDialog(i) {
    const manual = !i || i.manual;
    openDialog(`<h2 id="fin-dialog-title">${i ? 'Posten bearbeiten' : 'Posten hinzufügen'}</h2><p>${i ? (manual ? '' : 'Betrag und Termin kommen aus den Kontoumsätzen. Name und Rhythmus kannst du anpassen.') : 'Für alles, was Klarbuch nicht selbst sieht, zum Beispiel eine Jahreszahlung, die noch aussteht, oder ein Abo über ein anderes Konto.'}</p>
      <div class="fin-fields"><label class="wide">Name<input name="name" required maxlength="60" value="${h(i?.name || '')}"></label>
      ${manual ? `<label>Betrag in €<input name="amount" inputmode="decimal" required value="${i ? String(i.amount / 100).replace('.', ',') : ''}"></label>` : ''}
      <label>Rhythmus<select name="interval">${intervalOptions(i?.interval || 'monthly')}</select></label>
      ${manual ? `<label>Nächste Zahlung am<input name="next" type="date" required value="${h(i?.next || '')}"></label>` : ''}
      ${!i ? `<label>Art<select name="direction"><option value="out">Abbuchung</option><option value="in">Eingang</option></select></label><label class="wide">Kategorie<select name="category">${data.categories.map(c => `<option value="${h(c.id)}"${c.id === 'abos' ? ' selected' : ''}>${h(c.label)}</option>`).join('')}</select></label>` : ''}</div>`,
      v => i ? post('/items/' + i.id, { action: 'edit', ...v }) : post('/items', v));
    if (i && !manual && i.direction === 'out') { dialog.querySelector('.fin-dialog-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="fin-link" style="margin-right:auto" data-notsub>Das ist kein Abo</button>'); dialog.querySelector('[data-notsub]').addEventListener('click', () => { dialog.close(); act(() => post('/items/' + i.id, { action: 'notsub' })); }); }
  }

  // ---------- Bedienung ----------
  root.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.finTab) { tab = t.dataset.finTab; if (tab === 'fixed' && data.questions.length && !data.items.some(i => group(i) === itemFilter)) itemFilter = 'ask'; render(); window.scrollTo({ top: 0 }); }
    else if (t.dataset.finMonth) { month = t.dataset.finMonth; load(true); }
    else if (t.dataset.finFilter) { itemFilter = t.dataset.finFilter; render(); }
    else if (t.dataset.finKind) { tx.kind = t.dataset.finKind; render(); }
    else if (t.dataset.finCat) { tx = { q: '', kind: 'out', category: t.dataset.finCat }; tab = 'tx'; render(); window.scrollTo({ top: 0 }); }
    else if (t.dataset.finQ) { const a = t.dataset.answer, item = t.dataset.item; act(() => ['cancel', 'wait', 'onetime', 'confirm'].includes(a) && item ? post('/items/' + item, { action: a }) : post('/questions/' + t.dataset.finQ, { action: a })); }
    else if (t.dataset.finItem) { const i = data.items.find(x => x.id === t.dataset.finItem), a = t.dataset.action; if (a === 'edit') itemDialog(i); else act(() => post('/items/' + i.id, { action: a })); }
    else if (t.dataset.finPlan) { const p = data.plans.find(x => x.id === t.dataset.finPlan), a = t.dataset.action; if (a === 'edit') planDialog(p); else act(() => post('/plans/' + p.id, { action: a })); }
    else if (t.dataset.finAction === 'new-plan') planDialog(null);
    else if (t.dataset.finAction === 'new-item') itemDialog(null);
    else if (t.dataset.finAction === 'ai-sort') { t.disabled = true; t.textContent = 'Haiku sortiert …'; act(async () => { const r = await post('/ai-sort'); if (r.unavailable) throw Error('Haiku ist gerade nicht erreichbar (kein Schlüssel oder Tageslimit erreicht).'); if (typeof toast === 'function') toast(r.sorted ? r.sorted + ' Händler eingeordnet.' : 'Haiku konnte nichts genauer zuordnen.'); }); }
  });
  root.addEventListener('input', e => { if (e.target.id === 'fin-search') { tx.q = e.target.value; render(); } });
  root.addEventListener('change', e => {
    if (e.target.id === 'fin-catfilter') { tx.category = e.target.value; render(); }
    else if (e.target.dataset.finMerchant) act(() => post('/merchant', { key: e.target.dataset.finMerchant, category: e.target.value }));
  });
})();
