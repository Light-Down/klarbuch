import { Component, type ReactNode } from 'react';
import { isLost, onConnectionBack } from '../lib/connection';
import { Button, Card } from '../ui';

const reloadKey = 'klarbuch-neu-geladen';
/** Datei eines Bildschirms kam nicht an: keine Verbindung, oder es gibt inzwischen eine neue Version von Klarbuch. */
const isLoadError = (error: unknown) => error instanceof Error && /dynamically imported module|importing a module|preload|load failed|failed to fetch/i.test(error.message);

interface State { failed: 'no' | 'load' | 'broken' }

/** Fängt Fehler eines Bildschirms ab. Die Navigation bleibt benutzbar. */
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
    const { failed } = this.state;
    if (failed === 'no') return this.props.children;
    const [title, text, action, run] = failed === 'load'
      ? ['Dieser Bildschirm ist noch nicht geladen.', 'Dafür braucht Klarbuch kurz eine Verbindung.', 'Erneut versuchen', () => this.setState({ failed: 'no' })] as const
      : ['Dieser Bildschirm konnte nicht geladen werden.', 'Deine Daten sind davon nicht betroffen. Oft hilft es, die Seite neu zu laden.', 'Neu laden', () => location.reload()] as const;
    return <Card><div className="stack" role="alert"><h1>{title}</h1><p>{text}</p><div className="actions"><Button kind="primary" onClick={run}>{action}</Button></div></div></Card>;
  }
}
