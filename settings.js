// Einstellungen: eine ruhige Seite für alles, was man selten braucht.
// Module tragen sich über window.klarbuchSettings ein, statt eigene Leistenknöpfe anzuhängen:
// (window.klarbuchSettings ||= []).push({id, group, order, title, status:()=>Text|Promise<Text>, open:()=>…, action:'Öffnen'})
// Nur Darstellung und Navigation; Daten werden hier nicht verändert.
(() => {
  const registry = (window.klarbuchSettings ||= []);
  const q = s => document.querySelector(s);
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const environment = document.body.dataset.environment;
  const gear = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  // Gruppen wie im Designsystem: Ich & Marken · Verbindungen · System. Die alten Gruppen der Module werden zugeordnet.
  const groups = [['me', 'Ich & Marken'], ['connect', 'Verbindungen'], ['system', 'System']];
  const groupOf = x => ({ backup: 'system', sender: 'me', brands: 'me', smallbusiness: 'me', historical: 'me', bank: 'connect', stripe: 'connect', mail: 'connect', 'online-billing': 'connect' })[x.id]
    || ({ invoices: 'me', data: 'connect' })[x.group] || 'system';
  const orderOf = x => ({ sender: 1, brands: 2, smallbusiness: 3, historical: 4, bank: 1, stripe: 2, mail: 3, 'online-billing': 4, backup: 1, environment: 2, assets: 3, history: 4, guide: 9 })[x.id] ?? 50 + (x.order ?? 0);
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    sender: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    brands: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    smallbusiness: '<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
    historical: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 18v-6M9 15h6"/>',
    bank: '<path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18"/>',
    stripe: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    mail: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    'online-billing': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    backup: '<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1zM10 12h4"/>',
    environment: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>',
    assets: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    guide: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    other: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>'
  };
  const chevron = svg('<path d="M9 6l6 6-6 6"/>');
  const palette = svg('<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20c1 0 1.5-.8 1.5-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a6 6 0 0 0 6-6c0-4.9-4.5-8.6-10-8.6z"/>');
  // Kurzer Status rechts (drei bis vier Wörter) aus dem ausführlichen Status-Text der Module.
  const shortState = (id, text) => {
    const t = String(text || '');
    if (!t) return ['', ''];
    if (/fehl|Fehler|abgelaufen/i.test(t) && !/fehlt noch/i.test(t)) return ['Prüfen', 'bad'];
    if (/bitte prüfen|Neu anmelden|erneuern/i.test(t)) return ['Bitte prüfen', 'warn'];
    if (id === 'environment') { const m = t.match(/in: (.+?)\.?$/); const n = m ? m[1] : ''; return [n || 'Live', /test/i.test(n) ? 'warn' : '']; }
    if (id === 'smallbusiness') { const n = t.match(/([\d.]+,\d\d) € [^/]*\/ ([\d.]+,\d\d) €/); if (n) { const a = +n[1].replace(/\./g, '').replace(',', '.'), b = +n[2].replace(/\./g, '').replace(',', '.'); return [Math.round(a / b * 100) + ' % genutzt', a / b >= 0.9 ? 'warn' : '']; } }
    if (/noch nicht (verbunden|eingerichtet)|Noch nicht/i.test(t)) return ['Nicht verbunden', 'muted'];
    if (/keinen Bankabruf/i.test(t)) return ['Aus in Test', 'muted'];
    if (/verbunden/i.test(t)) return ['Verbunden', 'ok'];
    const time = t.match(/(\d\d\.\d\d\.\d{4}),? (\d\d:\d\d)/); if (time) { const today = new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }); return [(time[1] === today ? 'Heute ' : time[1].slice(0, 6) + ' ') + time[2], '']; }
    const count = t.match(/^(\d+) (Markenprofile?|Marken)/); if (count) return [count[1] + (count[1] === '1' ? ' Marke' : ' Marken'), ''];
    return ['', ''];
  };
  const money = v => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' }).format(v || 0);

  // Eigene Ansicht wie bei den Steuern.
  const section = document.createElement('section');
  section.id = 'settings'; section.className = 'hide';
  q('main').insertBefore(section, q('main footer'));

  const button = mobile => {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.page = 'settings'; b.className = 'settingsbutton';
    b.title = 'Einstellungen'; b.setAttribute('aria-label', 'Einstellungen');
    b.innerHTML = `<span class="ico">${gear}</span><span class="navtext">Einstellungen</span>`;
    return b;
  };
  q('aside .sidebarbottom')?.prepend(button(false));
  q('.navmobile')?.append(button(true));

  const previous = navigate;
  navigate = p => {
    section.classList.toggle('hide', p !== 'settings');
    if (p !== 'settings') { previous(p); return; }
    previous('overview');
    q('#overview').classList.add('hide');
    section.classList.remove('hide');
    page = 'settings';
    q('#title').textContent = 'Einstellungen';
    q('#subtitle').textContent = 'Verbindungen, Absender und Umgebung an einem Ort.';
    q('#crumb').textContent = 'Einstellungen';
    q('#add').classList.add('hide'); q('#export').classList.add('hide');
    render();
  };

  // Aktive Markierung und Seitenkennung nach jedem Seitenwechsel, auch für Steuern und Online-Abrechnung.
  const sync = () => {
    if (typeof page === 'undefined') return;
    document.body.dataset.page = page;
    const current = ['guide', 'online-billing', 'history', 'assets'].includes(page) ? 'settings' : page;
    document.querySelectorAll('[data-page]').forEach(b => { if (b.closest('aside,.navmobile')) b.classList.toggle('active', b.dataset.page === current); });
  };
  const crumb = q('#crumb');
  if (crumb) new MutationObserver(sync).observe(crumb, { childList: true, characterData: true, subtree: true });
  document.addEventListener('click', e => { if (e.target.closest('[data-page]')) queueMicrotask(sync); });
  sync();

  // Bereiche, die Klarbuch selbst mitbringt.
  const add = item => registry.push(item);
  if (q('#senderdialog')) add({ id: 'sender', group: 'invoices', order: 10, title: 'Absenderdaten', status: () => 'Name, Anschrift, Steuernummer und Bankverbindung auf deinen Rechnungen.', open: () => q('#senderbutton')?.click() });
  if (q('#taxsettings')) add({ id: 'smallbusiness', group: 'general', order: 10, title: 'Kleinunternehmer-Grenzen', status: () => { const box = q('#taxstatus'); let t = ''; for (const n of box?.childNodes || []) { if (n.nodeType === 1 && n.matches('.meter,div,p')) break; t += n.textContent; } t = t.replace(/\s+/g, ' ').trim(); return t && !/geladen/.test(t) ? t + '.' : 'Umsatzgrenzen nach § 19 UStG einrichten und im Blick behalten.'; }, open: () => q('#taxsettings')?.click() });
  if (q('#assets')) add({ id: 'assets', group: 'records', order: 10, title: 'Anlagen', status: () => 'Teure Anschaffungen wie Kamera oder Objektive, die über mehrere Jahre abgeschrieben werden.', open: () => { const b = document.querySelector('aside nav.nav [data-page="assets"]'); b ? b.click() : navigate('assets'); } });
  if (q('#history')) add({ id: 'history', group: 'records', order: 20, title: 'Historie', status: () => 'Protokoll aller Änderungen: wer wann was angelegt, versendet oder geändert hat.', open: () => { const b = document.querySelector('aside nav.nav [data-page="history"]'); b ? b.click() : navigate('history'); } });
  if (q('#guide')) add({ id: 'guide', group: 'general', order: 20, title: 'Anleitung', status: () => 'Schritt für Schritt erklärt: Buchungen, Rechnungen und Berichte.', open: () => navigate('guide') });
  add({ id: 'mail', group: 'data', title: 'Gmail-Belege', status: async () => { const r = await fetch('/api/local/mail-receipts'); if (!r.ok) return 'Belege per E-Mail abholen.'; const m = await r.json(); if (!m.enabled || !m.passwordStored) return 'Noch nicht eingerichtet. Belege aus dem Postfach automatisch abholen.'; if (m.lastError) return 'Fehler beim letzten Abruf: ' + m.lastError; return (m.inbox ? 'Ganzer Posteingang mit Vorfilter' : 'Label „' + (m.folder || 'Klarbuch') + '“') + (m.lastRun ? ' · zuletzt ' + new Date(m.lastRun).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }) : '') + '.'; }, open: () => navigate('receipts') });
  const environments = [...document.querySelectorAll('aside .environmentmenu a')];
  if (environments.length) add({ id: 'environment', group: 'general', order: 30, title: 'Umgebung wechseln', status: () => 'Du arbeitest gerade in: ' + (environments.find(a => a.getAttribute('aria-current') === 'page')?.querySelector('strong')?.textContent || 'Buchhaltung') + '.', links: environments.map(a => ({ href: a.href, label: a.querySelector('strong')?.textContent || a.textContent, note: a.querySelector('small')?.textContent || '', current: a.getAttribute('aria-current') === 'page' })) });

  let renderId = 0;
  function render() {
    const id = ++renderId;
    const seen = new Set();
    const items = registry.filter(x => x && x.id && !seen.has(x.id) && seen.add(x.id) && (!x.environments || x.environments.includes(environment)));
    const theme = window.klarbuchTheme, mode = theme?.mode ? theme.mode() : (theme?.get() || 'dark');
    const row = x => {
      const tag = x.links ? 'div' : 'button';
      return `<${tag} ${tag === 'button' ? `type="button" data-setting-open="${h(x.id)}" aria-label="${h(x.title)} öffnen"` : ''} class="ko-setrow st2-row" data-setting="${h(x.id)}"><span class="ko-todo__icon">${svg(ICON[x.id] || ICON.other)}</span><span class="ko-setrow__title">${h(x.title)}<small data-status>${h(typeof x.status === 'string' ? x.status : '')}</small></span><span class="ko-setrow__state" data-state></span>${x.links ? '<span></span>' : chevron}</${tag}>${x.links ? `<div class="st2-links">${x.links.map(l => `<a class="ko-btn ko-btn--secondary ko-btn--sm" href="${h(l.href)}"${l.current ? ' aria-current="page"' : ''}>${h(l.label)}${l.note ? ` <small>${h(l.note)}</small>` : ''}</a>`).join('')}</div>` : ''}`;
    };
    const list = items.filter(x => x.id !== 'theme');
    section.innerHTML = `<div class="ko-settings st2">
      <section class="ko-card ko-usage st2-usage" id="st2-usage" hidden></section>
      ${theme ? `<section class="ko-card st2-theme"><span class="st2-theme__label"><span class="ko-todo__icon">${palette}</span>Darstellung</span><div class="ko-segment" role="group" aria-label="Darstellung">${[['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']].map(([k, l]) => `<button type="button" data-st2-theme="${k}" aria-pressed="${mode === k}">${l}</button>`).join('')}</div></section>` : ''}
      ${groups.map(([key, label]) => { const g = list.filter(x => groupOf(x) === key).sort((a, b) => orderOf(a) - orderOf(b)); return g.length ? `<div class="st2-group"><h3 class="st2-group__title">${h(label)}</h3><div class="ko-setgroup">${g.map(row).join('')}</div></div>` : ''; }).join('')}
    </div>`;
    for (const x of list) {
      const el = section.querySelector(`[data-setting="${CSS.escape(x.id)}"]`); if (!el) continue;
      const put = text => { if (id !== renderId) return; el.querySelector('[data-status]').textContent = text || ''; const [st, tone] = x.state ? [x.state(text), ''] : shortState(x.id, text); const s = el.querySelector('[data-state]'); s.textContent = st || ''; s.className = 'ko-setrow__state' + (tone ? ' ko-setrow__state--' + tone : ''); };
      if (typeof x.status !== 'function') { put(x.status); continue; }
      Promise.resolve().then(() => x.status()).then(put).catch(() => put('Status gerade nicht abrufbar.'));
    }
    usage(id);
  }
  // KI-Verbrauch: Kosten des Monats, Aufrufe der letzten 14 Tage, Aufschlüsselung nach Zweck.
  async function usage(id) {
    let u; try { const r = await fetch('/api/local/ai/usage'); if (!r.ok) return; u = await r.json(); } catch { return; }
    const box = section.querySelector('#st2-usage'); if (id !== renderId || !box || !u?.month) return;
    const days = Array.isArray(u.days) ? u.days : [], max = Math.max(1, ...days.map(d => d.calls));
    const monthName = new Date((u.monthLabel || new Date().toISOString().slice(0, 7)) + '-15').toLocaleDateString('de-DE', { month: 'long' });
    const shades = [100, 60, 35, 20];
    box.innerHTML = `<div class="st2-usage__head"><div><h3 class="h3">KI-Verbrauch</h3><span class="ko-subtle">${h((u.models || []).map(m => m.replace(/^claude-/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/^./, c => c.toUpperCase())).join(', ') || 'Claude')} · letzte 14 Tage</span></div><div class="st2-usage__sum"><div class="kpi num">${money(u.month.usd)}</div><span class="ko-subtle">im ${h(monthName)} · ${u.month.calls} Aufrufe</span></div></div>
      ${days.length ? `<div class="ko-usage__bars" role="img" aria-label="Aufrufe pro Tag">${days.map((d, i) => `<span${i === days.length - 1 ? ' class="today"' : ''} style="height:${d.calls ? Math.max(6, Math.round(d.calls / max * 100)) : 2}%;animation-delay:${i * 30}ms" title="${new Date(d.day + 'T12:00:00Z').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}: ${d.calls} Aufrufe · ${money(d.usd)}"></span>`).join('')}</div>
      <div class="ko-meter__legend"><span>${new Date(days[0].day + 'T12:00:00Z').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}</span><span>Heute: ${u.today?.calls || 0} Aufrufe</span></div>` : ''}
      ${(u.features || []).length ? `<ul class="ko-ledger">${u.features.slice(0, 6).map((f, i) => `<li><i style="background:color-mix(in srgb, var(--ai) ${shades[Math.min(i, 3)]}%, var(--surface))"></i><span>${h(f.label)}</span><span class="num">${f.calls} · ${money(f.usd)}</span></li>`).join('')}</ul>` : '<p class="ko-subtle st2-usage__none">In diesem Monat noch keine KI-Aufrufe.</p>'}
      ${u.month.saved > 0.005 ? `<p class="ko-subtle st2-usage__saved">Zwischenspeicher und Sammelaufträge haben ${money(u.month.saved)} gespart.</p>` : ''}`;
    box.hidden = false;
  }
  section.addEventListener('click', e => {
    const t = e.target.closest('[data-st2-theme]'); if (!t) return;
    const theme = window.klarbuchTheme; if (!theme) return;
    const before = theme.get(); theme.set(t.dataset.st2Theme);
    section.querySelectorAll('[data-st2-theme]').forEach(b => b.setAttribute('aria-pressed', String(b === t)));
    if (typeof toast === 'function') toast('Gespeichert');
    if (theme.get() !== before) setTimeout(() => location.reload(), 250);
  });
  section.addEventListener('click', e => {
    const b = e.target.closest('[data-setting-open]'); if (!b) return;
    const item = registry.find(x => x?.id === b.dataset.settingOpen);
    try { item?.open?.(); } catch (err) { if (typeof toast === 'function') toast(err.message); }
  });
  // Beim Schließen eines Dialogs den Status auffrischen, falls die Einstellungen sichtbar sind.
  document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG' && !section.classList.contains('hide')) render(); }, true);
  window.klarbuchSettingsRender = () => { if (!section.classList.contains('hide')) render(); };
})();
