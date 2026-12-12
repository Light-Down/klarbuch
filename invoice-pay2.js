// Zahlung erfassen im Designsystem 2 (PaymentRecord): Kopf mit Kunde und Status, Summen, Fortschritt,
// Zahlungsverlauf und ein Satz, was das Speichern bewirkt. Das Formular und sein Speichern bleiben unverändert.
(() => {
  const dialog = document.querySelector('#paymentdialog'), form = document.querySelector('#paymentform');
  if (!dialog || !form || typeof invoiceRecords === 'undefined') return;
  dialog.classList.add('pr2-on');
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = c => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format((c || 0) / 100);
  const de = iso => iso ? iso.split('-').reverse().join('.') : '';
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const BANK = '<path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18"/>', BACK = '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>';

  const top = document.createElement('div'); top.className = 'pr2-top';
  const hint = document.createElement('p'); hint.className = 'ko-hint-line pr2-hint';
  form.before(top);
  form.querySelector('.formactions')?.before(hint);
  const amountField = form.elements.amount;

  let row = null, action = 'pay';
  const current = () => { try { return { id: invoiceActionId, action: paymentAction }; } catch { return {}; } };

  function paint() {
    const { id, action: a } = current(); action = a || 'pay';
    row = invoiceRecords.find(x => x.id === id);
    if (!row) { top.innerHTML = ''; hint.textContent = ''; return; }
    const d = JSON.parse(row.data), total = row.total || 0, paid = row.direct_paid ?? row.paid_amount ?? 0, open = Math.max(0, row.remaining ?? total - paid);
    const overdue = open > 0 && d.dueDate && d.dueDate < today();
    const status = open <= 0 ? ['paid', 'Bezahlt'] : overdue ? ['overdue', 'Überfällig'] : paid > 0 ? ['partial', 'Teilbezahlt'] : ['open', 'Offen'];
    const pct = total ? Math.min(100, Math.round(paid / total * 1000) / 10) : 0;
    const pays = (row.payments || []).filter(p => !p.voidedAt && !p.voided);
    top.innerHTML = `
      <div class="pr2-head"><div><h3 class="pr2-who">${h(d.customer)}</h3><span class="ko-muted pr2-meta"><span class="ko-mono">${h(row.number || '')}</span>${d.dueDate ? ` · fällig ${de(d.dueDate)}` : ''}</span></div><span class="ko-badge ko-badge--${status[0]}">${status[1]}</span></div>
      <div class="ko-paysum pr2-sum">
        <div><span class="ko-label">Rechnungsbetrag</span><strong class="num">${eur(total)}</strong></div>
        <div><span class="ko-label">Eingegangen</span><strong class="num${paid ? ' num--pos' : ''}">${eur(paid)}</strong></div>
        <div><span class="ko-label">Offen</span><strong class="num"${open ? ' style="color:var(--warning)"' : ''}>${eur(open)}</strong></div>
      </div>
      <div class="ko-progress" role="img" aria-label="${pct} Prozent eingegangen"><span style="width:${pct}%;background:var(--positive)"></span></div>
      ${pays.length ? `<div class="ko-section pr2-hist"><h3>Zahlungsverlauf</h3><div>${pays.map(p => `<div class="ko-payrow"><span class="ko-todo__icon">${ic(p.kind === 'refund' ? BACK : BANK)}</span><span>${p.kind === 'refund' ? 'Rückzahlung' : 'Zahlung'}<small>${de(p.date)}</small></span><span class="ko-payrow__amt num ${p.kind === 'refund' ? 'num--neg' : 'num--pos'}">${p.kind === 'refund' ? '− ' : '+ '}${eur(Math.abs(p.amount))}</span></div>`).join('')}</div></div>` : ''}
      <h3 class="pr2-formtitle">${action === 'refund' ? 'Rückzahlung erfassen' : 'Neue Zahlung'}</h3>`;
    sentence();
  }
  function sentence() {
    if (!row) return;
    const total = row.total || 0, paid = row.direct_paid ?? row.paid_amount ?? 0, open = Math.max(0, row.remaining ?? total - paid);
    const a = Math.round(Number(String(amountField.value).replace(',', '.')) * 100) || 0;
    hint.classList.remove('pr2-warn');
    if (!a) { hint.textContent = ''; return; }
    if (action === 'refund') { hint.textContent = a > paid ? 'Das ist mehr, als eingegangen ist.' : `Danach sind ${eur(paid - a)} eingegangen. Die Rückzahlung steht im Verlauf und in der Historie.`; if (a > paid) hint.classList.add('pr2-warn'); return; }
    const rest = open - a;
    if (rest > 0) hint.textContent = `Danach sind noch ${eur(rest)} offen. Status: Teilbezahlt.`;
    else if (rest < 0) { hint.textContent = `Das ist ${eur(-rest)} mehr als offen. Bitte den Betrag prüfen.`; hint.classList.add('pr2-warn'); }
    else hint.textContent = 'Damit ist die Rechnung vollständig bezahlt.';
  }
  amountField.addEventListener('input', sentence);
  new MutationObserver(() => { if (dialog.open) paint(); }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
})();
