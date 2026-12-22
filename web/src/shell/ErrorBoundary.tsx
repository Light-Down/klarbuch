import { Component, type ReactNode } from 'react';
import { isLost, onConnectionBack } from '../lib/connection';

const reloadKey = 'klarbuch-neu-geladen';
/** Datei eines Bildschirms kam nicht an: keine Verbindung, oder es gibt inzwischen eine neue Version von Klarbuch. */
const isLoadError = (error: unknown) => error instanceof Error && /dynamically imported module|importing a module|preload|load failed|failed to fetch/i.test(error.message);

interface State { failed: 'no' | 'load' | 'broken' }

/** Fängt Fehler eines Bildschirms ab. Navigation und Rückweg zur alten Ansicht bleiben benutzbar. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: 'no' };
  static getDerivedStateFromError = (error: unknown): State => ({ failed: isLoadError(error) ? 'load' : 'broken' });
  private stop = () => {};
  override componentDidMount() { this.stop = onConnectionBack(() => { if (this.state.failed === 'load') this.setState({ failed: 'no' }); }); }
  override componentWillUnmount() { this.stop(); }
  override componentDidCatch(error: unknown) {
    if (!isLoadError(error) || isLost()) return;
    // Server ist da, die Datei nicht mehr: neue Version. Einmal neu laden, höchstens einmal je Minute.
    void fetch('/neu/klarbuch.webmanifest', { cache: 'no-store' }).then(answer => {
      const last = Number(sessionStorage.getItem(reloadKey) ?? 0);
      if (answer.ok && Date.now() - last > 60_000) { sessionStorage.setItem(reloadKey, String(Date.now())); location.reload(); }
    }).catch(() => {});
  }
  override render() {
    const failed = this.state.failed;
    if (failed === 'no') return this.props.children;
    if (failed === 'load') return (
      <div className="card" role="alert">
        <h1>Dieser Bildschirm ist noch nicht geladen.</h1>
        <p>Dafür braucht Klarbuch kurz eine Verbindung.</p>
        <button type="button" className="button button-primary" onClick={() => this.setState({ failed: 'no' })}>Erneut versuchen</button>
      </div>
    );
    return (
      <div className="card" role="alert">
        <h1>Dieser Bildschirm konnte nicht geladen werden.</h1>
        <p>Deine Daten sind davon nicht betroffen. Oft hilft es, die Seite neu zu laden.</p>
        <button type="button" className="button button-primary" onClick={() => location.reload()}>Neu laden</button>
      </div>
    );
  }
}
