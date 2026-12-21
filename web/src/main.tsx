import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import 'virtual:tokens.css';
import './base.css';
import './shell/shell.css';
import { createQueryClient } from './api/client';
import { useScreen } from './lib/router';
import { screens, Start } from './screens';
import { isScreen, oldView } from './shell/areas';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { Shell } from './shell/Shell';

/** Adresse eines Bildschirms, den es hier noch nicht gibt: weiter zur alten Ansicht. */
function OpenOldView({ to }: { to: string }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <p>Wird in der alten Ansicht geöffnet …</p>;
}

function App() {
  const screen = useScreen(), Screen = isScreen(screen) ? screens[screen] : undefined;
  return (
    <Shell screen={screen}>
      <ErrorBoundary key={screen}>
        <Suspense fallback={<p role="status">Wird geladen …</p>}>
          {Screen ? <Screen /> : isScreen(screen) ? <OpenOldView to={oldView(screen)} /> : <Start />}
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={createQueryClient()}><App /></QueryClientProvider></StrictMode>
);
