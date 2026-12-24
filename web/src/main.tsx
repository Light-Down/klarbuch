import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, Suspense, useDeferredValue, useEffect, useRef, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/tokens.css';
import './ui/ko.css';
import './base.css';
import './ui/ui.css';
import './shell/shell.css';
import { createQueryClient } from './api/client';
import { usePath } from './lib/router';
import { preloadScreens, screens } from './screens';
import { mobileItems, routeOf } from './shell/areas';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { Shell } from './shell/Shell';
import { Skeleton } from './ui';
import { Confirm } from './ui/overlays';
import { Toasts } from './ui/toast';

function App() {
  // /neu/ und unbekannte Adressen zeigen die Übersicht.
  const { path, query } = usePath(), { screen: found, rest } = routeOf(path), screen = found ?? 'overview', Screen = screens[screen];
  // Beim Wechsel zeigt die Navigation das Ziel sofort an. Der alte Inhalt bleibt dafür ein Bild länger stehen, unverändert.
  const settled = useDeferredValue(screen) === screen, last = useRef<ReactNode>(null);
  if (settled) last.current = (
    <ErrorBoundary key={screen}>
      <Suspense fallback={<Skeleton lines={6} />}>
        <Screen rest={rest} query={query} />
      </Suspense>
    </ErrorBoundary>
  );
  useEffect(() => { const timer = setTimeout(() => void preloadScreens(mobileItems.map(item => item.id)), 1500); return () => clearTimeout(timer); }, []);
  return <Shell screen={screen}>{last.current}</Shell>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={createQueryClient()}><App /><Confirm /><Toasts /></QueryClientProvider></StrictMode>
);
