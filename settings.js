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
  const groups = [['data', 'Zahlungen und Daten'], ['invoices', 'Rechnungen'], ['records', 'Verlauf und Anlagen'], ['general', 'Allgemein']];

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
  const environments = [...document.querySelectorAll('aside .environmentmenu a')];
  if (environments.length) add({ id: 'environment', group: 'general', order: 30, title: 'Umgebung wechseln', status: () => 'Du arbeitest gerade in: ' + (environments.find(a => a.getAttribute('aria-current') === 'page')?.querySelector('strong')?.textContent || 'Buchhaltung') + '.', links: environments.map(a => ({ href: a.href, label: a.querySelector('strong')?.textContent || a.textContent, note: a.querySelector('small')?.textContent || '', current: a.getAttribute('aria-current') === 'page' })) });

  let renderId = 0;
  function render() {
    const id = ++renderId;
    const seen = new Set();
    const items = registry.filter(x => x && x.id && !seen.has(x.id) && seen.add(x.id) && (!x.environments || x.environments.includes(environment)));
    section.innerHTML = groups.map(([key, label]) => {
      const list = items.filter(x => (x.group || 'general') === key).sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
      if (!list.length) return '';
      return `<div class="panel settings-group"><h2>${h(label)}</h2><ul class="settings-list">${list.map(x => `<li data-setting="${h(x.id)}"><div class="settings-text"><strong>${h(x.title)}</strong><p data-status>${h(typeof x.status === 'string' ? x.status : '')}</p></div>${x.links
        ? `<div class="settings-links">${x.links.map(l => `<a class="btn small" href="${h(l.href)}"${l.current ? ' aria-current="page"' : ''}><span>${h(l.label)}</span>${l.note ? `<small>${h(l.note)}</small>` : ''}</a>`).join('')}</div>`
        : `<button type="button" class="btn small" data-setting-open="${h(x.id)}" aria-label="${h(x.title)} öffnen">${h(x.action || 'Öffnen')}</button>`}</li>`).join('')}</ul></div>`;
    }).join('');
    for (const x of items) {
      if (typeof x.status !== 'function') continue;
      const target = section.querySelector(`[data-setting="${CSS.escape(x.id)}"] [data-status]`);
      Promise.resolve().then(() => x.status()).then(text => { if (id === renderId && target) target.textContent = text || ''; }).catch(() => { if (id === renderId && target) target.textContent = 'Status gerade nicht abrufbar.'; });
    }
  }
  section.addEventListener('click', e => {
    const b = e.target.closest('[data-setting-open]'); if (!b) return;
    const item = registry.find(x => x?.id === b.dataset.settingOpen);
    try { item?.open?.(); } catch (err) { if (typeof toast === 'function') toast(err.message); }
  });
  // Beim Schließen eines Dialogs den Status auffrischen, falls die Einstellungen sichtbar sind.
  document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG' && !section.classList.contains('hide')) render(); }, true);
  window.klarbuchSettingsRender = () => { if (!section.classList.contains('hide')) render(); };
})();
