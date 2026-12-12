// „Frag Klarbuch“ (Designsystem 2, AskKlarbuch): Feld in der Kopfleiste öffnet ein Gespräch über die eigenen Daten.
// Desktop: Panel rechts, Seite bleibt sichtbar. Handy: Blatt von unten. Liest nur, ändert nichts (POST /api/local/ask).
(() => {
  const q = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SPARK = svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>');
  const mark = `<span class="ko-ai__mark">${SPARK}</span>`;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const topbar = q('main header.topbar'); if (!topbar) return;

  // Ziele für „Quelle:“: Bereich und Seite.
  const VIEWS = {
    rechnungen: ['accounting', 'invoices', 'Rechnungen', '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'],
    buchungen: ['accounting', 'entries', 'Buchungen', '<path d="M3 7h18M3 12h18M3 17h12"/>'],
    belege: ['accounting', 'receipts', 'Belege', '<path d="M5 3v18l2-1.5L9 21l2-1.5L13 21l2-1.5L17 21l2-1.5V3l-2 1.5L15 3l-2 1.5L11 3 9 4.5 7 3z"/><path d="M9 9h6M9 13h6"/>'],
    bankkonto: ['accounting', 'bank', 'Bankkonto', '<path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18"/>'],
    'jahresübersicht': ['accounting', 'report', 'Jahresübersicht', '<path d="M3 3v18h18"/><path d="M7 16v-4M12 16V8M17 16v-7"/>'],
    monatsbericht: ['accounting', 'month', 'Monatsbericht', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
    steuern: ['accounting', 'taxes', 'Steuern', '<path d="M19 5L5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>'],
    finanzen: ['finance', null, 'Finanzen', '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>'],
    kunden: ['crm', null, 'Kunden', '<circle cx="9" cy="8" r="4"/><path d="M1 21c0-4 4-6 8-6s8 2 8 6M17 11a3 3 0 1 0 0-6M23 21c0-3-2-5-5-5.5"/>']
  };
  const open = (key) => {
    const v = VIEWS[key]; if (!v) return;
    const choice = document.querySelector(`[data-workspace-choice="${v[0]}"]`);
    if (choice && choice.getAttribute('aria-pressed') !== 'true') choice.click();
    if (v[1] && typeof navigate === 'function') navigate(v[1]);
    if (matchMedia('(max-width: 900px)').matches) close();
  };

  // Vorschläge je Bereich.
  const prompts = () => {
    const ws = document.querySelector('[data-workspace-choice][aria-pressed="true"]')?.dataset.workspaceChoice || 'accounting';
    if (ws === 'finance') return ['Was kosten mich meine Abos im Monat?', 'Wofür gebe ich am meisten aus?', 'Was ist diesen Monat noch geplant?', 'Wie viel bleibt mir im Dezember?'];
    if (ws === 'crm') return ['Welche Anfragen warten auf Antwort?', 'Welche Kunden haben dieses Jahr am meisten gezahlt?', 'Welche Verträge sind offen?', 'Wer hat noch nicht bezahlt?'];
    return ['Wer hat noch nicht bezahlt?', 'Was habe ich dieses Jahr für Software ausgegeben?', 'Welche Abbuchungen sind noch nicht gebucht?', 'Wie viel Einnahmen hatte ich im letzten Monat?'];
  };

  // Feld in der Kopfleiste (Desktop) und Knopf (Handy).
  const field = document.createElement('label');
  field.className = 'ko-ask ask2-field';
  field.innerHTML = `${SPARK}<input type="text" placeholder="Frag Klarbuch …" aria-label="Frag Klarbuch" autocomplete="off"><kbd>/</kbd>`;
  topbar.querySelector('.breadcrumb')?.after(field);
  const fab = document.createElement('button');
  fab.type = 'button'; fab.className = 'ask2-fab'; fab.setAttribute('aria-label', 'Frag Klarbuch'); fab.innerHTML = SPARK;
  topbar.querySelector('.topright')?.prepend(fab);

  const panel = document.createElement('section');
  panel.className = 'ko-ai ask2-panel'; panel.hidden = true; panel.setAttribute('aria-label', 'Frag Klarbuch');
  panel.innerHTML = `<div class="ko-sheet__grab ask2-grab"></div><div class="ko-ai__head">${mark}<div style="flex:1;min-width:0"><div class="ko-ai__title">Frag Klarbuch</div><div class="ko-ai__sub">${svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>')}Liest nur, ändert nichts</div></div><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-ask2-new>Neues Gespräch</button><button type="button" class="ko-btn ko-btn--ghost ko-btn--sm ask2-x" data-ask2-close aria-label="Schließen">${svg('<path d="M18 6L6 18M6 6l12 12"/>')}</button></div>
    <div class="ko-ai__body" aria-live="polite"></div>
    <div class="ko-composer"><div class="ko-composer__box"><textarea rows="1" placeholder="Deine Frage …" maxlength="1000" aria-label="Deine Frage"></textarea><button type="button" class="ko-send" aria-label="Senden" disabled>${svg('<path d="M12 19V5M5 12l7-7 7 7"/>')}</button></div><div class="ko-composer__note">Antworten können falsch sein. Die Quelle zeigt, worauf sie beruhen.</div></div>`;
  const backdrop = document.createElement('div'); backdrop.className = 'ask2-backdrop'; backdrop.hidden = true;
  document.body.append(backdrop, panel);
  const body = panel.querySelector('.ko-ai__body'), input = panel.querySelector('textarea'), send = panel.querySelector('.ko-send');

  let history = [], busy = false;
  const hello = () => { body.innerHTML = `<div class="ko-ai__hello"><h3>Was möchtest du wissen?</h3><div class="ko-ai__prompts">${prompts().map(p => `<button type="button" data-ask2="${esc(p)}">${svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>')}<span>${esc(p)}</span></button>`).join('')}</div></div>`; };
  function show(text) {
    panel.hidden = false; backdrop.hidden = false; document.body.classList.add('ask2-open');
    if (!history.length) hello();
    if (text) { input.value = ''; ask(text); } else setTimeout(() => input.focus(), 50);
  }
  function close() { panel.hidden = true; backdrop.hidden = true; document.body.classList.remove('ask2-open'); }

  // Markdown-Antwort in die Bausteine des Designsystems zerlegen: Zahl, Sätze, Liste, Quelle, Folgefragen.
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b class="num">$1</b>').replace(/`([^`]+)`/g, '$1');
  function parts(answer) {
    let lines = String(answer || '').split('\n').map(l => l.trim());
    let source = null, follow = [];
    lines = lines.filter(l => {
      const s = l.replace(/^\*+|\*+$/g, '').match(/^Quelle:\s*(.+)$/i); if (s) { source = s[1].trim().replace(/[.*]+$/, '').toLowerCase(); return false; }
      const f = l.replace(/^\*+|\*+$/g, '').match(/^Weiter:\s*(.+)$/i); if (f) { follow = f[1].split('|').map(x => x.trim().replace(/^[„"]|[“"]$/g, '')).filter(Boolean).slice(0, 3); return false; }
      return true;
    });
    const out = []; let list = null, para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<ul class="ko-msg__list">${list.join('')}</ul>`); list = null; } };
    let first = true;
    for (const l of lines) {
      if (!l) { flushPara(); flushList(); continue; }
      const plain = l.replace(/\*\*/g, '').replace(/^#+\s*/, '');
      if (first && /^[−\-+]?\s?[\d.]+(,\d+)?\s?(€|%|Tage?|Buchungen|Rechnungen)?$/.test(plain)) { out.push(`<div class="ko-msg__big num">${esc(plain)}</div>`); first = false; continue; }
      first = false;
      const li = l.match(/^[-*•]\s+(.+)$/) || l.match(/^\d+\.\s+(.+)$/);
      if (li) {
        flushPara(); list ||= [];
        const m = li[1].match(/^(.*?)(?::|\s[–—-])\s+([^:]*\d[^:]*)$/);
        list.push(m ? `<li><span>${inline(m[1])}</span><span class="num">${inline(m[2])}</span></li>` : `<li><span>${inline(li[1])}</span></li>`);
        continue;
      }
      flushList(); para.push(l.replace(/^#+\s*/, ''));
    }
    flushPara(); flushList();
    const key = source && Object.keys(VIEWS).find(k => source.startsWith(k));
    if (key) out.push(`<a class="ko-msg__open" href="#" data-ask2-open="${key}">${svg(VIEWS[key][3])}<span>In ${esc(VIEWS[key][2])} ansehen</span>${svg('<path d="M7 17L17 7M8 7h9v9"/>')}</a>`);
    if (follow.length) out.push(`<div class="ko-followups">${follow.map(f => `<button type="button" data-ask2="${esc(f)}">${esc(f)}</button>`).join('')}</div>`);
    return out;
  }
  const clean = a => String(a || '').split('\n').filter(l => !/^\**(Quelle|Weiter):/i.test(l.trim())).join('\n').trim();

  async function ask(text) {
    text = String(text || '').trim(); if (!text || busy) return;
    busy = true; send.disabled = true;
    body.querySelector('.ko-ai__hello')?.remove();
    body.querySelectorAll('.ko-followups').forEach(f => f.remove());
    const me = document.createElement('div'); me.className = 'ko-msg ko-msg--me'; me.textContent = text; body.append(me);
    const ai = document.createElement('div'); ai.className = 'ko-msg ko-msg--ai'; ai.innerHTML = `${mark}<div class="ko-msg__content"><span class="ko-typing" aria-label="Klarbuch denkt nach"><span></span><span></span><span></span></span></div>`; body.append(ai);
    body.scrollTop = body.scrollHeight;
    const content = ai.querySelector('.ko-msg__content');
    let answer = '', error = '';
    try {
      const r = await fetch('/api/local/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: text, history: history.slice(-6) }) });
      const v = await r.json().catch(() => ({}));
      if (!r.ok) error = v.error || 'Klarbuch konnte gerade nicht antworten.'; else answer = v.answer || '';
    } catch { error = 'Keine Verbindung zu Klarbuch.'; }
    if (error) content.innerHTML = `<p class="ask2-error">${esc(error)}</p>`;
    else {
      history.push({ q: text, a: clean(answer) });
      content.innerHTML = '';
      const nodes = parts(answer);
      for (const html of nodes) {
        content.insertAdjacentHTML('beforeend', html);
        const n = content.lastElementChild; if (n && !reduce) n.style.animation = 'ko-rise var(--duration-base) var(--ease-out) both';
        body.scrollTop = body.scrollHeight;
        if (!reduce) await new Promise(res => setTimeout(res, 180));
      }
    }
    busy = false; send.disabled = !input.value.trim();
    window.dispatchEvent(new Event('klarbuch:ask-answered'));
  }

  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; send.disabled = busy || !input.value.trim(); };
  const go = () => { const t = input.value.trim(); if (!t || busy) return; input.value = ''; grow(); ask(t); };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
  send.addEventListener('click', go);
  const fieldInput = field.querySelector('input');
  fieldInput.addEventListener('focus', () => { if (!fieldInput.value) { fieldInput.blur(); show(); } });
  fieldInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const t = fieldInput.value; fieldInput.value = ''; fieldInput.blur(); show(t); } });
  field.addEventListener('click', e => { if (e.target !== fieldInput) { e.preventDefault(); show(); } });
  fab.addEventListener('click', () => show());
  backdrop.addEventListener('click', close);
  panel.addEventListener('click', e => {
    const a = e.target.closest('[data-ask2]'); if (a) { ask(a.dataset.ask2); return; }
    const o = e.target.closest('[data-ask2-open]'); if (o) { e.preventDefault(); open(o.dataset.ask2Open); return; }
    if (e.target.closest('[data-ask2-close]')) close();
    if (e.target.closest('[data-ask2-new]')) { if (busy) return; history = []; hello(); input.focus(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) close();
    if (e.key === '/' && panel.hidden && !e.target.closest('input,textarea,select,[contenteditable]')) { e.preventDefault(); show(); }
  });
  // Auf der KI-Seite: Karte, die das Fenster öffnet (ersetzt das alte Fragefeld dort).
  const ki = q('#ki');
  if (ki) { const card = document.createElement('section'); card.className = 'ask2-kicard'; card.innerHTML = `${mark}<div><h2>Frag Klarbuch</h2><p>Fragen zu Rechnungen, Buchungen, Belegen und Bank in eigenen Worten. Liest nur, ändert nichts.</p></div><button type="button" class="ko-btn ko-btn--primary">Frage stellen</button>`; card.querySelector('button').addEventListener('click', () => show()); ki.parentNode.insertBefore(card, ki); }
  window.klarbuchAsk = { open: show, close };
})();
