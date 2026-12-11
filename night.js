// Dunkles Design (Standard) und Umschalter. Läuft früh im <head>, damit die Seite nicht hell aufblitzt.
(() => {
  const root = document.documentElement, key = 'klarbuch-theme';
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const apply = t => { root.dataset.theme = t === 'light' ? 'light' : 'dark'; };
  apply(read());
  window.klarbuchTheme = { get: () => root.dataset.theme, set: t => { try { localStorage.setItem(key, t); } catch {} apply(t); document.dispatchEvent(new CustomEvent('klarbuch-theme')); } };
})();
