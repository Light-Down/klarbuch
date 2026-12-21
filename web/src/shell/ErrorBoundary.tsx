import { Component, type ReactNode } from 'react';

/** Fängt Fehler eines Bildschirms ab. Navigation und Rückweg zur alten Ansicht bleiben benutzbar. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card" role="alert">
        <h1>Dieser Bildschirm konnte nicht geladen werden.</h1>
        <p>Deine Daten sind davon nicht betroffen. Oft hilft es, die Seite neu zu laden.</p>
        <button type="button" className="button button-primary" onClick={() => location.reload()}>Neu laden</button>
      </div>
    );
  }
}
