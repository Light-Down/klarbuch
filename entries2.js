// Buchungen im Designsystem 2 (TransactionTable): Tabelle mit Badges und rechtsbündigen Beträgen,
// Filter als Segment, Suche mit Lupe, Summe der Auswahl; unter 640px Kartenliste.
// Erzeugt dieselben data-edit/data-delete-Knöpfe und Felder (#search, #filter) wie bisher.
(() => {
  if (typeof table !== 'function' || typeof render !== 'function') return;
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const de = iso => iso ? iso.split('-').reverse().join('.') : '';
  const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const IN = '<path d="M17 7 7 17M7 8v9h9"/>', OUT = '<path d="M7 17 17 7M8 7h9v9"/>', PEN = '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', X = '<path d="M18 6 6 18M6 6l12 12"/>', DOC = '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6"/>';
  const cls = x => x.classification === 'private' ? ' · Privat' : x.classification === 'asset' ? ' · Anlage' : '';
  const amt = x => `<span class="ko-amount num ${x.type === 'income' ? 'num--pos' : 'num--neg'}">${x.type === 'income' ? '+ ' : '− '}${eur(x.amount)}</span>`;
  const beleg = x => x.file_name ? `<a class="ko-badge ko-badge--done en2-file" href="/api/file/${encodeURIComponent(x.id)}" target="_blank" rel="noopener">Beleg</a>` : '<span class="ko-badge ko-badge--open">Beleg fehlt</span>';
  const acts = x => x.id.startsWith('invpay:') || x.id.startsWith('payment:') ? '<span class="en2-auto ko-subtle">aus Rechnung</span>' : `<span class="en2-acts"><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm ko-btn--icon" data-edit="${h(x.id)}" aria-label="${h(x.description)} bearbeiten" title="Bearbeiten">${ic(PEN)}</button><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm ko-btn--icon en2-del" data-delete="${h(x.id)}" aria-label="${h(x.description)} stornieren" title="Stornieren">${ic(X)}</button></span>`;
  let first = true;
  window.table = table = function (r, tools = true) {
    const anim = first; first = false;
    const delay = i => anim ? ` style="animation-delay:${Math.min(i, 14) * 40}ms"` : ' style="animation:none"';
    if (!r.length) return `<div class="ko-empty"><span class="ko-empty__mark">${ic(DOC)}</span><strong>${typeof search !== 'undefined' && search ? 'Nichts gefunden' : 'Noch keine Buchungen'}</strong>${typeof search !== 'undefined' && search ? 'Keine Buchung passt zur Suche.' : 'Erfasse deine erste Einnahme oder Ausgabe mit „Buchung hinzufügen“.'}</div>`;
    return `<table class="ko-table en2-table"><thead><tr><th>Datum</th><th>Beschreibung</th><th>Beleg</th><th class="is-num">Betrag</th>${tools ? '<th><span class="sr-only">Aktionen</span></th>' : ''}</tr></thead><tbody>${r.map((x, i) => `<tr${delay(i)}>
        <td class="num en2-date">${de(x.date)}</td>
        <td><div class="en2-desc"><span class="en2-ic ${x.type === 'income' ? 'is-in' : ''}">${ic(x.type === 'income' ? IN : OUT)}</span><div><div class="ko-table__title">${h(x.description)}</div><div class="ko-table__meta">${h(x.category)}${cls(x)}</div></div></div></td>
        <td>${beleg(x)}</td>
        <td class="is-num">${amt(x)}</td>${tools ? `<td class="en2-actcell">${acts(x)}</td>` : ''}</tr>`).join('')}</tbody></table>
      <ul class="ko-list en2-list">${r.map((x, i) => `<li${delay(i)}><span class="ko-list__icon en2-ic ${x.type === 'income' ? 'is-in' : ''}">${ic(x.type === 'income' ? IN : OUT)}</span><div class="en2-mid"><div class="ko-table__title">${h(x.description)}</div><div class="ko-table__meta">${de(x.date)} · ${h(x.category)}${cls(x)}</div></div><div class="ko-list__right">${amt(x)}${beleg(x)}</div>${tools && !(x.id.startsWith('invpay:') || x.id.startsWith('payment:')) ? `<div class="en2-lacts">${acts(x)}</div>` : ''}</li>`).join('')}</ul>`;
  };

  // Kopf der Buchungsliste: Segment statt Auswahlfeld, Suche mit Lupe, Summen der Auswahl
  const decorate = () => {
    const box = document.querySelector('#allentries'); if (!box || box.querySelector('.en2-toolbar')) return;
    const head = box.querySelector('.tableheader'), tools = box.querySelector('.tabletools'), sel = box.querySelector('#filter'), input = box.querySelector('#search');
    if (!head || !tools || !sel || !input) return;
    box.classList.add('ko-table-wrap', 'en2-wrap');
    const list = typeof rows === 'function' ? rows() : [];
    const q = (input.value || '').trim().toLowerCase(), f = sel.value;
    const shown = list.filter(x => (f === 'all' || x.type === f) && (!q || [x.description, x.category, x.note].join(' ').toLowerCase().includes(q)));
    const inc = shown.filter(x => x.type === 'income').reduce((s, x) => s + x.amount, 0), out = shown.filter(x => x.type === 'expense').reduce((s, x) => s + x.amount, 0);
    const missing = shown.filter(x => x.type === 'expense' && !x.file_name && !x.id.startsWith('invpay:') && !x.id.startsWith('payment:')).length;
    const n = { all: list.length, income: list.filter(x => x.type === 'income').length, expense: list.filter(x => x.type === 'expense').length };
    const bar = document.createElement('div'); bar.className = 'ko-toolbar en2-toolbar';
    bar.innerHTML = `<div class="ko-segment" role="group" aria-label="Art filtern">${[['all', 'Alle'], ['income', 'Einnahmen'], ['expense', 'Ausgaben']].map(([k, l]) => `<button type="button" data-en2-filter="${k}" aria-pressed="${f === k}">${l} <span class="ko-count">${n[k]}</span></button>`).join('')}</div><span class="en2-spacer"></span><label class="ko-search en2-search">${ic('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>')}</label>`;
    bar.querySelector('.en2-search').append(input);
    input.placeholder = 'Beschreibung oder Kategorie';
    const sum = document.createElement('div'); sum.className = 'en2-sum';
    sum.innerHTML = `<span>${shown.length === 1 ? '1 Buchung' : shown.length + ' Buchungen'}</span>${inc ? `<span>Einnahmen <b class="num num--pos">+ ${eur(inc)}</b></span>` : ''}${out ? `<span>Ausgaben <b class="num num--neg">− ${eur(out)}</b></span>` : ''}${inc && out ? `<span>Saldo <b class="num">${inc - out < 0 ? '− ' : ''}${eur(Math.abs(inc - out))}</b></span>` : ''}${missing ? `<span class="en2-miss">${missing} ohne Beleg</span>` : ''}`;
    sel.hidden = true; bar.append(sel);
    head.replaceWith(bar); tools.replaceWith(sum);
  };
  const orig = render;
  window.render = render = function (...a) { const out = orig.apply(this, a); try { decorate(); } catch (e) { console.warn(e); } return out; };
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-en2-filter]'); if (!b) return;
    const sel = document.querySelector('#filter'); if (!sel) return;
    sel.value = b.dataset.en2Filter; sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  try { if (typeof loaded === 'undefined' || loaded) render(); else decorate(); } catch { decorate(); }
})();
