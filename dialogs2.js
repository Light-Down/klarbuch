// Dialoge im Designsystem 2: In „Neue Buchung“ wird die Art (Einnahme/Ausgabe) als Segment gewählt.
// Das Auswahlfeld bleibt im Formular und wird nur gesteuert, damit Logik und Speichern unverändert bleiben.
(() => {
  const select = document.querySelector('#entryform select[name=type]'); if (!select) return;
  const label = select.closest('label'); if (!label) return;
  label.classList.add('d2-type');
  const seg = document.createElement('div');
  seg.className = 'ko-segment'; seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Art');
  seg.innerHTML = '<button type="button" data-v="income">Einnahme</button><button type="button" data-v="expense">Ausgabe</button>';
  label.append(seg);
  const sync = () => seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === select.value)));
  seg.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || select.disabled) return; select.value = b.dataset.v; select.dispatchEvent(new Event('change', { bubbles: true })); select.dispatchEvent(new Event('input', { bubbles: true })); sync(); });
  select.addEventListener('change', sync);
  // Der Dialog setzt den Wert beim Öffnen per Skript (ohne change-Ereignis): beim Öffnen und kurz danach abgleichen.
  const dialog = select.closest('dialog');
  if (dialog) new MutationObserver(() => { if (dialog.open) { sync(); setTimeout(sync, 50); } }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); }, configurable: true });
  sync();
})();
