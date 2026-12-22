import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import 'virtual:tokens.css';
import './ui/ko.css';
import './base.css';
import './ui/ui.css';
import './shell/shell.css';
import { createQueryClient } from './api/client';
import { usePath } from './lib/router';
import { screens } from './screens';
import { oldView, routeOf } from './shell/areas';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { Shell } from './shell/Shell';
import { Skeleton } from './ui';
import { Confirm } from './ui/overlays';
import { Toasts } from './ui/toast';

/** Adresse eines Bildschirms, den es hier noch nicht gibt: weiter zur alten Ansicht. */
function OpenOldView({ to }: { to: string }) {
  useEffect(() => { location.replace(to); }, [to]);
  return <p>Wird in der alten Ansicht geöffnet …</p>;
}

function App() {
  // /neu/ und unbekannte Adressen zeigen die Übersicht.
  const { path, query } = usePath(), { screen: found, rest } = routeOf(path), screen = found ?? 'overview', Screen = screens[screen];
  return (
    <Shell screen={screen}>
      <ErrorBoundary key={screen}>
        <Suspense fallback={<Skeleton lines={6} />}>
          {Screen ? <Screen rest={rest} query={query} /> : <OpenOldView to={oldView(screen)} />}
        </Suspense>
      </ErrorBoundary>
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={createQueryClient()}><App /><Confirm /><Toasts /></QueryClientProvider></StrictMode>
);
