// Neuer Aufbau des Rechnungs-Editors: Kunde zuerst, klare Abschnitte, Zahlungsziel per Klick
// und eine Live-Vorschau daneben. Verschiebt nur die vorhandenen Felder, damit Speichern,
// Markenprofile, Pakete und Anzahlungslogik unverändert weiterlaufen. In allen Umgebungen aktiv.
(() => {
  const dialog = document.querySelector('#invoicedialog'), form = document.querySelector('#invoiceform');
  if (!dialog || !form || !form.elements.customer) return;
  const grid = form.querySelector('.formgrid');
  const field = n => form.elements[n];
  const labelOf = n => field(n)?.closest('label');
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fire = el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  dialog.classList.add('ie-on');

  // Grundgerüst: Formular links, Vorschau rechts.
  const layout = document.createElement('div'); layout.className = 'ie-layout';
  const main = document.createElement('div'); main.className = 'ie-main';
  const aside = document.createElement('div'); aside.className = 'ie-preview'; aside.setAttribute('role', 'complementary'); aside.setAttribute('aria-label', 'Live-Vorschau der Rechnung');
  aside.innerHTML = '<div class="ie-previewhead"><span>Vorschau</span><small id="ie-previewstate">wird erstellt …</small></div><div class="ie-paper"><iframe id="ie-frame" sandbox="" title="Live-Vorschau des Rechnungsentwurfs" tabindex="-1"></iframe></div>';
  const stepper = document.createElement('ol'); stepper.className = 'ko-stepper ie-stepper'; stepper.setAttribute('aria-label', 'Status der Rechnung');
  stepper.innerHTML = ['Entwurf', 'Ausgestellt', 'Versendet', 'Bezahlt'].map((t, i) => `<li class="${i ? '' : 'current'}"${i ? '' : ' aria-current="step"'}><span class="dot">${i + 1}</span>${t}</li>`).join('');
  grid.before(stepper, layout); layout.append(main, aside); main.classList.add('ko-card');
  const section = (title, cls) => { const s = document.createElement('section'); s.className = 'ie-section ' + (cls || ''); s.innerHTML = `<h3>${title}</h3><div class="ie-fields"></div>`; main.append(s); return s.querySelector('.ie-fields'); };
  const move = (target, ...nodes) => nodes.filter(Boolean).forEach(n => target.append(n));

  // 1. Kunde
  const customer = section('Kunde');
  const picker = document.createElement('div'); picker.className = 'ie-picker wide';
  picker.innerHTML = '<label>Aus der Kundenakte übernehmen<input type="search" id="ie-customersearch" autocomplete="off" placeholder="Name oder E-Mail eingeben"></label><div class="ie-results" id="ie-results" role="listbox" aria-label="Gefundene Kunden"></div>';
  move(customer, picker, labelOf('customer'), labelOf('customerEmail'), labelOf('customerAddress'));
  labelOf('customerAddress')?.classList.add('wide');

  // 2. Leistung
  const service = section('Was wird abgerechnet?');
  const kinds = [['standard', 'Rechnung'], ['advance', 'Anzahlung'], ['final', 'Schlussrechnung']];
  const seg = document.createElement('div'); seg.className = 'ko-segment ie-segment wide'; seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Rechnungsart');
  seg.innerHTML = kinds.map(([v, l]) => `<button type="button" role="radio" data-ie-kind="${v}">${l}</button>`).join('');
  const kindLabel = labelOf('kind'); kindLabel.classList.add('ie-hidden');
  const brandLabel = document.querySelector('#invoicebrand')?.closest('label');
  const brandHint = brandLabel?.nextElementSibling?.tagName === 'P' ? brandLabel.nextElementSibling : null;
  const lines = document.querySelector('#invoicelines')?.parentElement;
  move(service, seg, kindLabel, brandLabel, brandHint, document.querySelector('#invoicelogopreview'), document.querySelector('#advanceselect'), lines);
  brandLabel?.classList.add('wide');
  // Marke als Chips (das Auswahlfeld bleibt im Formular und trägt den Wert)
  const brandSelect = document.querySelector('#invoicebrand');
  const brandChips = document.createElement('div'); brandChips.className = 'ie-chips ie-brandchips wide'; brandChips.setAttribute('role', 'group'); brandChips.setAttribute('aria-label', 'Marke');
  if (brandSelect && brandLabel) { brandLabel.after(brandChips); }
  const syncBrand = () => {
    if (!brandSelect || !brandLabel) return;
    const opts = [...brandSelect.options];
    brandLabel.classList.toggle('ie-brand-select', opts.length > 1 && opts.length <= 6);
    brandChips.hidden = !(opts.length > 1 && opts.length <= 6);
    brandChips.innerHTML = '<span>Marke</span>' + opts.map(o => `<button type="button" class="ko-tag" data-ie-brand="${h(o.value)}" aria-pressed="${o.value === brandSelect.value}">${h(o.textContent.trim())}</button>`).join('');
  };
  brandChips.addEventListener('click', e => { const b = e.target.closest('[data-ie-brand]'); if (!b || !brandSelect) return; brandSelect.value = b.dataset.ieBrand; fire(brandSelect); syncBrand(); });
  brandSelect?.addEventListener('change', syncBrand);
  if (brandSelect) new MutationObserver(syncBrand).observe(brandSelect, { childList: true });

  // 3. Termine
  const dates = section('Termine', 'ie-dates');
  move(dates, labelOf('date'), labelOf('serviceDate'), labelOf('dueDate'));
  const sd = labelOf('serviceDate'); if (sd?.firstChild?.nodeType === 3) sd.firstChild.textContent = 'Leistungsdatum (z. B. Shootingtag)';
  const chips = document.createElement('div'); chips.className = 'ie-chips wide'; chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Zahlungsziel');
  chips.innerHTML = '<span>Zahlbar innerhalb</span>' + [0, 7, 14, 30].map(d => `<button type="button" class="ko-tag" data-ie-days="${d}">${d ? d + ' Tage' : 'Sofort'}</button>`).join('');
  dates.append(chips);

  // 4. Seltener Gebrauchtes eingeklappt
  const more = document.createElement('details'); more.className = 'ie-more';
  more.innerHTML = '<summary>Texte und Absender anpassen</summary><div class="ie-fields"></div>';
  main.append(more);
  const moreFields = more.querySelector('.ie-fields');
  move(moreFields, labelOf('intro'), labelOf('note'), grid.querySelector(':scope > details'));
  [labelOf('intro'), labelOf('note')].forEach(l => l?.classList.add('wide'));

  // Alles, was andere Erweiterungen sonst noch ergänzt haben, bleibt sichtbar am Ende.
  if (grid.children.length) { grid.classList.add('ie-rest'); main.append(grid); } else grid.remove();

  // Rechnungsart als Umschalter
  const syncKind = () => seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.ieKind === field('kind').value)));
  seg.addEventListener('click', e => { const b = e.target.closest('[data-ie-kind]'); if (!b || field('kind').value === b.dataset.ieKind) return; field('kind').value = b.dataset.ieKind; fire(field('kind')); syncKind(); });
  field('kind').addEventListener('change', syncKind);

  // Zahlungsziel
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const syncChips = () => { const a = field('date').value, b = field('dueDate').value; const diff = a && b ? Math.round((new Date(b) - new Date(a)) / 864e5) : null; chips.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(+x.dataset.ieDays === diff))); };
  chips.addEventListener('click', e => { const b = e.target.closest('[data-ie-days]'); if (!b || !field('date').value) return; field('dueDate').value = addDays(field('date').value, +b.dataset.ieDays); fire(field('dueDate')); syncChips(); });
  ['date', 'dueDate'].forEach(n => field(n).addEventListener('change', syncChips));

  // Kunden aus der Kundenakte
  let customers = [];
  const loadCustomers = async () => {
    try {
      const r = await fetch('/api/local/crm', { headers: { Accept: 'application/json' } }); if (!r.ok) return;
      const seen = new Map();
      for (const p of (await r.json()).projects || []) {
        if (!p.name) continue;
        const key = (p.email || p.name).toLowerCase(), prev = seen.get(key);
        if (!prev || (p.updatedAt || '') > (prev.updatedAt || '')) seen.set(key, { name: p.name, email: p.email || prev?.email || '', address: p.address || prev?.address || '', updatedAt: p.updatedAt });
      }
      customers = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    } catch { customers = []; }
  };
  const results = picker.querySelector('#ie-results'), search = picker.querySelector('#ie-customersearch');
  const renderResults = () => {
    const q = search.value.trim().toLowerCase();
    const hits = q ? customers.filter(c => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)).slice(0, 6) : [];
    results.innerHTML = hits.map((c, i) => `<button type="button" role="option" data-ie-customer="${customers.indexOf(c)}"><strong>${h(c.name)}</strong><small>${h([c.email, c.address.split('\n')[0]].filter(Boolean).join(' · ') || 'Keine weiteren Angaben')}</small></button>`).join('') || (q ? '<p>Kein Kunde gefunden. Trage die Angaben einfach unten ein.</p>' : '');
  };
  search.addEventListener('input', renderResults);
  results.addEventListener('click', e => {
    const b = e.target.closest('[data-ie-customer]'); if (!b) return;
    const c = customers[+b.dataset.ieCustomer];
    field('customer').value = c.name; fire(field('customer'));
    if (c.address) { field('customerAddress').value = c.address; fire(field('customerAddress')); }
    if (c.email && field('customerEmail')) { field('customerEmail').value = c.email; fire(field('customerEmail')); }
    search.value = ''; results.innerHTML = ''; field('customer').focus();
  });

  // Live-Vorschau über denselben Vorschau-Endpunkt wie der Button „Rechnungsvorschau“
  const frame = aside.querySelector('#ie-frame'), state = aside.querySelector('#ie-previewstate');
  let timer = null, seq = 0; const paperEl = aside.querySelector('.ie-paper'); paperEl.classList.add('is-empty');
  paperEl.insertAdjacentHTML('beforeend', '<div class="ie-paperempty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8m-8 4h5"/></svg><span>Die Vorschau erscheint, sobald Kunde und eine Leistung eingetragen sind.</span></div>');
  const draftData = () => {
    const data = Object.fromEntries(invFields.map(k => [k, (form.elements[k]?.value || '').trim()]));
    data.items = invoiceItems();
    invoiceDelivery?.readDraft?.(data);
    data.advanceIds = [...document.querySelectorAll('[name=advanceId]:checked')].map(x => x.value);
    return data;
  };
  const refreshPreview = async () => {
    const mine = ++seq;
    if (!field('customer').value.trim() || !invoiceItems().some(i => i.description.trim())) { state.textContent = 'erscheint, sobald Kunde und Leistung eingetragen sind'; paperEl.classList.add('is-empty'); return; }
    state.textContent = 'wird aktualisiert …';
    try {
      let data; try { data = draftData(); } catch (e) { state.textContent = e.message || 'Bitte die Angaben vervollständigen'; return; }
      const r = await fetch('/api/local/invoice-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data, kind: field('kind').value }) });
      const v = await r.json(); if (mine !== seq) return;
      if (!r.ok) { state.textContent = v.error || 'Vorschau gerade nicht möglich'; return; }
      frame.srcdoc = v.html; paperEl.classList.remove('is-empty'); state.textContent = 'aktuell, ohne Rechnungsnummer';
    } catch { if (mine === seq) state.textContent = 'Vorschau gerade nicht möglich'; }
  };
  const queue = () => { clearTimeout(timer); timer = setTimeout(refreshPreview, 600); };
  form.addEventListener('input', queue); form.addEventListener('change', queue);
  document.querySelector('#invoicelines')?.addEventListener('click', () => setTimeout(queue, 50));

  // Vorschau passend in die Spalte skalieren
  const paper = aside.querySelector('.ie-paper');
  new ResizeObserver(() => { const s = Math.min(1, paper.clientWidth / 820); frame.style.transform = `scale(${s})`; paper.style.height = Math.round(1160 * s) + 'px'; }).observe(paper);

  // Beim Öffnen: Zustand aus den gesetzten Werten übernehmen
  new MutationObserver(() => {
    if (!dialog.open) return;
    syncKind(); syncChips(); syncBrand(); paperEl.classList.add('is-empty'); dialog.scrollTop = 0; form.scrollTop = 0; main.scrollTop = 0; search.value = ''; results.innerHTML = ''; frame.srcdoc = '';
    loadCustomers(); setTimeout(refreshPreview, 150);
  }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
})();
