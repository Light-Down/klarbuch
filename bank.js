(() => {
  // Bankkonto: Verbindung über Enable Banking einrichten und Umsätze prüfen. Gebucht wird erst nach Bestätigung.
  // Jede Karte zeigt wer, wofür, wann und wie viel, dazu den Vorschlag als Satz und eine Hauptaktion.
  const q = s => document.querySelector(s);
  if (!q('main')) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const dateDe = d => d ? d.slice(0, 10).split('-').reverse().join('.') : '';
  const dayDe = d => {
    if (!d) return '';
    const t = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }), y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
    return d === t ? 'heute' : d === y ? 'gestern' : d.slice(8, 10) + '.' + d.slice(5, 7) + '.';
  };
  const timeDe = t => t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const clock = t => t ? new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  const say = m => (typeof toast === 'function' ? toast(m) : alert(m));
  const api = async (path, body) => {
    const r = await fetch('/api/local/bank' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.error || 'Die Bankanbindung ist gerade nicht erreichbar.');
    return d;
  };
  const kinds = { invoice: 'Zahlung zu Rechnung', income: 'Einnahme', expense: 'Ausgabe', private: 'Privat (nicht buchen)', skip: 'Überspringen (schon erfasst)' };
  // Kurze Namen für die Auswahl in der Karte.
  const choice = { invoice: 'Rechnung', income: 'Einnahme', expense: 'Geschäftlich', private: 'Privat', skip: 'Schon erfasst' };

  // Eintrag „Bankkonto“ in der Seitenleiste und im Handy-Menü (nach „Buchungen“), mit Zahl der offenen Umsätze.
  const bankIcon = '<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 20h18"/></svg></span>';
  for (const nav of document.querySelectorAll('aside nav.nav, nav.navmobile')) {
    if (nav.querySelector('[data-page="bank"]')) continue;
    const html = `<button data-page="bank" title="Bankkonto" aria-label="Bankkonto">${bankIcon}<span class="navtext">Bankkonto</span><span class="ki-badge bank-badge hide"></span></button>`;
    const after = nav.querySelector('[data-page="entries"]') || nav.querySelector('[data-page="receipts"]');
    after ? after.insertAdjacentHTML('afterend', html) : nav.insertAdjacentHTML('beforeend', html);
  }
  const badge = n => document.querySelectorAll('.bank-badge').forEach(b => { b.textContent = n || ''; b.classList.toggle('hide', !n); });

  const section = document.createElement('section');
  section.id = 'bank'; section.className = 'hide';
  q('main').insertBefore(section, q('main footer'));
  let state = null, busy = false, editing = null;
  const decisions = new Map(), leaving = new Set();

  const previous = navigate;
  navigate = p => {
    section.classList.toggle('hide', p !== 'bank');
    if (p !== 'bank') { previous(p); return; }
    previous('overview');
    q('#overview').classList.add('hide');
    section.classList.remove('hide');
    page = 'bank';
    document.querySelectorAll('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === 'bank'));
    q('#title').textContent = 'Bankkonto';
    q('#subtitle').textContent = 'Neue Umsätze kurz ansehen und mit einem Tipp übernehmen.';
    q('#crumb').textContent = 'Bankkonto';
    q('#add').classList.add('hide'); q('#export').classList.add('hide'); q('#year')?.classList.add('hide');
    load();
  };

  (window.klarbuchSettings ||= []).push({
    id: 'bank', group: 'data', order: 5, title: 'Bankkonto',
    status: async () => {
      const s = await api('');
      if (s.bankOff) return 'In dieser Testumgebung gibt es keinen Bankabruf.';
      if (s.mirrored && !s.connected) return 'Die Umsätze kommen aus der Buchhaltung, sobald sie erreichbar ist.';
      if (s.mirrored) return `Umsätze aus der Buchhaltung übernommen ${timeDe(s.mirrored.at) || 'noch nie'} · ${s.transactions.filter(t => t.status === 'open').length} zu prüfen. Die Bank wird hier nicht abgefragt.`;
      if (!s.keyStored) return 'Noch nicht eingerichtet. Konto über Enable Banking verbinden und Zahlungseingänge automatisch zuordnen.';
      if (!s.connected) return 'Schlüssel hinterlegt. Jetzt mit der Bank verbinden.';
      const open = s.transactions.filter(t => t.status === 'open').length;
      return `${s.session.aspsp?.name || 'Bank'} verbunden · ${open ? open + ' Umsätze zu prüfen' : 'alles geprüft'} · zuletzt abgerufen ${timeDe(s.lastFetch) || 'noch nie'}.`;
    },
    open: () => navigate('bank'), action: 'Öffnen'
  });

  function decisionFor(t) {
    if (!decisions.has(t.id)) {
      const s = t.suggestion || {};
      decisions.set(t.id, { kind: s.kind || (t.amount > 0 ? 'income' : 'expense'), invoiceId: s.invoiceId || '', description: s.description || t.what || t.title || t.party || t.text, category: s.category || (t.amount > 0 ? 'Dienstleistungen' : 'Sonstiges'), share: s.share ?? 100 });
    }
    return decisions.get(t.id);
  }
  const changed = t => { const s = t.suggestion || {}, d = decisionFor(t); return d.kind !== (s.kind || d.kind) || (d.kind === 'expense' && (d.category !== s.category || d.share !== (s.share ?? 100))) || (d.kind === 'invoice' && d.invoiceId !== s.invoiceId); };
  const sure = t => t.suggestion?.confidence === 'hoch' && !t.suggestion?.note;
  const ready = d => d.kind !== 'invoice' || !!d.invoiceId;

  function setup() {
    const s = state;
    if (s.bankOff || s.mirrored) return `<div class="ko-card bank-setup"><h2>Bankkonto</h2><p class="bank-muted">${s.bankOff ? 'In dieser Testumgebung gibt es keinen Bankabruf und keine echten Bankdaten.' : 'Diese Testumgebung fragt die Bank nicht selbst ab. Sie übernimmt Konten und Umsätze aus der Buchhaltung, sobald diese erreichbar ist. Buchungen hier landen nur in den Testdaten.'}</p>${s.lastError ? `<p class="bank-warn">${esc(s.lastError)}</p>` : ''}${s.mirrored ? '<div class="bank-actions"><button class="btn small primary" id="bank-fetch">Aus der Buchhaltung übernehmen</button></div>' : ''}</div>`;
    const since = new Date(Date.now() - 30 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
    return `<div class="ko-card bank-setup">
      <h2>Bankkonto verbinden</h2>
      <p class="bank-muted">Klarbuch liest die Umsätze deines Geschäftskontos über Enable Banking. Zahlungseingänge werden den offenen Rechnungen zugeordnet, Ausgaben als Entwürfe vorgeschlagen. Gebucht wird erst, wenn du bestätigst.${s.environment === 'test' ? ' <strong>Testumgebung:</strong> Buchungen landen nur in den Testdaten.' : ''}</p>
      <ol class="bank-steps">
        <li class="${s.keyStored ? 'is-done' : ''}"><strong>Schlüssel hinterlegen</strong>
          <form id="bank-key" class="bank-row">
            <label>Application ID<input name="appId" value="${esc(s.appId)}" autocomplete="off" spellcheck="false"></label>
            <label>Schlüsseldatei (.pem)<input type="file" name="pem" accept=".pem,.key,application/x-pem-file,text/plain" ${s.keyStored ? '' : 'required'}></label>
            <button class="btn small ${s.keyStored ? '' : 'primary'}" type="submit">${s.keyStored ? 'Ersetzen' : 'Speichern'}</button>
          </form>
          <p class="bank-muted">${s.keyStored ? 'Ein Schlüssel ist sicher gespeichert. Du kannst die .pem-Datei jetzt aus dem Downloads-Ordner löschen.' : 'Die Datei, die Enable Banking beim Registrieren heruntergeladen hat. Sie wird im Schlüsselbund gespeichert und nie wieder angezeigt.'}</p></li>
        <li class="${s.connected ? 'is-done' : ''}"><strong>Mit der Bank verbinden</strong>
          <form id="bank-connect" class="bank-row">
            <label>Bank<input name="bank" value="${esc(s.bankName||'')}" list="bank-aspsps" autocomplete="off"></label><datalist id="bank-aspsps"></datalist>
            <label>Zugang<select name="psuType"><option value="personal">Online-Banking für Privat- und Geschäftskunden</option><option value="business">Firmenkunden-Portal</option></select></label>
            <label>Umsätze ab<input type="date" name="since" value="${since}"></label>
            <button class="btn small primary" type="submit" ${s.keyStored ? '' : 'disabled'}>Mit Bank verbinden</button>
          </form>
          <p class="bank-muted">Du wirst zur Bank weitergeleitet, meldest dich an und bestätigst die Freigabe für 180 Tage. Danach kommst du über ${esc(s.redirectUrl)} automatisch hierher zurück.</p>
          ${s.pending ? `<form id="bank-return" class="bank-row"><label class="bank-wide">Nicht zurückgekommen? Dann die ganze Adresse aus der Adresszeile hier einfügen<input name="url" placeholder="https://…/klarbuch-bank/?state=…&code=…" autocomplete="off"></label><button class="btn small" type="submit">Übernehmen</button></form>` : ''}
        </li>
      </ol></div>`;
  }

  // Der Vorschlag als ganzer Satz: was passiert, wenn man auf die Hauptaktion tippt, und warum.
  const spark = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
  const refresh = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg>';
  const sentence = s => { const t = String(s || '').trim(); return t && !/[.!?]$/.test(t) ? t + '.' : t; };
  function plan(t, d) {
    const inv = state.invoices.find(i => i.id === d.invoiceId);
    if (d.kind === 'invoice') return inv ? { html: `Passt zu <b>${esc(inv.number)}</b> (${esc(inv.customer)}, offen ${eur(inv.remaining)}). Die Rechnung wird als bezahlt markiert.`, tone: 'in' } : { html: 'Zahlungseingang zu einer Rechnung. <b>Welche?</b> Bitte unter „Ändern“ wählen.', tone: 'warn' };
    if (d.kind === 'income') return { html: `Als <b>Einnahme, ${esc(d.category)}</b> buchen.`, tone: 'in' };
    if (d.kind === 'expense') return { html: `Als <b>${esc(d.category)}, ${d.share} % geschäftlich</b> buchen.`, tone: 'out' };
    if (d.kind === 'private') return { html: '<b>Privat</b>. Kommt nicht in die Buchhaltung.', tone: 'off' };
    return { html: '<b>Schon erfasst</b>. Wird nicht doppelt gebucht.', tone: 'off' };
  }
  const mainLabel = d => ['private', 'skip'].includes(d.kind) ? 'Aussortieren' : 'Buchen';

  function editor(t, d) {
    const income = t.amount > 0;
    const options = Object.keys(choice).filter(k => income ? k !== 'expense' : !['invoice', 'income'].includes(k));
    const cats = income ? state.categories.income : state.categories.expense;
    const seg = `<div class="ko-chips" role="radiogroup" aria-label="Zuordnung">${options.map(k => `<button type="button" class="ko-tag" role="radio" aria-checked="${k === d.kind}" aria-pressed="${k === d.kind}" data-kind="${k}">${choice[k]}</button>`).join('')}</div>`;
    const fields = d.kind === 'invoice'
      ? `<label class="bk-field">Rechnung<select data-f="invoiceId"><option value="">Bitte wählen</option>${state.invoices.map(i => `<option value="${esc(i.id)}" ${i.id === d.invoiceId ? 'selected' : ''} ${i.remaining < t.amount ? 'disabled' : ''}>${esc(i.number)} · ${esc(i.customer)} · offen ${eur(i.remaining)}</option>`).join('')}</select></label>`
      : ['income', 'expense'].includes(d.kind)
        ? `<div class="bk-fields"><label class="bk-field">Beschreibung<input data-f="description" maxlength="150" value="${esc(d.description)}"></label>
           <label class="bk-field">Kategorie<select data-f="category">${[...new Set([...cats, d.category])].map(c => `<option ${c === d.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label></div>
           ${d.kind === 'expense' ? `<div class="bk-share"><span class="ko-label">Geschäftlicher Anteil</span><div class="ko-chips">${[100, 50, 20].map(v => `<button type="button" class="ko-tag" role="radio" aria-checked="${d.share === v}" aria-pressed="${d.share === v}" data-share="${v}">${v} %</button>`).join('')}<label class="bk-pct"><input type="number" min="0" max="100" step="1" data-f="share" value="${d.share}" aria-label="Anteil in Prozent"><span>%</span></label></div></div>` : ''}`
        : '';
    return `<div class="ko-change bk-edit">${seg}${fields}</div>`;
  }

  function card(t, i = 0) {
    const d = decisionFor(t), s = t.suggestion || {}, income = t.amount > 0, intern = t.title === 'Umbuchung', p = plan(t, d), open = editing === t.id;
    const meta = [t.what, t.via ? 'über ' + t.via : '', dayDe(t.date)].filter(Boolean);
    const initial = (t.title || t.party || '?').replace(/[^A-Za-zÄÖÜäöü0-9]/g, '').charAt(0).toUpperCase() || '?';
    const why = s.reason ? `${s.source === 'ki' ? 'Vorschlag der KI' : s.source === 'regel' ? 'Regel' : 'Hinweis'}: ${esc(s.reason)}${s.confidence && s.confidence !== 'hoch' ? ' (Sicherheit ' + esc(s.confidence) + ')' : ''}` : '';
    const reason = !changed(t) && s.reason && (s.ask || !['private', 'skip'].includes(d.kind)) ? ' ' + esc(sentence(s.reason)) : '';
    const amt = intern ? '± ' + eur(Math.abs(t.amount)) : (income ? '+ ' : '− ') + eur(Math.abs(t.amount));
    return `<li class="ko-txn bk-card ${income ? 'is-in' : 'is-out'} ${leaving.has(t.id) ? 'is-leaving' : ''}" data-id="${esc(t.id)}" style="animation-delay:${Math.min(i, 8) * 60}ms">
      <div class="ko-txn__head">
        <span class="ko-merchant" aria-hidden="true">${esc(initial)}</span>
        <div class="bk-who"><div class="ko-txn__name">${esc(t.title || t.party || 'Ohne Namen')}</div><div class="ko-txn__sub">${meta.map(esc).join(' · ')}</div></div>
        <span class="ko-txn__amt num ${income && !intern ? 'num--pos' : ''}">${amt}</span>
      </div>
      <p class="ko-suggest bk-plan tone-${p.tone}">${spark}<span>${p.html}${reason}${s.note && !changed(t) ? ` <span class="bk-dev">${esc(sentence(s.note))}</span>` : ''}${changed(t) ? ' <em class="bk-changed">Von dir geändert.</em>' : ''}</span></p>
      ${open ? editor(t, d) : ''}
      <div class="ko-txn__actions">
        <button type="button" class="ko-btn ko-btn--primary" data-ok="${esc(t.id)}" ${busy || !ready(d) ? 'disabled' : ''}>${mainLabel(d)}</button>
        <button type="button" class="ko-btn ko-btn--secondary" data-bk-edit="${esc(t.id)}" aria-expanded="${open}">${open ? 'Fertig' : 'Ändern'}</button>
        ${!open && !income && d.kind !== 'private' ? `<button type="button" class="ko-btn ko-btn--ghost" data-private="${esc(t.id)}">Privat</button>` : ''}
      </div>
      <details class="ko-raw bk-raw"><summary>Details von der Bank</summary>
        <dl><dt>Datum</dt><dd>${dateDe(t.date)}</dd><dt>Absender/Empfänger</dt><dd>${esc(t.party || '–')}${t.iban ? ' · ' + esc(t.iban) : ''}</dd>${t.text ? `<dt>Verwendungszweck</dt><dd class="bk-text">${esc(t.text)}</dd>` : ''}${why ? `<dt>Warum dieser Vorschlag</dt><dd>${why}</dd>` : ''}</dl>
      </details>
    </li>`;
  }

  function statusPanel() {
    const s = state.session, acc = s.accounts.map(a => esc(a.iban || a.name)).join(', ');
    const ago = t => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : new Date(t).toDateString() === new Date().toDateString() ? 'heute ' + clock(t) : timeDe(t); };
    const last = state.lastFetch ? 'abgerufen ' + ago(state.lastFetch) : 'noch nie abgerufen';
    const next = !state.mirrored && state.schedule?.length ? ' · nächster Abruf ' + (state.schedule.find(x => x > clock(Date.now())) || state.schedule[0]) + ' Uhr' : '';
    return `<div class="ko-card bk-status">
      <div class="bk-bank"><strong>${esc(s.aspsp?.name || 'Bank')}</strong><span class="ko-auto">${refresh}${acc} · ${last}${next}</span></div>
      <div class="bk-status-actions"><button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" id="bank-fetch" ${state.fetching || busy ? 'disabled' : ''}>${state.fetching ? 'Wird abgerufen …' : state.mirrored ? 'Übernehmen' : 'Aktualisieren'}</button>
        <details class="bk-menu"><summary class="ko-btn ko-btn--ghost ko-btn--sm" aria-label="Weitere Aktionen">⋯</summary><div>
          <button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" id="bank-resuggest" ${busy ? 'disabled' : ''}>Vorschläge neu erstellen</button>
          ${state.mirrored ? '' : '<button type="button" class="ko-btn ko-btn--danger ko-btn--sm" id="bank-disconnect">Bank trennen</button>'}
          <p class="bank-muted">Freigabe bis ${dateDe(s.validUntil)}. ${state.mirrored ? 'Diese Testumgebung fragt die Bank nicht selbst ab; die Umsätze stammen aus der Buchhaltung.' : 'Klarbuch ruft täglich um ' + (state.schedule || []).join(', ') + ' Uhr ab und einmal beim Öffnen.'}</p>
        </div></details></div>
      ${state.lastError ? `<p class="bank-warn">${esc(state.lastError)}</p>` : ''}${state.aiReady ? '' : '<p class="bank-warn">Ohne KI-Schlüssel gibt es nur einfache Vorschläge. Den Schlüssel trägst du unter Belege → KI-Einstellungen ein.</p>'}
    </div>`;
  }

  function render() {
    if (!state) { section.innerHTML = '<div class="ko-card"><p class="bank-muted">Wird geladen …</p></div>'; return; }
    const open = state.transactions.filter(t => t.status === 'open'), done = state.transactions.filter(t => ['booked', 'ignored'].includes(t.status));
    badge(open.length);
    const check = open.filter(t => !sure(t) || changed(t)), easy = open.filter(t => sure(t) && !changed(t));
    const list = (title, hint, rows, extra = '') => rows.length ? `<section class="bk-group"><div class="ko-group-head"><h3>${title} <span class="ko-count">${rows.length}</span></h3>${extra}</div><p class="bank-muted bk-hint">${hint}</p><ul class="bk-list">${rows.map(card).join('')}</ul></section>` : '';
    const doneList = done.length ? `<details class="ko-card bk-done"><summary>Erledigt in den letzten Tagen <span class="ko-count">${done.length}</span></summary><ul>${done.map(t => `<li><div><strong>${esc(t.title || t.party || t.text)}</strong><span class="bank-muted">${dayDe(t.date)} · ${t.status === 'booked' ? (t.result?.number ? 'Zahlung zu ' + esc(t.result.number) : 'gebucht') : t.decision?.kind === 'skip' ? 'schon erfasst' : 'privat'}</span></div><span class="bk-amt num ${t.amount > 0 ? 'num--pos' : ''}">${t.amount > 0 ? '+ ' : '− '}${eur(Math.abs(t.amount))}</span>${t.status === 'ignored' ? `<button type="button" class="ko-btn ko-btn--ghost ko-btn--sm" data-reopen="${esc(t.id)}">Zurückholen</button>` : ''}</li>`).join('')}</ul></details>` : '';
    const empty = `<div class="ko-card"><div class="ko-empty"><span class="ko-empty__mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg></span><strong>Nichts zu klären.</strong><span>${state.mirrored ? 'Neue Umsätze kommen mit dem nächsten Abgleich aus der Buchhaltung.' : 'Die Bank wird viermal täglich abgeholt. Neues erscheint hier.'}</span></div></div>`;
    section.innerHTML = (!state.keyStored || !state.connected ? setup() : statusPanel())
      + (state.connected || open.length ? (open.length
        ? `<div class="bk-panel">${list('Bitte ansehen', 'Hier ist sich Klarbuch nicht sicher. Ein Tipp auf „Buchen“ übernimmt den Vorschlag.', check)}${list('Vorschlag passt', 'Eindeutig erkannt. Kurz drüberschauen und alle auf einmal übernehmen.', easy, `<button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" id="bank-safe" ${busy ? 'disabled' : ''}>Alle ${easy.length} übernehmen</button>`)}</div>`
        : empty) + doneList : '');
  }

  async function load() {
    try { state = await api(''); } catch (e) { section.innerHTML = `<div class="panel"><p class="bank-warn">${esc(e.message)}</p></div>`; return; }
    render();
    if (state.fetching) setTimeout(() => { if (!section.classList.contains('hide')) load(); }, 3000);
  }
  async function act(fn, message) {
    if (busy) return; busy = true; render();
    try { const r = await fn(); if (message) say(typeof message === 'function' ? message(r) : message); }
    catch (e) { say(e.message); }
    finally { busy = false; await load(); }
  }
  const resultText = r => [r.booked ? r.booked + ' gebucht' : '', r.ignored ? r.ignored + ' aussortiert' : '', ...(r.errors || [])].filter(Boolean).join('. ') + '.';
  // Eine Karte erledigen: kurz ausblenden, dann buchen.
  function finish(ids, decisionOf) {
    const items = ids.map(id => ({ id, decision: decisionOf(id) }));
    ids.forEach(id => leaving.add(id)); editing = null; render();
    setTimeout(() => act(() => api('/book', { items }), resultText).then(() => { ids.forEach(id => { leaving.delete(id); decisions.delete(id); }); }), 220);
  }

  section.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'bank-key') {
      const file = f.pem.files[0], body = { appId: f.appId.value };
      if (file) { if (file.size > 16384) return say('Das ist keine Schlüsseldatei.'); body.privateKey = await file.text(); }
      await act(() => api('/settings', body), file ? 'Schlüssel gespeichert.' : 'Gespeichert.');
    }
    if (f.id === 'bank-connect') {
      try { busy = true; const r = await api('/connect', { aspsp: { name: f.bank.value.trim(), country: 'DE' }, psuType: f.psuType.value, since: f.since.value }); location.href = r.url; }
      catch (err) { busy = false; say(err.message); }
    }
    if (f.id === 'bank-return') await act(() => api('/return', { url: f.url.value }), r => 'Verbunden: ' + r.accounts + (r.accounts === 1 ? ' Konto.' : ' Konten.'));
  });
  section.addEventListener('focusin', async e => {
    if (e.target.name !== 'bank' || section.querySelector('#bank-aspsps').childElementCount || !state?.keyStored) return;
    try { const list = await fetch('/api/local/bank/aspsps').then(r => r.ok ? r.json() : []); section.querySelector('#bank-aspsps').innerHTML = list.map(a => `<option value="${esc(a.name)}">`).join(''); } catch {}
  });
  const tx = id => state.transactions.find(x => x.id === id);
  section.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t || busy) return;
    if (t.id === 'bank-fetch') act(() => api('/fetch', {}), r => r.fetched ? r.fetched + ' neue Umsätze.' : 'Keine neuen Umsätze.');
    if (t.id === 'bank-resuggest') { decisions.clear(); act(() => api('/suggest', {}), 'Vorschläge wurden neu erstellt.'); }
    if (t.id === 'bank-disconnect' && confirm('Verbindung zur Bank trennen? Gebuchte Umsätze bleiben erhalten. Für neue Abrufe musst du dich wieder bei der Bank anmelden.')) act(() => api('/disconnect', {}), 'Getrennt.');
    if (t.dataset.reopen) act(() => api('/' + t.dataset.reopen + '/reopen', {}));
    if (t.id === 'bank-safe') { const ids = state.transactions.filter(x => x.status === 'open' && sure(x) && !changed(x)).map(x => x.id); if (ids.length) finish(ids, id => decisionFor(tx(id))); }
    if (t.dataset.ok) { const d = decisionFor(tx(t.dataset.ok)); if (d.kind === 'invoice' && !d.invoiceId) { editing = t.dataset.ok; render(); return; } finish([t.dataset.ok], () => d); }
    if (t.dataset.private) finish([t.dataset.private], () => ({ kind: 'private', reason: 'Privat (Bankkonto-Seite)' }));
    if (t.dataset.bkEdit) { editing = editing === t.dataset.bkEdit ? null : t.dataset.bkEdit; render(); }
    const item = t.closest('[data-id]'); if (!item) return;
    const d = decisionFor(tx(item.dataset.id));
    if (t.dataset.kind) {
      d.kind = t.dataset.kind;
      if (d.kind === 'expense' && !state.categories.expense.includes(d.category)) d.category = 'Sonstiges';
      if (d.kind === 'income' && !state.categories.income.includes(d.category)) d.category = 'Dienstleistungen';
      render();
    }
    if (t.dataset.share) { d.share = Number(t.dataset.share); render(); }
  });
  section.addEventListener('change', e => {
    const t = e.target, item = t.closest('[data-id]'); if (!item || !t.dataset.f) return;
    const d = decisionFor(tx(item.dataset.id));
    d[t.dataset.f] = t.dataset.f === 'share' ? Math.max(0, Math.min(100, Math.round(Number(t.value) || 0))) : t.value;
    render();
  });

  // Zahl in der Leiste auch, wenn die Seite nicht offen ist.
  const refreshBadge = () => api('').then(s => badge(s.transactions.filter(t => t.status === 'open').length)).catch(() => {});
  refreshBadge(); document.addEventListener('visibilitychange', () => { if (!document.hidden && page !== 'bank') refreshBadge(); });
  if (location.hash === '#bank') queueMicrotask(() => navigate('bank'));
})();

(() => {
  // Reiter „KI“: Claude schreibt hier, was bei den Bankumsätzen automatisch passiert ist, was unklar ist und was als Nächstes geplant ist.
  const q = s => document.querySelector(s);
  if (!q('main') || !q('aside nav.nav')) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const timeDe = t => t ? new Date(t).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const say = m => (typeof toast === 'function' ? toast(m) : alert(m));
  const icon = '<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/></svg></span>';
  const button = () => `<button data-page="ki" title="KI" aria-label="KI">${icon}<span class="navtext">KI</span><span class="ki-badge hide"></span></button>`;
  // Nach „Belege“ einsortieren; fehlt der Knopf, ans Ende der Liste.
  for (const nav of document.querySelectorAll('aside nav.nav, nav.navmobile')) {
    const after = nav.querySelector('[data-page="receipts"]');
    after ? after.insertAdjacentHTML('afterend', button()) : nav.insertAdjacentHTML('beforeend', button());
  }

  const section = document.createElement('section');
  section.id = 'ki'; section.className = 'hide';
  q('main').insertBefore(section, q('main footer'));
  let data = null, show = 'open';

  const previous = navigate;
  navigate = p => {
    section.classList.toggle('hide', p !== 'ki');
    if (p !== 'ki') { previous(p); return; }
    previous('overview');
    q('#overview').classList.add('hide');
    section.classList.remove('hide');
    page = 'ki';
    document.querySelectorAll('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === 'ki'));
    q('#title').textContent = 'Notizen von Claude.';
    q('#subtitle').textContent = 'Was automatisch gebucht wurde, was unklar ist und was als Nächstes passiert.';
    q('#crumb').textContent = 'KI';
    q('#add').classList.add('hide'); q('#export').classList.add('hide'); q('#year')?.classList.add('hide');
    load();
  };

  const labels = { frage: 'Frage an dich', gebucht: 'Automatisch gebucht', plan: 'Abruf' };
  function render() {
    if (!data) { section.innerHTML = '<div class="panel"><p class="ki-muted">Wird geladen …</p></div>'; return; }
    const list = data.notes.filter(n => show === 'all' || (show === 'open' ? n.status === 'open' : n.kind === show));
    section.innerHTML = `<div class="panel ki-intro">
        <div><h2>So arbeite ich mit deinem Bankkonto</h2>
        <p>${data.mirrored ? 'In dieser Testumgebung frage ich die Bank nicht selbst ab. Die Umsätze übernehme ich aus der Buchhaltung.' : data.connected ? `Ich schaue täglich um ${data.schedule.join(', ')} Uhr bei der Bank nach. Nächster Abruf: <strong>${esc(data.nextFetch)} Uhr</strong>${data.lastFetch ? `, zuletzt ${esc(timeDe(data.lastFetch))}` : ''}.` : 'Das Bankkonto ist noch nicht verbunden. Das geht unter Einstellungen → Bankkonto.'}</p>
        <p>${data.autoBook ? 'Passt ein Eingang eindeutig zu einer offenen Rechnung (Betrag stimmt genau, dazu Name oder Rechnungsnummer), buche ich ihn selbst und schreibe es hier auf.' : 'Automatisches Buchen ist aus. Ich schlage nur vor, du bestätigst alles selbst.'} Alles andere lege ich dir unter Bankkonto zur Bestätigung hin. Wenn mir etwas unklar ist, schreibe ich dir hier eine Frage.</p>
        ${data.aiReady ? '' : '<p class="ki-warn">Ohne Claude-Schlüssel (Belege → KI-Einstellungen) kann ich nur einfache Regeln anwenden.</p>'}
        <label class="ki-toggle"><input type="checkbox" id="ki-auto" ${data.autoBook ? 'checked' : ''}> Eindeutige Rechnungszahlungen automatisch buchen</label></div>
        <div class="ki-stats"><button class="ko-btn ko-btn--secondary ko-btn--sm" data-page="bank">Bankkonto öffnen${data.waiting ? ` (${data.waiting} zu prüfen)` : ''}</button></div>
      </div>
      <div class="panel"><div class="ki-tabs ko-segment" role="group" aria-label="Anzeigen">${[['open', 'Offen (' + data.open + ')'], ['gebucht', 'Automatisch gebucht'], ['plan', 'Abrufe'], ['all', 'Alles']].map(([k, v]) => `<button type="button" aria-pressed="${show === k}" data-ki-show="${k}">${v}</button>`).join('')}</div>
      ${list.length ? `<ul class="ki-list">${list.map(n => `<li class="ki-note is-${esc(n.kind)} ${n.status === 'open' ? 'is-open' : ''}">
          <div class="ki-meta"><span class="ki-kind">${esc(labels[n.kind] || n.kind)}</span><span>${esc(timeDe(n.created))}</span></div>
          <strong>${esc(n.title)}</strong><p>${esc(n.text)}</p>
          ${decideHtml(n)}<div class="ki-actions">${n.txId && n.txStatus === 'open' ? `<button class="ko-btn ko-btn--secondary ko-btn--sm" data-ki-private="${esc(n.id)}">Privat</button><button class="ko-btn ko-btn--primary ko-btn--sm" data-ki-business="${esc(n.id)}">${n.txAmount > 0 ? 'Als Einnahme buchen' : 'Geschäftlich buchen'}</button>` : ''}${n.txId ? '<button class="ko-btn ko-btn--secondary ko-btn--sm" data-page="bank">Zum Umsatz</button>' : ''}${n.txStatus && n.txStatus !== 'open' ? `<span class="ki-muted">${n.txStatus === 'ignored' ? 'Als privat aussortiert' : 'Gebucht'}</span>` : ''}${n.kind === 'frage' ? (n.status === 'open' ? `<button class="ko-btn ko-btn--primary ko-btn--sm" data-ki-done="${esc(n.id)}">Erledigt</button>` : `<button class="ko-btn ko-btn--secondary ko-btn--sm" data-ki-open="${esc(n.id)}">Wieder offen</button>`) : ''}</div>
        </li>`).join('')}</ul>` : `<p class="ki-muted">${show === 'open' ? 'Keine offenen Fragen. Alles klar.' : 'Noch nichts hier. Nach dem nächsten Abruf schreibe ich auf, was passiert ist.'}</p>`}</div>`;
  }
  // Formular für „Geschäftlich buchen“: Beschreibung, Kategorie, Anteil (z. B. 20 % für Internet und Handy).
  let deciding = null;
  function decideHtml(n) {
    if (deciding !== n.id || n.txStatus !== 'open') return '';
    const income = n.txAmount > 0, sg = n.txSuggestion || {}, cats = (data.categories || {})[income ? 'income' : 'expense'] || [];
    const share = sg.share ?? 100, cat = sg.category && cats.includes(sg.category) ? sg.category : cats[0];
    return `<form class="ki-decide" data-ki-decide="${esc(n.id)}">
      <label>Beschreibung<input name="description" maxlength="150" required value="${esc(sg.description || n.txParty || '')}"></label>
      <label>Kategorie<select name="category">${cats.map(c => `<option ${c === cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      ${income ? '' : `<label>Geschäftlicher Anteil<span class="ki-share"><input name="share" type="number" min="1" max="100" step="1" value="${esc(share)}"> %</span></label>
      <div class="ki-presets">${[100, 50, 20].map(v => `<button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-ki-share="${v}">${v} %</button>`).join('')}</div>`}
      <div class="ki-actions"><button class="ko-btn ko-btn--primary ko-btn--sm">Buchen</button><button type="button" class="ko-btn ko-btn--secondary ko-btn--sm" data-ki-cancel>Abbrechen</button></div>
      ${income ? '' : '<p class="ki-muted">Bei gemischten Kosten wie Internet oder Handy nur den geschäftlichen Anteil eintragen, gebucht wird dann nur dieser Teil.</p>'}
    </form>`;
  }
  async function decide(id, decision, msg) {
    try { await post('/notes/' + id + '/decide', { decision }); deciding = null; say(msg); await load(); } catch (x) { say(x.message); }
  }
  section.addEventListener('submit', e => {
    const f = e.target.closest('[data-ki-decide]'); if (!f) return; e.preventDefault();
    const fd = new FormData(f), n = data.notes.find(x => x.id === f.dataset.kiDecide), income = n.txAmount > 0;
    decide(n.id, { kind: income ? 'income' : 'expense', description: fd.get('description'), category: fd.get('category'), share: income ? 100 : Number(fd.get('share')) }, income ? 'Als Einnahme gebucht.' : 'Gebucht.');
  });
  function badge() {
    document.querySelectorAll('.ki-badge').forEach(b => { b.textContent = data?.open || ''; b.classList.toggle('hide', !data?.open); });
  }
  async function load() {
    try { data = await fetch('/api/local/bank/notes').then(r => r.ok ? r.json() : Promise.reject()); } catch { data = data || { notes: [], open: 0, schedule: [], connected: false, autoBook: true, aiReady: true, waiting: 0 }; }
    badge(); if (page === 'ki') render();
  }
  const post = (path, body) => fetch('/api/local/bank' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Fehlgeschlagen.'); return d; });
  section.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.kiShow) { show = t.dataset.kiShow; render(); }
    if (t.dataset.kiPrivate) decide(t.dataset.kiPrivate, { kind: 'private', reason: 'Privat (aus der KI-Liste)' }, 'Als privat aussortiert.');
    if (t.dataset.kiBusiness) { deciding = t.dataset.kiBusiness; render(); }
    if (t.dataset.kiCancel !== undefined) { deciding = null; render(); }
    if (t.dataset.kiShare) { const i = t.closest('form').querySelector('[name=share]'); if (i) i.value = t.dataset.kiShare; }
    if (t.dataset.kiDone) post('/notes/' + t.dataset.kiDone + '/done').then(load).catch(x => say(x.message));
    if (t.dataset.kiOpen) post('/notes/' + t.dataset.kiOpen + '/open').then(load).catch(x => say(x.message));
  });
  section.addEventListener('change', e => {
    if (e.target.id === 'ki-auto') post('/settings', { autoBook: e.target.checked }).then(() => { say(e.target.checked ? 'Eindeutige Zahlungen werden automatisch gebucht.' : 'Automatisches Buchen ist aus.'); load(); }).catch(x => say(x.message));
  });
  // Im Hintergrund-Tab nicht abfragen; beim Zurückkehren sofort einmal laden.
  load(); setInterval(() => { if (!document.hidden) load(); }, 5 * 60e3); document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  if (location.hash === '#ki') queueMicrotask(() => navigate('ki'));
})();

// Fragen an Klarbuch: oben im KI-Bereich. Antworten kommen von Claude, nur aus deinen Daten, ohne etwas zu ändern.
(() => {
  const ki = document.querySelector('#ki'); if (!ki) return;
  const box = document.createElement('div'); box.className = 'panel ki-ask hide'; box.id = 'ki-ask';
  ki.parentNode.insertBefore(box, ki);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const md = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').split(/\n{2,}/).map(p => /^\s*[-*] /m.test(p) ? '<ul>' + p.split('\n').filter(l => l.trim()).map(l => '<li>' + l.replace(/^\s*[-*] /, '') + '</li>').join('') + '</ul>' : '<p>' + p.replace(/\n/g, '<br>') + '</p>').join('');
  const examples = ['Wer hat noch nicht bezahlt?', 'Wie viel habe ich dieses Jahr eingenommen?', 'Welche Buchungen haben noch keinen Beleg?', 'Was gebe ich im Monat für Abos aus?'];
  let history = [], busy = false;
  function render() {
    box.innerHTML = `<h2>Frag Klarbuch</h2>
      <div class="ki-ask-log">${history.map(h => `<div class="ki-ask-q">${esc(h.q)}</div><div class="ki-ask-a ${h.error ? 'is-error' : ''}">${h.a ? md(h.a) : '<p class="ki-muted">Denke nach …</p>'}</div>`).join('')}</div>
      ${history.length ? '' : `<div class="ki-ask-examples">${examples.map(x => `<button type="button" class="btn small" data-ask="${esc(x)}">${esc(x)}</button>`).join('')}</div>`}
      <form class="ki-ask-form"><input name="q" maxlength="1000" autocomplete="off" placeholder="Frag etwas zu deinen Rechnungen, Buchungen oder Belegen" ${busy ? 'disabled' : ''}><button class="btn primary" ${busy ? 'disabled' : ''}>Fragen</button>${history.length ? '<button type="button" class="btn" data-ask-clear>Neu anfangen</button>' : ''}</form>
      <p class="ki-muted">Claude liest dafür deine Buchungen und Rechnungen, ändert aber nichts. Steuerangaben sind Schätzungen.</p>`;
  }
  async function ask(q) {
    if (busy || !q.trim()) return; busy = true;
    const past = history.filter(h => h.a && !h.error).map(({ q, a }) => ({ q, a }));
    const item = { q: q.trim(), a: '' }; history.push(item); render();
    try {
      const r = await fetch('/api/local/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: item.q, history: past }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Das hat nicht geklappt.');
      item.a = d.answer;
    } catch (e) { item.a = e.message; item.error = true; }
    busy = false; render(); box.querySelector('input[name=q]')?.focus();
    window.dispatchEvent(new Event('klarbuch:ask-answered'));
  }
  box.addEventListener('submit', e => { e.preventDefault(); const i = box.querySelector('input[name=q]'); ask(i.value); });
  box.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.ask) ask(b.dataset.ask); if (b.dataset.askClear !== undefined) { history = []; render(); } });
  const before = navigate; navigate = p => { before(p); box.classList.toggle('hide', p !== 'ki'); };
  if (typeof page !== 'undefined') box.classList.toggle('hide', page !== 'ki');
  render();
})();

// KI-Verbrauch im KI-Bereich: Aufrufe, Tokens, Anteil aus dem Zwischenspeicher und Kosten (US-Dollar, wie in der Claude Console).
// Darunter die abschaltbare Vorstufe (z. B. Jev) für den Mail-Vorfilter.
(() => {
  const ki = document.querySelector('#ki'); if (!ki) return;
  const box = document.createElement('div'); box.className = 'panel ki-usage hide'; box.id = 'ki-usage';
  ki.parentNode.insertBefore(box, ki.nextSibling);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = n => n >= 1e6 ? (n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' Mio.' : Math.round(n).toLocaleString('de-DE');
  const usd = v => v < 0.01 ? (v * 100).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' Cent' : v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
  const pct = v => Math.round(v * 100) + ' %';
  const line = s => `${num(s.calls)} Aufrufe · ${num(s.tokens)} Tokens · ${pct(s.cacheShare)} aus dem Zwischenspeicher · <strong>${usd(s.usd)}</strong>`;
  let stage = null, open = false;
  async function load() {
    try {
      const [u, st] = await Promise.all([fetch('/api/local/ai/usage').then(r => r.json()), fetch('/api/local/ai/vorstufe').then(r => r.ok ? r.json() : null)]);
      stage = st; render(u);
    } catch { box.innerHTML = ''; }
  }
  function render(u) {
    const month = new Date(u.monthLabel + '-15').toLocaleDateString('de-DE', { month: 'long' });
    const s = stage?.stats || {};
    box.innerHTML = `<h2>KI-Verbrauch</h2>
      <p>Heute: ${line(u.today)}</p>
      <p>Im ${esc(month)}: ${line(u.month)}${u.month.saved > 0 ? ` <span class="ki-muted">(gespart durch Zwischenspeicher und Sammelaufträge: ${usd(u.month.saved)})</span>` : ''}</p>
      <details ${open ? 'open' : ''} data-usage-details><summary>Nach Funktion</summary>
        <table class="ki-usage-table"><thead><tr><th>Funktion</th><th>Aufrufe</th><th>Eingabe neu</th><th>aus Cache</th><th>Ausgabe</th><th>Kosten</th></tr></thead><tbody>
        ${u.features.map(f => `<tr><td>${esc(f.label)}${f.batchCalls ? ' <span class="ki-muted">(' + num(f.batchCalls) + ' als Batch)</span>' : ''}</td><td>${num(f.calls)}</td><td>${num(f.input + f.cacheWrite)}</td><td>${num(f.cacheRead)}</td><td>${num(f.output)}</td><td>${usd(f.usd)}</td></tr>`).join('') || '<tr><td colspan="6" class="ki-muted">Noch nichts gezählt.</td></tr>'}
        </tbody></table>
        <p class="ki-muted">Gezählt seit ${u.since ? esc(u.since.split('-').reverse().join('.')) : 'heute'}. Preise laut Anthropic (Dezember 2026); die Abrechnung in der Claude Console ist maßgeblich.</p>
      </details>
      ${stage ? `<details data-stage><summary>Günstige Vorstufe für den Mail-Vorfilter (${esc(stage.name)}): ${stage.mode === 'aus' ? 'aus' : stage.mode === 'vergleich' ? 'Vergleich läuft' : 'an'}</summary>
        <form class="ki-stage-form">
          <label>Modus <select name="mode">${stage.modes.map(m => `<option value="${m}" ${m === stage.mode ? 'selected' : ''}>${{ aus: 'aus', vergleich: 'Vergleich (Haiku entscheidet, beide werden verglichen)', an: 'an (Haiku nur bei Unsicherheit)' }[m]}</option>`).join('')}</select></label>
          <label>OpenRouter-Modell <input name="model" value="${esc(stage.model || '')}" placeholder="typesafe/jev-1.14"></label>
          <label>OpenRouter-Schlüssel <input name="apiKey" type="password" autocomplete="off" placeholder="${stage.hasKey ? 'gespeichert' : 'noch keiner'}"></label>
          <label>Sicher ab <input name="threshold" type="number" min="50" max="99" value="${stage.threshold}"> %</label>
          <button class="btn small">Speichern</button>
        </form>
        <p class="ki-muted">${s.calls ? `${num(s.calls)} Anfragen seit ${esc(String(s.since || '').split('-').reverse().join('.'))}, ${num(s.sure)} davon allein entschieden${s.compared ? `, mit Haiku verglichen: ${pct(s.agreed / s.compared)} gleich (${num(s.compared)})` : ''}${s.errors ? `, ${num(s.errors)} Fehler` : ''}, Kosten ${usd(s.usd || 0)}.` : 'Noch keine Anfragen.'}${s.rules ? ` Bekannte Absender (ohne KI): ${num(s.rules)}, davon ${pct(s.rulesAgreed / s.rules)} wie Haiku.` : ''} Jev bekommt über OpenRouter (nur Anbieter ohne Speicherung) Absender, Betreff, Text der Mail und bei Bedarf den Text des PDF-Anhangs, dazu deine Regeln und ein paar geklärte Beispiele.</p>
      </details>` : ''}`;
  }
  box.addEventListener('toggle', e => { if (e.target.matches('[data-usage-details]')) open = e.target.open; }, true);
  box.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target), body = { mode: f.get('mode'), model: f.get('model'), threshold: Number(f.get('threshold')) };
    if (f.get('apiKey')) body.apiKey = f.get('apiKey');
    const r = await fetch('/api/local/ai/vorstufe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(d.error || 'Speichern hat nicht geklappt.'); } else load();
  });
  const before = navigate; navigate = p => { before(p); box.classList.toggle('hide', p !== 'ki'); if (p === 'ki') load(); };
  if (typeof page !== 'undefined') { box.classList.toggle('hide', page !== 'ki'); if (page === 'ki') load(); }
  window.addEventListener('klarbuch:ask-answered', load);
})();
