(() => {
  // Haiku-Helfer in der Oberfläche: Kategorie-Vorschlag im Buchungsdialog, Monats-Check im Monatsbericht,
  // Regelvorschläge unter Bankkonto. Alles nur Vorschläge; nichts wird ohne Klick gebucht.
  const q = s => document.querySelector(s);
  if (!q('main')) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const say = m => (typeof toast === 'function' ? toast(m) : console.log(m));
  const api = async (path, body) => {
    const r = await fetch('/api/local/assist/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.error || 'Das ging gerade nicht.');
    return d;
  };

  // ---------- 1. Kategorie-Vorschlag beim Buchen ----------
  const form = q('#entryform');
  if (form) {
    const cat = form.elements.category, cls = form.elements.classification, desc = form.elements.description, type = form.elements.type;
    const hint = document.createElement('small'); hint.className = 'assist-hint'; hint.setAttribute('aria-live', 'polite');
    cat.closest('label').append(hint);
    let touched = false, clsTouched = false, isNew = false, timer = 0, seq = 0, last = '';
    cat.addEventListener('change', e => { if (e.isTrusted) { touched = true; hint.textContent = ''; } });
    cls.addEventListener('change', e => { if (e.isTrusted) clsTouched = true; });
    if (typeof openForm === 'function') {
      const before = openForm;
      openForm = (id = null) => { before(id); isNew = !id; touched = false; clsTouched = false; last = ''; hint.textContent = ''; };
    }
    const run = async () => {
      const text = desc.value.trim(), key = type.value + '|' + text;
      if (!isNew || touched || text.length < 3 || key === last) return;
      last = key; const my = ++seq;
      try {
        const { suggestion: s } = await api('category', { type: type.value, description: text, amount: Number(form.elements.amount.value) || null, categories: [...cat.options].map(o => o.value) });
        if (my !== seq || touched || !s) { if (my === seq && !s) hint.textContent = ''; return; }
        if (![...cat.options].some(o => o.value === s.category)) return;
        cat.value = s.category;
        if (s.source === 'verlauf' && s.classification && !clsTouched && [...cls.options].some(o => o.value === s.classification)) cls.value = s.classification;
        hint.textContent = 'Vorschlag ' + (s.source === 'ki' ? 'von Claude' : 'aus deinen Buchungen') + (s.reason ? ': ' + s.reason : '');
      } catch { if (my === seq) hint.textContent = ''; }
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(run, 700); };
    desc.addEventListener('input', later); desc.addEventListener('change', run); type.addEventListener('change', () => { last = ''; later(); });
  }

  // ---------- 2. Monats-Check ----------
  const monthHost = q('#monthcontent');
  if (monthHost) {
    const box = document.createElement('div'); box.className = 'info assist-month'; box.id = 'assist-month';
    monthHost.after(box);
    const label = { hoch: 'Wichtig', mittel: 'Prüfen', niedrig: 'Hinweis' };
    let seq = 0;
    const render = (d, withAi) => {
      const items = d.items || [];
      box.innerHTML = `<div class="paneltitle"><h2>Monats-Check <span class="ko-badge ko-badge--ai">Claude</span></h2><div class="actions"><button class="ko-btn ko-btn--secondary ko-btn--sm" type="button" data-assist-ai>${withAi ? 'Erneut mit Claude prüfen' : 'Kategorien mit Claude prüfen'}</button></div></div>
        ${items.length ? `<ul class="assist-list">${items.map(it => `<li class="assist-${it.severity}"><span class="ko-badge ko-badge--${it.severity === 'hoch' ? 'overdue' : it.severity === 'mittel' ? 'open' : 'draft'}">${label[it.severity]}</span><div><strong>${esc(it.title)}</strong>${it.detail ? `<small>${esc(it.detail)}</small>` : ''}${it.entryIds?.length && it.entryIds.length <= 2 ? `<span class="assist-edit">${it.entryIds.map((id, i) => `<button class="ko-btn ko-btn--ghost ko-btn--sm" type="button" data-edit="${esc(id)}">${it.entryIds.length > 1 ? 'Buchung ' + (i + 1) : 'Bearbeiten'}</button>`).join('')}</span>` : ''}</div></li>`).join('')}</ul>`
          : `<p class="assist-ok"><span class="ko-badge ko-badge--done">Geprüft</span> ${d.entries ? 'Alles in Ordnung: Belege vollständig, keine Doppelbuchungen, keine fehlenden Abos.' : 'In diesem Monat gibt es noch keine Buchungen.'}</p>`}
        ${d.ai?.status === 'ok' && !d.ai.count ? '<p class="assist-sub">Claude hat bei den Kategorien nichts Auffälliges gefunden.</p>' : ''}
        ${d.ai?.text ? `<p class="assist-sub">${esc(d.ai.text)}</p>` : ''}`;
    };
    const load = async (withAi = false) => {
      const month = q('#reportmonth')?.value; if (!month) return;
      const my = ++seq;
      if (withAi) { const b = box.querySelector('[data-assist-ai]'); if (b) { b.disabled = true; b.textContent = 'Claude prüft …'; } } else box.innerHTML = '<p class="assist-sub">Monats-Check läuft …</p>';
      try { const d = await api('month-check?month=' + encodeURIComponent(month) + (withAi ? '&ai=1' : '')); if (my === seq) render(d, withAi); }
      catch (e) { if (my === seq) box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
    box.addEventListener('click', e => { if (e.target.closest('[data-assist-ai]')) load(true); });
    q('#reportmonth')?.addEventListener('change', () => load());
    if (typeof navigate === 'function') { const before = navigate; navigate = p => { before(p); if (p === 'month') load(); }; }
  }

  // ---------- 3. Regelvorschläge unter Bankkonto ----------
  const bankSection = q('#bank');
  if (bankSection) {
    const panel = document.createElement('div'); panel.className = 'panel assist-rules hide'; panel.id = 'assist-rules';
    bankSection.after(panel);
    let data = null;
    const kindText = r => r.kind === 'private' ? 'privat (nicht buchen)' : `${esc(r.category)}${r.share !== 100 ? ', ' + r.share + ' % geschäftlich' : ''}`;
    const render = () => {
      const visible = !bankSection.classList.contains('hide');
      if (!data || (!data.suggestions.length && !data.rules.length) || !visible) { panel.classList.add('hide'); return; }
      panel.classList.remove('hide');
      panel.innerHTML = `${data.suggestions.length ? `<h2>Feste Regeln vorschlagen</h2><p class="assist-sub">Diese Umsätze hast du mehrmals gleich zugeordnet. Mit einer Regel bucht Klarbuch sie künftig selbst, ohne KI. Du siehst danach eine Notiz und kannst jeden Umsatz wieder öffnen.</p>
        <ul class="assist-list">${data.suggestions.map(s => `<li><div><strong>${esc(s.label)}</strong> <small>${s.count}× als ${kindText(s)} gebucht${s.description ? ' („' + esc(s.description) + '“)' : ''}, zuletzt ${esc(s.last.split('-').reverse().join('.'))}, ${s.amounts.map(eur).join(', ')}</small></div>
          <span class="assist-edit"><button class="btn small primary" type="button" data-rule="accept" data-key="${esc(s.key)}" data-dir="${esc(s.direction)}">Regel anlegen</button><button class="btn small" type="button" data-rule="dismiss" data-key="${esc(s.key)}" data-dir="${esc(s.direction)}">Nicht fragen</button></span></li>`).join('')}</ul>` : ''}
        ${data.rules.length ? `<details class="assist-own"><summary>Deine Regeln (${data.rules.length})</summary><ul class="assist-list">${data.rules.map(r => `<li><div><strong>${esc(r.label)}</strong> <small>${r.direction === 'in' ? 'Eingang' : 'Abbuchung'} → ${kindText(r)}${r.description ? ' („' + esc(r.description) + '“)' : ''}</small></div><span class="assist-edit"><button class="btn small" type="button" data-rule="delete" data-key="${esc(r.key)}" data-dir="${esc(r.direction || 'out')}">Löschen</button></span></li>`).join('')}</ul></details>` : ''}`;
    };
    const load = async () => { try { data = await api('bank-rules'); } catch { data = null; } render(); };
    panel.addEventListener('click', async e => {
      const b = e.target.closest('[data-rule]'); if (!b) return;
      b.disabled = true;
      try {
        const out = await api('bank-rules', { action: b.dataset.rule, key: b.dataset.key, direction: b.dataset.dir });
        say(b.dataset.rule === 'accept' ? 'Regel angelegt' + (out.applied ? ', ' + out.applied + ' offene Umsätze haben jetzt diesen Vorschlag.' : '.') : b.dataset.rule === 'delete' ? 'Regel gelöscht.' : 'Wird nicht mehr vorgeschlagen.');
        await load();
      } catch (err) { say(err.message); b.disabled = false; }
    });
    new MutationObserver(() => { if (!bankSection.classList.contains('hide')) load(); else render(); }).observe(bankSection, { attributes: true, attributeFilter: ['class'] });
  }
})();
