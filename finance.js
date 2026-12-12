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

  // Designsystem 2: MonthBudget statt Kennzahlen-Streifen. Die Rechnung steht immer sichtbar, in fester Reihenfolge.
  const svgI = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const CAT_ICON = {
    wohnen: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', lebensmittel: '<path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6 5 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/>',
    essen: '<path d="M7 2v20M4 2v6a3 3 0 0 0 6 0V2M17 2c-2 2-3 5-3 8h3v12"/>', mobil: '<path d="M5 17h14l-1.5-6.5A2 2 0 0 0 15.6 9H8.4a2 2 0 0 0-1.9 1.5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/>',
    abos: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>', telefon: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    versicherung: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>', gesundheit: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>',
    shopping: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>', freizeit: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
    personen: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>', bargeld: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    gebuehren: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>', behoerde: '<path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-6 10 6z"/>',
    sonstiges: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
  };
  const catIcon = id => `<span class="ko-catrow__icon">${svgI(CAT_ICON[id] || CAT_ICON.sonstiges)}</span>`;
  const merchant = name => `<span class="ko-merchant">${h(String(name || '?').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '?')}</span>`;
  let withOpen = false;
  function strip() {
    const s = data.summary, row = data.outlook.rows[0], name = monthName(data.month, { month: 'long' }), prevName = monthName(s.previous.month, { month: 'long' });
    const i = data.months.indexOf(data.month), open = withOpen && data.isCurrent ? data.openInvoices.amount : 0;
    const income = s.income + (s.internal > 0 ? s.internal : 0), spentAll = s.spent + (s.internal < 0 ? -s.internal : 0);
    let lines, free, label;
    if (data.isCurrent) {
      const n = data.upcoming.filter(u => u.direction === 'out' && u.date.startsWith(data.month)).length;
      free = row.free + open; label = 'Voraussichtlich frei';
      lines = [
        ['var(--positive)', 'Eingänge bisher', s.restIn ? 'noch erwartet: ' + eur0(s.restIn) : (s.incomeCategories.map(c => c.label).slice(0, 2).join(', ') || 'noch nichts eingegangen'), '+' + eur(income)],
        ['var(--text-muted)', 'Ausgaben bisher', s.internal ? 'Umbuchungen innerhalb des Kontos zählen nicht' : s.categories.length + ' ' + (s.categories.length === 1 ? 'Kategorie' : 'Kategorien'), '−' + eur(spentAll)],
        ['var(--negative)', 'Feste Zahlungen, die noch kommen', n + ' ' + (n === 1 ? 'Abbuchung' : 'Abbuchungen') + ' aus „Abos & feste Zahlungen“', s.restOut ? '−' + eur(s.restOut) : '–'],
        ['color-mix(in srgb, var(--warning) 70%, var(--surface))', 'Alltag bis Monatsende', row.everyday === null ? 'noch zu wenige Wochen Umsätze für einen Durchschnitt' : 'Durchschnitt der übrigen Ausgaben', row.everyday ? '≈ −' + eur0(row.everyday) : '–'],
        ['var(--planned)', 'Rücklagen für Anschaffungen', row.reserve ? h(row.parts.filter(p => p.kind === 'ruecklage').map(p => p.name).join(', ')) : 'keine geplant', row.reserve ? '−' + eur(row.reserve) : '–']
      ];
      if (row.purchases) lines.push(['var(--planned)', 'Anschaffungen in diesem Monat', row.parts.filter(p => p.kind === 'kauf').map(p => p.name).join(', '), '−' + eur(row.purchases)]);
      if (open) lines.push(['var(--positive)', 'Offene Rechnungen', data.openInvoices.count + ' ' + (data.openInvoices.count === 1 ? 'Rechnung' : 'Rechnungen') + ', noch nicht bezahlt', '+' + eur(open)]);
    } else {
      free = s.income + s.internal - s.spent; label = 'Übrig geblieben';
      lines = [
        ['var(--positive)', 'Eingänge', s.incomeCategories.map(c => c.label).slice(0, 2).join(', ') || 'keine', '+' + eur(income)],
        ['var(--text-muted)', 'Ausgaben', s.previous.hasData ? (Math.abs(s.spent - s.previous.spent) < 500 ? 'etwa wie im ' + prevName : eur0(Math.abs(s.spent - s.previous.spent)) + (s.spent > s.previous.spent ? ' mehr' : ' weniger') + ' als im ' + prevName) : s.categories.length + ' Kategorien', '−' + eur(spentAll)]
      ];
    }
    // Wohin die Eingänge gehen: Ausgaben, feste Zahlungen, Alltag, Rücklage, frei.
    const base = Math.max(1, income + open), parts = data.isCurrent ? [['s-fix', spentAll + s.restOut], ['s-plan', (row.everyday || 0) + row.reserve + (row.purchases || 0)], ['s-free', Math.max(0, row.free)], ['s-exp', open]] : [['s-fix', spentAll], ['s-free', Math.max(0, free)]];
    const stack = income + open > 0 ? `<div class="ko-stack" role="img" aria-label="Aufteilung der Eingänge">${parts.filter(p => p[1] > 0).map(([c, v], k) => `<span class="${c}" style="width:${Math.max(1.5, v / Math.max(base, parts.reduce((n, p) => n + p[1], 0)) * 100).toFixed(1)}%;animation-delay:${k * 60}ms"></span>`).join('')}</div>` : '';
    const causes = data.isCurrent ? [[spentAll - income, 'Die Ausgaben liegen schon über den Eingängen dieses Monats.'], [s.restOut, 'Die festen Zahlungen bis Monatsende (' + eur0(s.restOut) + ') sind mehr, als noch übrig ist.'], [(row.reserve || 0) + (row.purchases || 0), 'Die Rücklagen für Anschaffungen (' + eur0((row.reserve || 0) + (row.purchases || 0)) + ') sind mehr, als in diesem Monat übrig ist.'], [row.everyday || 0, 'Der Alltag bis Monatsende (≈ ' + eur0(row.everyday || 0) + ') ist mehr, als noch übrig ist.']] : [[1, 'Die Ausgaben lagen über den Eingängen dieses Monats.']];
    const reason = free < 0 ? causes.sort((a, b) => b[0] - a[0])[0][1] : '';
    return `<section class="ko-card ko-budget fin2-budget" aria-label="Monat in Zahlen">
      <div class="fin2-monthnav"><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm fin2-icon" data-fin-month="${h(data.months[i - 1] || '')}" ${i <= 0 ? 'disabled' : ''} aria-label="Vorheriger Monat">${chevron(-1)}</button><h2>${h(monthName(data.month))}</h2><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm fin2-icon" data-fin-month="${h(data.months[i + 1] || '')}" ${i >= data.months.length - 1 ? 'disabled' : ''} aria-label="Nächster Monat">${chevron(1)}</button></div>
      <div class="ko-budget__hero"><div><div class="ko-label">${label}</div><div class="ko-budget__free num" data-fin-count="${free}" style="color:${free < 0 ? 'var(--negative)' : 'var(--primary)'}">${eur(free)}</div>${reason ? `<p class="fin2-reason">${h(reason)}</p>` : `<p class="fin2-reason ko-muted">${data.isCurrent ? 'am Monatsende, wenn alles so kommt wie bisher' : 'Eingänge minus Ausgaben im ' + h(name)}</p>`}</div>
        <div class="fin2-trio"><div><div class="ko-label">Eingänge</div><strong class="num" style="color:var(--positive)">${eur(income)}</strong></div><div><div class="ko-label">Ausgaben</div><strong class="num">${eur(spentAll)}</strong></div></div></div>
      ${stack}
      <ul class="ko-ledger">${lines.map(([c, t, sub, v]) => `<li><i style="background:${c}"></i><span>${h(t)}<span class="sub">${h(sub)}</span></span><span class="num">${h(v)}</span></li>`).join('')}<li class="total"><i></i><span>= ${label}</span><span class="num" style="color:${free < 0 ? 'var(--negative)' : 'inherit'}">${eur(free)}</span></li></ul>
      ${data.isCurrent && data.openInvoices.count ? `<label class="ko-toggle"><input type="checkbox" data-fin-open ${withOpen ? 'checked' : ''}> Offene Rechnungen einrechnen (${data.openInvoices.count}, ${eur0(data.openInvoices.amount)})</label>` : ''}
    </section>`;
  }

  const QA = {
    fehlt: [['cancel', 'Gekündigt'], ['wait', 'Kommt noch'], ['onetime', 'War einmalig']],
    neu: [['confirm', 'Ja, läuft weiter', true], ['onetime', 'Nein, einmalig']],
    preis: [['ok', 'Verstanden']], trotzdem: [['confirm', 'Läuft doch weiter'], ['ok', 'Ich kümmere mich']], kuendigung: [['ok', 'Verstanden']]
  };
  function questions(limit) {
    if (!data.questions.length) return '';
    const list = limit ? data.questions.slice(0, limit) : data.questions;
    return `<section class="fin2-questions" aria-label="Fragen an dich"><div class="ko-group-head"><h3>Fragen an dich <span class="ko-count">${data.questions.length}</span></h3></div>${list.map(q => {
      const mail = q.item_key.startsWith('mail:'), opts = mail && q.kind === 'neu' ? [['add', 'In die Vorschau nehmen', true], ['ok', 'Nein']] : QA[q.kind] || [['ok', 'Erledigt']];
      return `<article class="ko-question"><div class="fin2-qhead"><span class="ko-badge ko-badge--ai">Klarbuch fragt</span><strong>${h(q.title)}</strong></div><p>${h(q.text)}</p><div class="ko-chips">${opts.map(([a, label]) => `<button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-fin-q="${h(q.id)}" data-item="${h(q.item || '')}" data-answer="${a}">${label}</button>`).join('')}</div></article>`;
    }).join('')}${limit && data.questions.length > limit ? `<button type="button" class="fin-link" data-fin-tab="fixed">Alle ${data.questions.length} Fragen ansehen</button>` : ''}</section>`;
  }

  // Verlaufslinie: Ausgaben aufaddiert, dieser Monat gegen den Vormonat, gestrichelt die Hochrechnung bis Monatsende.
  function chart() {
    const s = data.series, cur = s.current, prev = s.previous, row = data.outlook.rows[0];
    const proj = data.isCurrent && cur.length < s.days ? (cur.at(-1) || 0) + data.summary.restOut + (row.everyday || 0) : null;
    const max = Math.max(1, ...cur, ...prev, proj || 0), step = [2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000, 1000000].find(x => max / x <= 4.5) || 2000000, top = Math.ceil(max / step) * step;
    const curName = monthName(data.month, { month: 'long' }), prevName = monthName(data.summary.previous.month, { month: 'long' });
    const legend = `<ul class="fin-legend"><li><i></i>${h(curName)}</li>${prev.length ? `<li class="prev"><i></i>${h(prevName)}</li>` : ''}${proj !== null ? '<li class="proj"><i></i>Hochrechnung bis Monatsende</li>' : ''}</ul>`;
    return `<section class="ko-card ko-chart fin2-panel"><div class="ko-chart__head"><div><h3>Ausgaben im Monatsverlauf</h3><p class="ko-subtle fin2-chartsub">aufaddiert, in Euro</p></div></div>${legend}<div class="fin-chart" id="fin-chart" data-top="${top}" data-step="${step}" data-proj="${proj ?? ''}" role="img" aria-label="Ausgaben im ${h(curName)} aufaddiert: ${h(eur(cur.at(-1) || 0))}${prev.length ? ', im ' + h(prevName) + ' insgesamt ' + h(eur(prev.at(-1))) : ''}"></div></section>`;
  }
  function drawChart() {
    const el = main.querySelector('#fin-chart'); if (!el || !data) return;
    const s = data.series, cur = s.current, prev = s.previous, top = Number(el.dataset.top), step = Number(el.dataset.step), proj = el.dataset.proj === '' ? null : Number(el.dataset.proj);
    const W = Math.max(320, el.clientWidth), H = Math.round(Math.min(300, Math.max(210, W * 0.42))), L = 8, R = 74, T = 12, B = 26, iw = W - L - R, ih = H - T - B;
    const days = Math.max(s.days, prev.length), x = d => L + (days === 1 ? 0 : (d - 1) / (days - 1) * iw), y = v => T + ih - v / top * ih;
    const path = arr => arr.map((v, i) => (i ? 'L' : 'M') + x(i + 1).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
    let g = '';
    for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${L + iw}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text class="axis" x="${W}" y="${y(v) + 4}" text-anchor="end">${h(eur0(v))}</text>`;
    for (const d of [1, 5, 10, 15, 20, 25, s.days]) if (d <= days) g += `<text class="axis" x="${x(d)}" y="${H - 6}" text-anchor="${d === 1 ? 'start' : d === s.days ? 'end' : 'middle'}">${d}.</text>`;
    if (prev.length) g += `<path class="fin2-prev" d="${path(prev)}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (proj !== null && cur.length) g += `<path d="M${x(cur.length)} ${y(cur.at(-1))}L${x(s.days)} ${y(proj)}" class="line-2"/><circle class="dot fin2-projdot" cx="${x(s.days)}" cy="${y(proj)}" r="4"/>`;
    if (cur.length) {
      g += `<path class="area-1" d="${path(cur)}L${x(cur.length).toFixed(1)} ${y(0).toFixed(1)}L${x(1).toFixed(1)} ${y(0).toFixed(1)}Z"/><path class="line-1" pathLength="1000" style="--ko-len:1000" d="${path(cur)}"/><circle class="dot" cx="${x(cur.length)}" cy="${y(cur.at(-1))}" r="5"/>`;
      const lx = x(cur.length);
      // Endwert links oberhalb des Punkts, damit er weder die Hochrechnung noch die Linie selbst verdeckt.
      const left = lx > L + 70;
      g += `<text class="fin-end" x="${left ? lx - 8 : lx + 10}" y="${Math.max(T + 12, y(cur.at(-1)) - 12)}" text-anchor="${left ? 'end' : 'start'}" paint-order="stroke" stroke-width="4" stroke-linejoin="round">${h(eur0(cur.at(-1)))}</text>`;
    }
    g += `<line id="fin-cross" x1="0" x2="0" y1="${T}" y2="${T + ih}" class="fin2-cross" stroke-width="1" visibility="hidden"/><rect x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent" id="fin-hit"/>`;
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
    const end = data.upcoming.filter(u => u.date <= addDays(data.today, 30)), list = end.slice(0, 7);
    const soon = d => d <= addDays(data.today, 7);
    const rows = list.map(u => `<div class="ko-planned__row fin2-next"><div class="ko-date${soon(u.date) || u.due ? ' ko-date--soon' : ''}"><b>${Number(u.date.slice(8, 10))}</b><span>${h(shortMonth(u.date))}</span></div><div class="ko-planned__main"><strong class="fin2-name">${h(u.name)}</strong><span class="ko-subtle fin2-small">${u.due ? 'erwartet seit ' + h(de(u.due)) : h(u.direction === 'in' ? 'Eingang' : (data.categories.find(c => c.id === u.category)?.label || ''))}</span></div><div class="ko-planned__amt"><span class="num fin2-amt" style="color:${u.direction === 'in' ? 'var(--positive)' : 'inherit'}">${u.direction === 'in' ? '+' : '−'}${h(eur(u.amount))}</span>${u.due ? '<span class="ko-badge ko-badge--open">überfällig</span>' : ''}</div></div>`).join('');
    const out = end.filter(u => u.direction === 'out').reduce((n, u) => n + u.amount, 0);
    return `<section class="ko-card fin2-panel"><div class="fin2-head"><h3>Kommt als Nächstes</h3><span class="ko-subtle fin2-small">30 Tage · ${h(eur0(out))} Abbuchungen</span></div>${rows ? `<div class="ko-planned">${rows}</div>` : '<div class="ko-empty"><p>In den nächsten 30 Tagen steht nichts Festes an.</p></div>'}${end.length > list.length ? `<button type="button" class="fin-link" data-fin-tab="fixed">und ${end.length - list.length} weitere</button>` : ''}</section>`;
  }
  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

  function categoriesPanel() {
    const cats = data.summary.categories, max = Math.max(1, ...cats.map(c => c.amount)), total = data.summary.spent || 1;
    const rows = cats.map((c, k) => `<button type="button" class="ko-catrow fin2-catrow" data-fin-cat="${h(c.id)}" title="${c.count} ${c.count === 1 ? 'Umsatz' : 'Umsätze'} ansehen" style="animation-delay:${k * 50}ms">${catIcon(c.id)}<span class="ko-catrow__main"><span class="ko-catrow__line"><span>${h(c.label)} <span class="ko-subtle">· ${c.count}</span></span><span><b class="num">${h(eur(c.amount))}</b> <span class="ko-subtle num">${Math.round(c.amount / total * 100)} %</span></span></span><span class="ko-progress"><span style="width:${(c.amount / max * 100).toFixed(1)}%"></span></span></span></button>`).join('');
    const extra = [];
    if (data.summary.internal) extra.push('Umbuchungen innerhalb des Kontos (netto ' + eur(data.summary.internal) + ')');
    if (data.summary.reversed) extra.push(data.summary.reversed + (data.summary.reversed === 1 ? ' zurückgegebene Lastschrift' : ' zurückgegebene Lastschriften'));
    return `<section class="ko-card ko-cats fin2-panel"><div class="fin2-head"><h3>Ausgaben nach Kategorie</h3><span class="ko-subtle fin2-small">${h(monthName(data.month))}</span></div>${rows ? `<div class="fin2-cats">${rows}</div>` : '<div class="ko-empty"><p>In diesem Monat gibt es noch keine Ausgaben.</p></div>'}${extra.length ? `<p class="fin-note">Nicht mitgezählt: ${h(extra.join(' und '))}.</p>` : ''}${data.unknown ? `<p class="fin-note"><span class="ko-badge ko-badge--ai">KI</span> ${data.unknown} ${data.unknown === 1 ? 'Händler ist' : 'Händler sind'} noch unter „Sonstiges“. <button type="button" class="fin-link" data-fin-action="ai-sort">Von Haiku einordnen lassen</button></p>` : ''}</section>`;
  }
  function subRow(i, actions = '', compact = false) {
    const off = group(i) === 'off', price = i.previous && i.amount !== i.previous ? (i.amount > i.previous ? `<span class="ko-badge ko-badge--open">+ ${h(eur0(i.amount - i.previous))} seit ${h(shortMonth(i.last))}</span>` : `<span class="ko-badge ko-badge--draft">− ${h(eur0(i.previous - i.amount))}</span>`) : '';
    const meta = [h(i.intervalLabel), i.manual ? 'von Hand eingetragen' : i.count ? `${i.count}× seit ${h(shortMonth(i.first))} ${h(i.first.slice(0, 4))}` : '', h(i.label), i.business ? 'geschäftlich' : i.direction === 'out' ? 'privat' : '', i.next && !off ? 'nächste ' + h(de(i.next).slice(0, 6)) : off && i.last ? 'zuletzt ' + h(de(i.last)) : ''].filter(Boolean).filter((m, k) => !compact || k === 0 || m.startsWith('nächste'));
    return `<div class="ko-sub${off ? ' ko-sub--ended' : ''} fin2-sub">${merchant(i.name)}<div class="fin2-subt"><div class="crm2-line"><strong class="ko-txn__name">${h(i.name)}</strong>${statusChip(i)}${price}</div><div class="ko-sub__meta">${meta.map(m => `<span>${m}</span>`).join('<span aria-hidden="true">·</span>')}</div>${actions ? `<div class="fin-actions fin2-acts">${actions}</div>` : ''}</div><div class="fin2-subamt"><span class="ko-txn__amt num" style="color:${i.direction === 'in' && !off ? 'var(--positive)' : ''}">${i.direction === 'in' ? '+' : ''}${h(eur(i.amount))}</span>${i.interval !== 'monthly' ? `<small class="ko-subtle num">${h(eur(i.perMonth))}/Monat</small>` : ''}</div></div>`;
  }
  function fixedSummary() {
    const active = data.items.filter(i => i.status === 'active' && i.direction === 'out').sort((a, b) => b.perMonth - a.perMonth), total = active.reduce((n, i) => n + i.perMonth, 0);
    const ask = data.items.filter(i => group(i) === 'ask').length;
    return `<section class="ko-card fin2-panel"><div class="fin2-head"><h3>Abos & feste Zahlungen</h3><span class="fin2-small"><b class="num">${h(eur(total))}</b> <span class="ko-subtle">im Monat · ${h(eur0(total * 12))} im Jahr</span></span></div>${active.length ? `<div>${active.slice(0, 6).map(i => subRow(i, '', true)).join('')}</div>` : '<div class="ko-empty"><p>Noch keine wiederkehrenden Zahlungen erkannt.</p></div>'}<button type="button" class="fin-link" data-fin-tab="fixed">Alle ${active.length} ansehen${ask ? ', ' + ask + ' zu klären' : ''}</button></section>`;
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
    const total = list.reduce((n, i) => n + i.perMonth, 0);
    const b2 = s2 => s2.replace(/class="ko-btn ko-btn--primary ko-btn--sm"/g, 'class="ko-btn ko-btn--primary ko-btn--sm"').replace(/class="ko-btn ko-btn--secondary ko-btn--sm"/g, 'class="ko-btn ko-btn--secondary ko-btn--sm"');
    return `<div class="fin2-items">${dir === 'in' ? '<div class="ko-group-head"><h3>Regelmäßige Eingänge</h3></div>' : ''}${list.map(i => subRow(i, b2(actions(i)))).join('')}${itemFilter === 'active' ? `<div class="fin2-total"><span>${list.length} ${dir === 'out' ? 'laufende Posten' : 'Eingänge'}</span><span><b class="num">${h(eur(total))}</b> <span class="ko-subtle">pro Monat · ${h(eur0(total * 12))} im Jahr</span></span></div>` : ''}</div>`;
  }
  function fixedTab() {
    const n = g => data.items.filter(i => group(i) === g).length;
    const seg = [['active', 'Laufend'], ['ask', 'Zu klären'], ['off', 'Beendet & einmalig']].map(([k, l]) => `<button type="button" data-fin-filter="${k}" aria-pressed="${itemFilter === k}">${l}${n(k) ? ` <span class="ko-count">${n(k)}</span>` : ''}</button>`).join('');
    const mails = data.signals.length ? `<section class="fin-panel ko-card fin2-panel"><header><h2>Hinweise aus E-Mails</h2><p>von Haiku gelesen</p></header><ul class="fin-next">${data.signals.map(s => `<li><time><b>${Number(s.at.slice(8, 10))}</b>${h(shortMonth(s.at.slice(0, 10)))}</time><span>${h(s.provider)}: ${h({ neu: 'neues Abo', gekuendigt: 'gekündigt', verlaengert: 'verlängert', preis: 'Preisänderung' }[s.kind] || s.kind)}<small>${h(s.summary)}</small></span><strong></strong></li>`).join('')}</ul></section>` : '';
    return `${questions()}<section class="fin-panel ko-card fin2-panel"><header><h2>Abos & feste Zahlungen</h2><button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-fin-action="new-item">Posten hinzufügen</button></header><div class="fin-filters"><div class="fin-seg ko-segment" role="group" aria-label="Auswahl">${seg}</div></div>${itemTable('out')}${itemTable('in') ? '<div style="height:22px"></div>' + itemTable('in') : ''}<p class="fin-note">Klarbuch erkennt wiederkehrende Abbuchungen am Rhythmus und bekannte Abo-Anbieter schon bei der ersten Zahlung. Bleibt eine Zahlung aus, fällt der Posten aus der Vorschau und landet unter „Zu klären“. Kündigungs- und Abo-Mails aus deinem Klarbuch-Label liest Haiku mit.</p></section>${mails}`;
  }

  function planTab() {
    const cur = data.today.slice(0, 7);
    const days = iso => Math.round((Date.parse(iso + '-15T12:00:00Z') - Date.parse(data.today + 'T12:00:00Z')) / 864e5);
    const plans = [...data.plans].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || a.due.localeCompare(b.due)).map((p, k) => {
      const pct = Math.min(100, Math.round(p.covered / p.amount * 100)), open = p.status === 'open', d = days(p.due), due = new Date(p.due + '-15T12:00:00');
      const full = p.covered >= p.amount, missing = open && !full && (p.dueNow || p.due <= cur) ? p.amount - p.covered : 0;
      const badgeHtml = !open ? '<span class="ko-badge ko-badge--done">Gekauft</span>' : full ? '<span class="ko-badge ko-badge--done">Vollständig zurückgelegt</span>' : missing ? `<span class="ko-badge ko-badge--overdue">Fehlen ${h(eur0(missing))}</span>` : d < 45 ? `<span class="ko-badge ko-badge--review">in ${Math.max(0, d)} Tagen</span>` : '<span class="ko-badge ko-badge--planned">Auf Kurs</span>';
      const line = !open ? 'Erledigt.' : full ? 'Schon vollständig zurückgelegt.' : p.dueNow || p.due <= cur ? `Steht jetzt an. ${p.covered ? h(eur(p.covered)) + ' sind schon zurückgelegt.' : ''}` : `<strong>${h(eur(p.rate))} pro Monat</strong> zurücklegen, ${p.months} ${p.months === 1 ? 'Monat' : 'Monate'} bis ${h(monthName(p.due))}`;
      const acts = open ? `<button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-fin-plan="${h(p.id)}" data-action="edit">Ändern</button><button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-fin-plan="${h(p.id)}" data-action="done">Gekauft</button>` : `<button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-fin-plan="${h(p.id)}" data-action="reopen">Wieder öffnen</button><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-fin-plan="${h(p.id)}" data-action="delete">Entfernen</button>`;
      return `<div class="ko-planned__row fin2-plan${open ? '' : ' fin2-done'}" style="animation-delay:${k * 60}ms"><div class="ko-date${open && d < 45 ? ' ko-date--soon' : ''}"><b>${h(due.toLocaleDateString('de-DE', { month: 'short' }).replace('.', ''))}</b><span>${h(p.due.slice(0, 4))}</span></div><div class="ko-planned__main"><strong class="fin2-name">${h(p.name)}</strong>${open && !full ? `<div class="ko-progress" role="img" aria-label="${pct} Prozent zurückgelegt"><span style="width:${pct}%"></span></div>` : ''}<span class="ko-subtle fin2-small">${h(eur(p.covered))} von ${h(eur(p.amount))} · ${line}</span><div class="fin2-acts">${acts}</div></div><div class="ko-planned__amt"><span class="num fin2-amt">${h(eur(p.amount))}</span>${badgeHtml}</div></div>`;
    }).join('');
    const o = data.outlook, cell = (v, sign = '') => v ? sign + h(eur0(v)) : '<span style="color:#b3b3a6">–</span>';
    const rows = o.rows.map((r, k) => `<tr><td><strong>${h(monthName(r.month, { month: 'long' }))}</strong>${k === 0 ? `<small>Rest ab heute</small>` : ''}</td><td class="num">${cell(k === 0 ? r.incomeExpected : r.income)}</td><td class="num">${cell(r.fixedOut)}</td><td class="num">${r.everyday === null ? '?' : cell(r.everyday)}</td><td class="num" title="${h(r.parts.filter(p => p.kind === 'ruecklage').map(p => p.name + ' ' + eur0(p.amount)).join(', '))}">${cell(r.reserve)}</td><td class="num">${r.purchases ? h(eur0(r.purchases)) + `<small>${h(r.parts.filter(p => p.kind === 'kauf').map(p => p.name).join(', '))}${r.fromReserve ? ' · ' + h(eur0(r.fromReserve)) + ' aus Rücklage' : ''}</small>` : cell(0)}</td><td class="num fin-free ${r.free < 0 ? 'fin-neg' : ''}">${h(eur0(r.free))}${k === 0 ? `<small>bisher ${h(eur0(r.incomeSoFar + r.internal - r.spent))}</small>` : ''}</td></tr>`).join('');
    return `<div><section class="fin-panel ko-card fin2-panel"><header><h2>Geplante Anschaffungen</h2><button type="button" class="ko-btn ko-btn--primary ko-btn--sm" data-fin-action="new-plan">Anschaffung planen</button></header>${plans ? `<div class="ko-planned">${plans}</div>` : '<p class="fin-empty">Trag ein, was ansteht, zum Beispiel TÜV, Urlaub oder ein neues Objektiv. Klarbuch rechnet aus, wie viel du dafür pro Monat zurücklegen solltest.</p>'}</section>
      <section class="fin-panel ko-card fin2-panel"><header><h2>Ausblick</h2><p>was in den nächsten Monaten frei bleibt</p></header><div class="fin-tablewrap"><table class="fin-table ko-table fin-outlook"><thead><tr><th>Monat</th><th class="num">Eingänge</th><th class="num">Feste Zahlungen</th><th class="num">Alltag</th><th class="num">Rücklage</th><th class="num">Anschaffung</th><th class="num">Frei</th></tr></thead><tbody>${rows}</tbody></table></div>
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
    return `<section class="fin-panel ko-card fin2-panel"><header><h2>Umsätze im ${h(monthName(data.month))}</h2><p>${list.length} Umsätze · Summe ${h(eur(sum))}</p></header>
      <div class="fin-filters"><input type="search" id="fin-search" placeholder="Händler oder Text suchen" value="${h(tx.q)}" aria-label="Umsätze durchsuchen"><div class="fin-seg ko-segment" role="group" aria-label="Art">${[['all', 'Alle'], ['out', 'Ausgaben'], ['in', 'Eingänge']].map(([k, l]) => `<button type="button" data-fin-kind="${k}" aria-pressed="${tx.kind === k}">${l}</button>`).join('')}</div><select id="fin-catfilter" aria-label="Kategorie"><option value="">Alle Kategorien</option>${options(tx.category)}</select></div>
      ${rows ? `<div class="fin-tablewrap"><table class="fin-table ko-table fin-tx"><thead><tr><th>Datum</th><th>Händler</th><th>Kategorie</th><th class="num">Betrag</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="fin-empty">Keine Umsätze für diese Auswahl.</p>'}
      <p class="fin-note">Eine geänderte Kategorie gilt für alle Umsätze dieses Händlers, auch für künftige.</p></section>`;
  }

  function render() {
    if (!data) { root.innerHTML = `<p class="fin-empty">${h(error || 'Wird geladen …')}</p>`; return; }
    const i = data.months.indexOf(data.month), asks = data.questions.length;
    main.querySelector('#fin-crumb').textContent = TABS[tab];
    const head = `<div class="fin-head"><div><h1>Finanzen</h1><p>${data.hasBank ? 'Kontoumsätze vom ' + h(de(data.firstDate)) + ' bis ' + h(de(data.lastDate)) + (data.accounts > 1 ? ' · ' + data.accounts + ' Konten' : '') : 'Noch keine Kontoumsätze. Verbinde dein Konto unter Buchhaltung → Bankkonto.'}</p></div>
      <div class="fin-month${tab === 'overview' ? ' fin2-hide' : ''}" role="group" aria-label="Monat"><button type="button" data-fin-month="${h(data.months[i - 1] || '')}" ${i <= 0 ? 'disabled' : ''} aria-label="Vorheriger Monat">${chevron(-1)}</button><strong>${h(monthName(data.month))}</strong><button type="button" data-fin-month="${h(data.months[i + 1] || '')}" ${i >= data.months.length - 1 ? 'disabled' : ''} aria-label="Nächster Monat">${chevron(1)}</button></div></div>
      <nav class="fin-tabs ko-segment" aria-label="Finanzen">${Object.entries(TABS).map(([k, v]) => `<button type="button" data-fin-tab="${k}" aria-pressed="${tab === k}">${v}${k === 'fixed' && asks ? `<span class="ko-count">${asks}</span>` : ''}</button>`).join('')}</nav>
      ${error ? `<p class="fin-error" role="alert">${h(error)}</p>` : ''}`;
    const body = tab === 'overview' ? strip() + questions(3) + `<div class="fin-grid"><div class="fin-col">${categoriesPanel()}${chart()}</div><div class="fin-col">${nextPanel()}${fixedSummary()}</div></div>` : tab === 'fixed' ? fixedTab() : tab === 'plan' ? planTab() : txTab();
    const focus = document.activeElement?.id === 'fin-search' ? document.activeElement.selectionStart : null;
    root.innerHTML = head + body;
    if (focus !== null) { const s = root.querySelector('#fin-search'); s.focus(); s.setSelectionRange(focus, focus); }
    drawChart(); countUp();
  }
  // Die große Zahl zählt zum neuen Wert (nicht bei reduzierter Bewegung).
  let lastFree = null;
  function countUp() {
    const el = root.querySelector('[data-fin-count]'); if (!el) return;
    const to = Number(el.dataset.finCount), from = lastFree ?? 0; lastFree = to;
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now(), dur = 700;
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = eur(Math.round(from + (to - from) * e)); if (k < 1 && el.isConnected) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  let resizeTimer; window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!main.hidden && tab === 'overview') drawChart(); }, 120); });

  // ---------- Dialoge ----------
  const intervals = { weekly: 'wöchentlich', biweekly: 'alle 2 Wochen', fourweekly: 'alle 4 Wochen', monthly: 'monatlich', quarterly: 'vierteljährlich', halfyearly: 'halbjährlich', yearly: 'jährlich' };
  const intervalOptions = cur => Object.entries(intervals).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');
  function openDialog(html, onSubmit, onInput) {
    dialog.innerHTML = `<form method="dialog" novalidate>${html}<p class="fin-error" role="alert"></p><div class="fin-dialog-actions"><button type="button" class="ko-btn ko-btn--secondary" data-close>Abbrechen</button><button type="submit" class="ko-btn ko-btn--primary">Speichern</button></div></form>`;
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
    if (e.target.matches('[data-fin-open]')) { withOpen = e.target.checked; render(); return; }
    if (e.target.id === 'fin-catfilter') { tx.category = e.target.value; render(); }
    else if (e.target.dataset.finMerchant) act(() => post('/merchant', { key: e.target.dataset.finMerchant, category: e.target.value }));
  });
})();
