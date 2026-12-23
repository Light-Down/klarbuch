// Verbindung zwischen alter und neuer Oberfläche (/neu):
// 1. Knopf „Neue Ansicht“ in der Seitenleiste (am Handy steht er im Blatt „Mehr“, siehe night-ui.js).
// 2. Sprungziele: /alt#seite=<bereich> oder /alt#seite=<bereich>/<reiter>, z. B. /alt#seite=entries oder /alt#seite=crm/customers.
//    Die neue Oberfläche verlinkt damit alle Bildschirme, die es dort noch nicht gibt.
(() => {
  const pages = ['overview', 'invoices', 'entries', 'bank', 'receipts', 'report', 'month', 'taxes', 'ki', 'settings', 'history', 'assets', 'guide'];
  const tabs = { crm: ['leads', 'customers', 'contracts'], finance: ['overview', 'fixed', 'plan', 'tx'] };
  const workspace = name => document.querySelector(`[data-workspace-choice="${name}"]`)?.click();

  // Wie ein Klick in der Leiste, weil manche Seiten (Monatsbericht) erst dadurch ihre Daten laden.
  const openPage = page => { const button = document.querySelector(`aside [data-page="${page}"]`); if (button) button.click(); else navigate(page); };
  // Die Reiter der Finanzen entstehen erst, wenn die Daten da sind.
  const openTab = (selector, tries = 100) => {
    const button = document.querySelector(selector);
    if (button) button.click(); else if (tries) setTimeout(openTab, 100, selector, tries - 1);
  };
  const jump = () => {
    const match = location.hash.match(/^#seite=([a-z]+)(?:\/([a-z]+))?$/);
    if (!match) return;
    const [, page, tab] = match;
    if (pages.includes(page)) { workspace('accounting'); openPage(page); }
    else if (tabs[page]) {
      workspace(page);
      if (tabs[page].includes(tab)) openTab(page === 'crm' ? `[data-crm-tab="${tab}"]` : `[data-fin-tab="${tab}"]`);
    }
  };

  const bottom = document.querySelector('aside .sidebarbottom');
  if (bottom) {
    const link = document.createElement('a');
    link.href = '/neu/'; link.className = 'btn'; link.textContent = 'Neue Ansicht';
    link.style.cssText = 'display:block;margin:0 0 10px;text-align:center;text-decoration:none';
    bottom.prepend(link);
  }
  addEventListener('hashchange', jump);
  queueMicrotask(jump);
})();
