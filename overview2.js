// Übersicht im Designsystem 2: Hero-Kennzahl, KPI-Karten, „Zu erledigen“, Kleinunternehmer-Grenzen, Cashflow.
// Nur Darstellung. Liest die schon geladenen Daten (records, invoiceRecords, workspaceData.tax) und zwei
// bestehende Schnittstellen (Steuerrücklage, Bankumsätze). Bucht, gleicht und versendet nichts.
// Die alten Bausteine der Übersicht bleiben im DOM (versteckt), damit ihre Funktionen weiter greifen.
(() => {
  const host = document.querySelector('#overview');
  if (!host || typeof render !== 'function') return;
  const q = s => document.querySelector(s);
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const eur0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const money2 = c => eur.format((c || 0) / 100), money0 = c => eur0.format(Math.round((c || 0) / 100));
  const signed = c => (c > 0 ? '+ ' : c < 0 ? '− ' : '± ') + money0(Math.abs(c));
  const MONTH = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const days = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const go = page => { const b = document.querySelector(`aside nav.nav [data-page="${page}"]`) || document.querySelector(`[data-page="${page}"]`); if (b) b.click(); else if (typeof navigate === 'function') navigate(page); };
  const icon = {
    invoice: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>',
    bank: '<path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18"/>',
    receipt: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    draft: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    ask: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .5-1.5 1-1.5 2m0 3h.01"/>'
  };
  const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon[name]}</svg>`;

  // Gerüst
  const dash = document.createElement('div');
  dash.id = 'kb-dash'; dash.className = 'kb-dash';
  dash.innerHTML = `
    <div class="kb-dash__hero" id="kb-hero"></div>
    <div class="kb-dash__kpis" id="kb-kpis"></div>
    <section class="ko-card kb-dash__todo" id="kb-todo" aria-labelledby="kb-todo-h"></section>
    <section class="ko-card ko-chart kb-dash__chart" id="kb-chart" aria-labelledby="kb-chart-h">
      <div class="ko-chart__head">
        <div><h3 class="kb-h3" id="kb-chart-h">Cashflow</h3><span class="ko-subtle kb-small" id="kb-chart-range"></span></div>
        <div class="ko-segment" role="group" aria-label="Ansicht"><button type="button" aria-pressed="true" data-kb-view="line">Überschuss</button><button type="button" aria-pressed="false" data-kb-view="bars">Ein-/Ausgaben</button></div>
      </div>
      <div class="ko-chart__legend" id="kb-chart-legend"></div>
      <div class="kb-chart__box"><svg id="kb-chart-svg" viewBox="0 0 640 220" role="img" aria-label="Cashflow-Diagramm"></svg><div class="ko-tooltip" id="kb-tip" hidden></div></div>
    </section>
    <section class="ko-card kb-dash__limits" id="kb-limits" aria-labelledby="kb-limits-h"></section>`;
  host.prepend(dash);
  document.body.classList.add('kb-dash-on');

  const counted = new Set();
  const countUp = (el, key, cents, fmt = money2) => {
    if (!el) return;
    if (counted.has(key) || reduce()) { el.textContent = fmt(cents); counted.add(key); return; }
    counted.add(key);
    let t0 = null; const dur = 700;
    const step = t => { t0 ??= t; const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4); el.textContent = fmt(Math.round(cents * e)); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };

  // Daten
  const yearRows = () => (typeof rows === 'function' ? rows() : []).filter(x => x.classification !== 'private');
  const monthly = list => Array.from({ length: 12 }, (_, i) => {
    const m = list.filter(x => Number(x.date.slice(5, 7)) === i + 1);
    const inc = m.filter(x => x.type === 'income'), out = m.filter(x => x.type === 'expense');
    return { i: inc.reduce((s, x) => s + x.amount, 0), e: out.reduce((s, x) => s + x.amount, 0), ni: inc.length, ne: out.length };
  });
  const focusMonth = (y, months) => {
    const now = today();
    if (+now.slice(0, 4) === y) return +now.slice(5, 7) - 1;
    for (let i = 11; i >= 0; i--) if (months[i].i || months[i].e) return i;
    return 11;
  };
  const invoices = () => {
    if (typeof invoiceRecords === 'undefined' || !invoiceLoaded) return null;
    const now = today(), list = [];
    for (const x of invoiceRecords) {
      let d; try { d = JSON.parse(x.data); } catch { continue; }
      if (d.draftDeletedAt) continue;
      list.push({ x, d, cancelled: x.status === 'cancelled' || x.kind === 'cancellation', remaining: x.remaining ?? x.total, overdue: !!(d.dueDate && d.dueDate < now) });
    }
    return list;
  };

  let reserve = null, bank = null;
  const loadExtras = async () => {
    const [r, b] = await Promise.allSettled([fetch('/api/local/income-tax/reserve'), fetch('/api/local/bank')]);
    try { reserve = r.status === 'fulfilled' && r.value.ok ? await r.value.json() : null; } catch { reserve = null; }
    try { bank = b.status === 'fulfilled' && b.value.ok ? await b.value.json() : null; } catch { bank = null; }
    schedule();
  };

  // Hero + KPIs
  function renderKpis(y, months) {
    const r = yearRows();
    const inc = r.filter(x => x.type === 'income').reduce((s, x) => s + x.amount, 0);
    const out = r.filter(x => x.type === 'expense').reduce((s, x) => s + x.amount, 0);
    const fm = focusMonth(y, months), cur = months[fm], prev = fm > 0 ? months[fm - 1] : null;
    const net = cur.i - cur.e;
    const start = Math.max(0, months.findIndex(m => m.i || m.e)), last = months.slice(start <= fm ? start : 0, fm + 1); let run = 0;
    const cum = last.map(m => (run += m.i - m.e));
    const spark = sparkPath(cum);
    q('#kb-hero').innerHTML = `
      <div class="ko-kpi ko-kpi--hero">
        <span class="ko-label">Überschuss ${y}</span>
        <span class="ko-kpi__value num" id="kb-hero-v">${money2(inc - out)}</span>
        <div class="ko-kpi__foot"><span class="ko-delta ${net > 0 ? 'ko-delta--up' : net < 0 ? 'ko-delta--down' : 'ko-delta--flat'}">${signed(net)}</span>im ${MONTH[fm]} · ${money0(inc)} rein, ${money0(out)} raus</div>
        ${spark ? `<svg class="ko-kpi__spark" viewBox="0 0 300 36" preserveAspectRatio="none" aria-hidden="true"><path class="kb-spark" d="${spark}" fill="none" stroke="var(--chart-1)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>` : ''}
      </div>`;
    countUp(q('#kb-hero-v'), 'hero' + y, inc - out);
    const sp = q('#kb-hero .kb-spark');
    if (sp && !counted.has('spark' + y)) { counted.add('spark' + y); if (!reduce()) { const l = sp.getTotalLength(); sp.style.strokeDasharray = l; sp.style.setProperty('--ko-len', l); sp.style.animation = 'ko-draw var(--duration-chart) var(--ease-out) both'; } }

    // Einnahmen: Vergleich mit Vormonat
    const di = prev ? cur.i - prev.i : null;
    const incFoot = prev
      ? `<span class="ko-delta ${di > 0 ? 'ko-delta--up' : di < 0 ? 'ko-delta--down' : 'ko-delta--flat'}">${signed(di)}</span>ggü. ${MONTH[fm - 1]}`
      : `<span class="ko-delta ko-delta--flat">${cur.ni}</span>${cur.ni === 1 ? 'Zahlung' : 'Zahlungen'}`;
    // Ausgaben: Vergleich mit dem Schnitt der Monate davor (ab dem ersten Monat mit Buchungen)
    const first = months.findIndex(m => m.i || m.e);
    const before = first >= 0 && first < fm ? months.slice(first, fm) : [];
    const avg = before.length ? before.reduce((s, m) => s + m.e, 0) / before.length : 0;
    let outFoot = `<span class="ko-delta ko-delta--flat">${cur.ne}</span>${cur.ne === 1 ? 'Ausgabe' : 'Ausgaben'}`;
    if (avg > 0) {
      const pct = Math.round((cur.e - avg) / avg * 100);
      outFoot = pct === 0 ? '<span class="ko-delta ko-delta--flat">± 0 %</span>wie im Ø'
        : `<span class="ko-delta ${pct > 0 ? 'ko-delta--down' : 'ko-delta--up'}">${pct > 0 ? '+' : '−'} ${Math.abs(pct)} %</span>${pct > 0 ? 'über' : 'unter'} Ø (${money0(avg)})`;
    }
    // Offene Rechnungen
    const inv = invoices();
    let open = 0, overdue = 0, openN = 0, overdueN = 0;
    for (const v of inv || []) { if (!v.x.number || v.cancelled || v.remaining <= 0) continue; open += v.remaining; openN++; if (v.overdue) { overdue += v.remaining; overdueN++; } }
    const openFoot = !inv ? 'wird geladen …' : overdueN
      ? `<span class="ko-delta ko-delta--down">${overdueN} überfällig</span>${money0(overdue)}`
      : `<span class="ko-delta ko-delta--flat">${openN}</span>${openN === 1 ? 'Rechnung, nichts überfällig' : 'Rechnungen, nichts überfällig'}`;
    // Steuerrücklage
    let resCard = '';
    if (reserve && reserve.year === y) {
      const goal = Math.max(0, reserve.owed || 0), saved = Math.max(0, goal - (reserve.stillOpen || 0)), pct = goal ? Math.min(100, Math.round(saved / goal * 100)) : 0;
      const rm = +reserve.month.slice(5, 7) - 1, rate = Math.round((reserve.rate || 0) * 100);
      resCard = `<button type="button" class="ko-kpi kb-kpi" data-kb-go="taxes" style="animation-delay:240ms">
        <span class="ko-label">Zurücklegen ${MON[rm]}.</span>
        <span class="ko-kpi__value num" id="kb-k-res">${money2(reserve.monthReserve || 0)}</span>
        ${goal ? `<div class="ko-progress" role="progressbar" aria-label="Steuerrücklage" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>` : ''}
        <div class="ko-kpi__foot">${goal ? `${money0(saved)} von ${money0(goal)} fürs Jahr zurückgelegt` : `${rate} % jeder Einnahme für die Steuer`}</div>
      </button>`;
    }
    q('#kb-kpis').innerHTML = `
      <button type="button" class="ko-kpi kb-kpi" data-kb-go="entries" style="animation-delay:80ms">
        <span class="ko-label">Einnahmen ${MON[fm]}.</span>
        <span class="ko-kpi__value num kb-pos" id="kb-k-in">${money2(cur.i)}</span>
        <div class="ko-kpi__foot">${incFoot}</div>
      </button>
      <button type="button" class="ko-kpi kb-kpi" data-kb-go="entries" style="animation-delay:160ms">
        <span class="ko-label">Ausgaben ${MON[fm]}.</span>
        <span class="ko-kpi__value num" id="kb-k-out">${money2(cur.e)}</span>
        <div class="ko-kpi__foot">${outFoot}</div>
      </button>
      ${resCard}
      <button type="button" class="ko-kpi kb-kpi" data-kb-go="invoices" style="animation-delay:320ms">
        <span class="ko-label">Offene Rechnungen</span>
        <span class="ko-kpi__value num" id="kb-k-open">${money2(open)}</span>
        <div class="ko-kpi__foot">${openFoot}</div>
      </button>`;
    q('#kb-kpis').classList.toggle('kb-kpis--4', !!resCard);
    countUp(q('#kb-k-in'), `in${y}-${fm}`, cur.i);
    countUp(q('#kb-k-out'), `out${y}-${fm}`, cur.e);
    if (resCard) countUp(q('#kb-k-res'), 'res' + reserve.month, reserve.monthReserve || 0);
    if (inv) countUp(q('#kb-k-open'), 'open', open);
  }
  function sparkPath(vals) {
    if (vals.length < 2) return '';
    const min = Math.min(0, ...vals), max = Math.max(...vals), span = max - min || 1;
    return vals.map((v, i) => `${i ? 'L' : 'M'}${(i / (vals.length - 1) * 300).toFixed(1)} ${(32 - (v - min) / span * 28).toFixed(1)}`).join(' ');
  }

  // Zu erledigen
  function renderTodo(y) {
    const now = today(), items = [];
    const inv = invoices() || [];
    for (const v of inv.filter(v => v.x.number && !v.cancelled && v.remaining > 0 && v.overdue).sort((a, b) => a.d.dueDate.localeCompare(b.d.dueDate))) {
      const n = days(v.d.dueDate, now), what = v.x.kind === 'advance' ? 'Anzahlung' : v.x.kind === 'final' ? 'Schlussrechnung' : 'Rechnung';
      items.push({ tone: 'bad', ic: 'invoice', text: `${what} von ${h(v.d.customer)} ist ${n === 1 ? 'einen Tag' : n + ' Tage'} überfällig.`, sub: `${h(v.x.number)} · ${money2(v.remaining)}`, act: 'Ansehen', go: 'invoices' });
    }
    if (bank && !bank.bankOff) {
      const open = (bank.transactions || []).filter(t => t.status === 'open');
      if (open.length) {
        const names = [...new Set(open.map(t => t.title || t.party || t.what).filter(Boolean))].slice(0, 2);
        items.push({ tone: 'warn', ic: 'bank', text: open.length === 1 ? 'Ein Bankumsatz braucht einen Blick.' : `${open.length} Bankumsätze brauchen einen Blick.`, sub: names.map(h).join(', '), act: 'Ansehen', go: 'bank' });
      }
    }
    const missing = yearRows().filter(x => x.type === 'expense' && !x.file_name && !String(x.id).startsWith('invpay:') && !String(x.id).startsWith('payment:'));
    if (missing.length) items.push({ tone: 'warn', ic: 'receipt', text: missing.length === 1 ? 'Zu einer Ausgabe fehlt noch der Beleg.' : `Zu ${missing.length} Ausgaben fehlt noch der Beleg.`, sub: `zusammen ${money2(missing.reduce((s, x) => s + x.amount, 0))}`, act: 'Belege zuordnen', go: 'receipts' });
    const drafts = inv.filter(v => !v.x.number && !v.d.historical).sort((a, b) => String(a.x.created).localeCompare(String(b.x.created)));
    if (drafts.length === 1) {
      const v = drafts[0], n = v.x.created ? days(String(v.x.created).slice(0, 10), now) : 0;
      items.push({ tone: '', ic: 'draft', text: n > 0 ? `Ein Rechnungsentwurf wartet seit ${n === 1 ? 'einem Tag' : n + ' Tagen'}.` : 'Ein Rechnungsentwurf wartet aufs Ausstellen.', sub: `${h(v.d.customer)} · ${money2(v.x.total)}`, act: 'Öffnen', go: 'invoices' });
    } else if (drafts.length > 1) {
      items.push({ tone: '', ic: 'draft', text: `${drafts.length} Rechnungsentwürfe warten aufs Ausstellen.`, sub: drafts.slice(0, 2).map(v => h(v.d.customer)).join(', '), act: 'Öffnen', go: 'invoices' });
    }
    const finals = inv.filter(v => v.x.kind === 'advance' && v.x.status === 'paid' && !v.d.historical && typeof findFinalInvoice === 'function' && !findFinalInvoice(v.x));
    if (finals.length) items.push({ tone: '', ic: 'invoice', text: finals.length === 1 ? `Anzahlung von ${h(finals[0].d.customer)} ist bezahlt, die Schlussrechnung fehlt noch.` : `${finals.length} Anzahlungen sind bezahlt, die Schlussrechnungen fehlen noch.`, sub: finals.slice(0, 2).map(v => h(v.x.number)).join(', '), act: 'Öffnen', go: 'invoices' });

    const box = q('#kb-todo'), shown = items.slice(0, 5);
    box.innerHTML = `<div class="ko-group-head"><h3 id="kb-todo-h">Zu erledigen${items.length ? ` <span class="ko-count">${items.length}</span>` : ''}</h3></div>` + (items.length
      ? `<ul class="ko-todo">${shown.map((t, i) => `<li style="animation-delay:${i * 60}ms"><span class="ko-todo__icon ${t.tone ? 'ko-todo__icon--' + t.tone : ''}">${svg(t.ic)}</span><span class="ko-todo__text">${t.text}${t.sub ? `<small>${t.sub}</small>` : ''}</span><button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-kb-go="${t.go}">${t.act}</button></li>`).join('')}</ul>${items.length > shown.length ? `<p class="kb-small ko-subtle">${items.length - shown.length} weitere</p>` : ''}`
      : `<div class="ko-empty"><span class="ko-empty__mark">${svg('check')}</span><strong>Nichts zu klären.</strong><span>${bank && !bank.bankOff ? 'Die Bank wird viermal täglich abgeholt. Neues erscheint hier.' : 'Neue Rechnungen, Belege und Rückfragen erscheinen hier.'}</span></div>`);
  }

  // Kleinunternehmer-Grenzen
  function renderLimits(y) {
    const box = q('#kb-limits'), tax = typeof workspaceData !== 'undefined' ? workspaceData.tax : null;
    const head = `<div class="kb-limits__head"><h3 class="kb-h3" id="kb-limits-h">Kleinunternehmer-Grenzen</h3><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-kb-tax>${tax && tax.status === 'unconfigured' ? 'Einrichten' : 'Einstellungen'}</button></div>`;
    if (!tax || tax.year !== y) { box.innerHTML = head + '<p class="ko-muted kb-small">Wird geladen …</p>'; return; }
    if (tax.status === 'unconfigured') { box.innerHTML = head + '<p class="ko-muted kb-small">Noch nicht eingerichtet. Trag Gründungsjahr und Vorjahresumsatz ein, dann siehst du hier, wie viel Luft du bis zu den Grenzen hast.</p>'; return; }
    const meter = (label, value, limit, meaning, extra = '') => {
      const pct = Math.max(0, Math.min(100, value / limit * 100)), over = value > limit, warn = pct >= 80;
      return `<div class="ko-meter">
        <div class="kb-meter__top"><span>${label}</span><span class="num"><b>${money0(value)}</b> <span class="ko-muted">von ${money0(limit)}</span></span></div>
        <div class="ko-meter__track"><div class="ko-meter__fill${warn ? ' ko-meter__fill--warn' : ''}" style="width:${pct.toFixed(1)}%"></div></div>
        <div class="ko-meter__legend"><span>${meaning}</span><span>${over ? `<b class="kb-neg">${money0(value - limit)} drüber</b>` : `Noch ${money0(limit - value)} Luft`}</span></div>${extra}
      </div>`;
    };
    const small = 2500000, big = 10000000;
    const warnNext = tax.current >= small * 0.8 && tax.current <= small ? `<p class="kb-note">Bei weiteren ${money0(small - tax.current)} Umsatz überschreitest du die Grenze für ${y + 1}.</p>` : tax.current > small ? `<p class="kb-note">Für ${y + 1} fällt die Kleinunternehmerregelung damit voraussichtlich weg. Bitte steuerlich klären.</p>` : '';
    let html = head + meter(`Umsatz ${y}`, tax.current, small, `Zählt als Vorjahr für ${y + 1}`, warnNext);
    if (!tax.founding) html += meter('Laufendes Jahr', tax.current, big, `Ab ${money0(big)} endet der Status sofort`, tax.prior > small ? `<p class="kb-note kb-neg">Vorjahr ${y - 1}: ${money0(tax.prior)}, über ${money0(small)}.</p>` : `<p class="kb-small ko-subtle">Vorjahr ${y - 1}: ${money0(tax.prior)}</p>`);
    else html += `<p class="kb-small ko-subtle">Gründungsjahr: hier gilt die Grenze von ${money0(small)} schon im laufenden Jahr.</p>`;
    box.innerHTML = html + '<p class="kb-small ko-subtle">Zählt nur zugeordnete Zahlungen und ersetzt keine steuerliche Prüfung.</p>';
  }

  // Cashflow
  let view = 'line';
  function renderChart(y, months) {
    const now = today(), isNow = +now.slice(0, 4) === y, lastIdx = isNow ? +now.slice(5, 7) - 1 : 11;
    let first = months.findIndex(m => m.i || m.e); if (first < 0) first = Math.max(0, lastIdx - 5);
    first = Math.min(first, Math.max(0, lastIdx - 3));
    const idx = []; for (let i = first; i <= lastIdx; i++) idx.push(i);
    // Prognose: Schnitt der letzten drei abgeschlossenen Monate, bis Jahresende (höchstens drei Monate)
    const closed = idx.filter(i => i < lastIdx).slice(-3), avgNet = closed.length ? closed.reduce((s, i) => s + months[i].i - months[i].e, 0) / closed.length : 0;
    const fc = isNow && closed.length >= 2 ? Array.from({ length: Math.min(3, 11 - lastIdx) }, (_, k) => lastIdx + 1 + k) : [];
    q('#kb-chart-range').textContent = `${MON[idx[0]]} – ${MON[lastIdx]} ${y}` + (fc.length ? `, Prognose bis ${MON[fc[fc.length - 1]]}` : '');
    const W = Math.round(Math.max(300, Math.min(640, q('.kb-chart__box')?.clientWidth || 640))), H = W < 480 ? 200 : 220, L = 48, R = 10, T = 12, B = 26;
    const el = q('#kb-chart-svg'), lg = q('#kb-chart-legend'), tip = q('#kb-tip');
    tip.hidden = true; el.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const short = c => { const e = c / 100, a = Math.abs(e); return a >= 1000 ? (e / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' k' : Math.round(e).toLocaleString('de-DE'); };
    const nice = v => { if (v <= 0) return 10000; const p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
    const grid = (lo, hi) => { let s = ''; for (let g = 0; g <= 4; g++) { const v = lo + (hi - lo) * g / 4, yy = H - B - (H - T - B) * g / 4; s += `<line class="grid${v === 0 && lo < 0 ? ' kb-zero' : ''}" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="axis" x="${L - 8}" y="${yy + 4}" text-anchor="end">${short(v)}</text>`; } return s; };
    const all = idx.concat(fc), n = all.length;
    const xs = i => L + (W - L - R) * (n === 1 ? 0.5 : i / (n - 1));
    const detail = i => { const m = months[i]; return `<div class="ko-label">${MONTH[i]} ${y}</div><div class="kb-tip__row"><span>Einnahmen</span><b class="num kb-pos">${money2(m.i)}</b></div><div class="kb-tip__row"><span>Ausgaben</span><b class="num">${money2(m.e)}</b></div><div class="kb-tip__row"><span>Überschuss</span><b class="num">${money2(m.i - m.e)}</b></div>`; };
    let s = '', tips = [];
    if (view === 'line') {
      let run = 0; const cum = idx.map(i => (run += months[i].i - months[i].e));
      const fcv = fc.map((_, k) => run + avgNet * (k + 1));
      const vals = cum.concat(fcv), lo0 = Math.min(0, ...vals), hi0 = Math.max(0, ...vals);
      const stepV = nice((hi0 - lo0) / 4 || 10000), lo = Math.floor(lo0 / stepV) * stepV, hi = lo + stepV * 4 >= hi0 ? lo + stepV * 4 : Math.ceil(hi0 / stepV) * stepV;
      const yv = v => H - B - (H - T - B) * (v - lo) / (hi - lo || 1), base = yv(Math.max(lo, Math.min(hi, 0)));
      const pts = cum.map((v, k) => [xs(k), yv(v)]);
      const d = 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
      const area = pts.length > 1 ? `${d} L${pts[pts.length - 1][0].toFixed(1)} ${base} L${pts[0][0].toFixed(1)} ${base}Z` : '';
      s = grid(lo, hi) + (area ? `<path class="area-1" d="${area}"/>` : '');
      if (fc.length) { const fp = [pts[pts.length - 1]].concat(fcv.map((v, k) => [xs(idx.length + k), yv(v)])); s += `<path class="line-2" d="M${fp.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L')}"/>`; }
      s += `<path class="line-1" id="kb-line" d="${d}"/>`;
      all.forEach((m, k) => { s += `<text class="axis" x="${xs(k)}" y="${H - 6}" text-anchor="middle">${MON[m]}</text>`; });
      pts.forEach((p, k) => { s += `<circle class="dot" cx="${p[0]}" cy="${p[1]}" r="4"/>`; tips.push({ x: p[0], y: p[1], html: detail(idx[k]) + `<div class="kb-tip__row"><span>Seit ${MON[idx[0]]}</span><b class="num">${money2(cum[k])}</b></div>` }); });
      fcv.forEach((v, k) => tips.push({ x: xs(idx.length + k), y: yv(v), html: `<div class="ko-label">${MONTH[fc[k]]} ${y} · Prognose</div><div class="kb-tip__row"><span>Überschuss bis dahin</span><b class="num">${money2(v)}</b></div><div class="kb-tip__row ko-subtle"><span>Schnitt der letzten ${closed.length} Monate</span></div>` }));
      lg.innerHTML = `<span><i style="background:var(--chart-1)"></i>Überschuss seit ${MON[idx[0]]}</span>${fc.length ? '<span><i style="background:var(--chart-3)"></i>Prognose</span>' : ''}`;
    } else {
      const hi = nice(Math.max(...idx.map(i => Math.max(months[i].i, months[i].e))) / 4 || 2500) * 4;
      const yv = v => H - B - (H - T - B) * v / hi, step = (W - L - R) / idx.length, bw = Math.max(6, Math.min(16, step / 3));
      s = grid(0, hi);
      idx.forEach((m, k) => {
        const cx = L + step * k + step / 2, a = months[m];
        s += `<rect class="bar-in" x="${cx - bw - 2}" y="${yv(a.i)}" width="${bw}" height="${H - B - yv(a.i)}" rx="4" style="animation-delay:${k * 50}ms"/>`;
        s += `<rect class="bar-out" x="${cx + 2}" y="${yv(a.e)}" width="${bw}" height="${H - B - yv(a.e)}" rx="4" style="animation-delay:${k * 50 + 25}ms"/>`;
        s += `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${MON[m]}</text>`;
        tips.push({ x: cx, y: yv(Math.max(a.i, a.e)), html: detail(m) });
      });
      lg.innerHTML = '<span><i style="background:var(--positive)"></i>Einnahmen</span><span><i style="background:var(--chart-2)"></i>Ausgaben</span>';
    }
    // Trefferflächen für Maus und Finger
    const hw = (W - L - R) / Math.max(1, view === 'line' ? n - 1 || 1 : idx.length);
    tips.forEach((t, k) => { s += `<rect class="kb-hit" x="${(t.x - hw / 2).toFixed(1)}" y="${T}" width="${hw.toFixed(1)}" height="${H - T - B}" data-k="${k}"/>`; });
    el.innerHTML = s;
    const line = q('#kb-line');
    if (line) { const len = line.getTotalLength(); line.style.setProperty('--ko-len', len); line.style.strokeDasharray = len; }
    el.querySelectorAll('.kb-hit').forEach(r => {
      const show = () => {
        const t = tips[+r.dataset.k], box = el.getBoundingClientRect(), sc = box.width / W;
        tip.innerHTML = t.html; tip.hidden = false;
        const tw = tip.offsetWidth, x = Math.max(0, Math.min(box.width - tw, t.x * sc - tw / 2));
        tip.style.left = x + 'px'; tip.style.top = Math.max(0, t.y * sc - tip.offsetHeight - 12) + 'px';
        el.querySelectorAll('.kb-hit').forEach(o => o.classList.toggle('on', o === r));
      };
      r.addEventListener('mouseenter', show); r.addEventListener('click', show);
    });
    el.onmouseleave = () => { tip.hidden = true; el.querySelectorAll('.kb-hit.on').forEach(o => o.classList.remove('on')); };
  }
  dash.addEventListener('click', e => {
    const v = e.target.closest('[data-kb-view]');
    if (v) { view = v.dataset.kbView; dash.querySelectorAll('[data-kb-view]').forEach(b => b.setAttribute('aria-pressed', String(b === v))); paint(); return; }
    const g = e.target.closest('[data-kb-go]');
    if (g) { if (g.dataset.kbGo === 'taxes' && typeof navigate === 'function') navigate('taxes'); else go(g.dataset.kbGo); return; }
    if (e.target.closest('[data-kb-tax]')) q('#taxsettings')?.click();
  });

  function paint() {
    if (typeof year !== 'function') return;
    const y = year(), months = monthly(yearRows());
    try { renderKpis(y, months); } catch (e) { console.error('Übersicht: Kennzahlen', e); }
    try { renderTodo(y); } catch (e) { console.error('Übersicht: Zu erledigen', e); }
    try { renderLimits(y); } catch (e) { console.error('Übersicht: Grenzen', e); }
    try { renderChart(y, months); } catch (e) { console.error('Übersicht: Cashflow', e); }
  }
  let queued = false;
  function schedule() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; paint(); }); }

  // An bestehende Abläufe anhängen, ohne sie zu verändern.
  const baseRender = render;
  render = function () { const r = baseRender.apply(this, arguments); schedule(); return r; };
  if (typeof renderWorkspace === 'function') { const baseWs = renderWorkspace; renderWorkspace = function () { const r = baseWs.apply(this, arguments); schedule(); return r; }; }
  const list = q('#invoicelist'); if (list) new MutationObserver(schedule).observe(list, { childList: true });
  if (typeof navigate === 'function') { const baseNav = navigate; navigate = function (p) { const r = baseNav.apply(this, arguments); if (p === 'overview') loadExtras(); return r; }; }
  q('#year')?.addEventListener('change', () => { loadExtras(); schedule(); });
  let rw = 0; addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(schedule, 150); });
  loadExtras();
  schedule();
})();
