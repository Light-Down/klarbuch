// Dunkles Design (Standard) und Umschalter. Läuft früh im <head>, damit die Seite nicht hell aufblitzt.
// Wahl: 'dark', 'light' oder 'system' (folgt der Einstellung des Geräts, auch beim Wechsel).
(() => {
  const root = document.documentElement, key = 'klarbuch-theme';
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const media = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  const resolve = t => t === 'light' ? 'light' : t === 'system' ? (media?.matches ? 'light' : 'dark') : 'dark';
  const apply = t => { root.dataset.theme = resolve(t); };
  apply(read());
  media?.addEventListener?.('change', () => { if (read() === 'system') { apply('system'); document.dispatchEvent(new CustomEvent('klarbuch-theme')); } });
  window.klarbuchTheme = {
    get: () => root.dataset.theme,
    mode: () => { const t = read(); return t === 'light' || t === 'system' ? t : 'dark'; },
    set: t => { try { localStorage.setItem(key, t); } catch {} apply(t); document.dispatchEvent(new CustomEvent('klarbuch-theme')); }
  };
})();
