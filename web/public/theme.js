// Hell/Dunkel vor dem ersten Bild setzen, damit nichts aufblitzt. Dieselbe gespeicherte Wahl wie in der alten Ansicht.
// Eine eigene kleine Datei, weil Inline-Skripte nicht erlaubt sind und Module erst später laufen.
(() => {
  let mode = null;
  try { mode = localStorage.getItem('klarbuch-theme'); } catch {}
  const light = mode === 'light' || (mode === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
})();
