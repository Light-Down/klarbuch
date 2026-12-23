// Läuft vor allem anderen (kein Modul, eigene Datei, weil Inline-Skripte nicht erlaubt sind). Der Bau hängt eine Prüfsumme an den Namen.
(() => {
  // Hell/Dunkel vor dem ersten Bild setzen, damit nichts aufblitzt. Dieselbe gespeicherte Wahl wie in der alten Ansicht.
  let mode = null;
  try { mode = localStorage.getItem('klarbuch-theme'); } catch {}
  const light = mode === 'light' || (mode === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#f6f4fb' : '#0b0a12');

  // Die Daten, die der Rahmen und der erste Bildschirm brauchen, schon holen, während das Programm noch lädt.
  // api/client.ts nimmt jede Antwort einmal ab. Fehlt eine oder ging sie schief, fragt der Bildschirm wie sonst selbst.
  const year = new Date().getFullYear(), screen = location.pathname.replace(/^\/neu\/?/, '').split('/')[0] || 'overview';
  const own = { overview: ['local/income-tax/reserve', 'tax?year=' + year], bank: ['local/bank'], receipts: ['local/receipt-ai'], crm: ['local/crm'], invoices: ['local/stripe/links/status'] }[screen] || [];
  const early = window.klarbuchVorab = { at: Date.now(), answers: {} };
  for (const path of ['entries', 'invoices', 'local/bank/notes', 'local/status', ...own]) {
    early.answers[path] = fetch('/api/' + path, { headers: { Accept: 'application/json', 'X-Klarbuch-Ansicht': 'neu' } });
    early.answers[path].catch(() => {});
  }
})();
