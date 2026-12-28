import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { NativePullToRefresh } from './components/layout/NativePullToRefresh';
import { TopLoadingBar } from './components/layout/PageLoadingBar';
import { ScrollToTop } from './components/layout/ScrollToTop';
import { AuthProvider, useAuth } from './context/AuthContext';
import { hideNativeNavState, supportsNativeBottomChrome } from './lib/native-bridge';
import { appQueryClient } from './lib/query-client';
import { createMemoizedLoader } from './lib/route-preload';

const loadAuthScreen = createMemoizedLoader(() => import('./components/auth/AuthScreen'));
const loadAuthenticatedAppShell = createMemoizedLoader(() => import('./AuthenticatedAppShell'));

const AuthScreen = lazy(() => loadAuthScreen().then((m) => ({ default: m.AuthScreen })));
const AuthenticatedAppShell = lazy(() => loadAuthenticatedAppShell());
function isQueryDevtoolsEnabled(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location.search).get('rqdevtools') === '1') return true;
    return window.localStorage.getItem('audiobook_rq_devtools') === '1';
  } catch {
    return false;
  }
}

const ReactQueryDevtools = isQueryDevtoolsEnabled()
  ? lazy(() =>
      import('@tanstack/react-query-devtools').then((m) => ({
        default: m.ReactQueryDevtools,
      }))
    )
  : null;

// Start loading the authenticated workspace chunk in parallel with auth bootstrap when a cached
// session exists, while keeping unauthenticated login visitors off the full workspace bundle.
try {
  if (typeof window !== 'undefined' && window.localStorage.getItem('audiobook_cached_auth_v1')) {
    void loadAuthenticatedAppShell().catch(() => {});
  }
} catch {
  // Ignore storage access errors in restricted contexts
}

function RootRouter() {
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && !user && supportsNativeBottomChrome()) {
      hideNativeNavState();
    }
  }, [loading, user]);

  if (loading) {
    return (
      <div className="min-h-screen bg-stone-950">
        <TopLoadingBar active={true} />
      </div>
    );
  }

  // Keeps the current URL intact (e.g. /books/:id) so deep links land directly after login
  if (!user) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-stone-950" />}>
        <AuthScreen />
      </Suspense>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-stone-950">
          <TopLoadingBar active={true} />
        </div>
      }
    >
      <AuthenticatedAppShell key={user.id} />
    </Suspense>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={appQueryClient}>
      <AuthProvider>
        <NativePullToRefresh />
        <RootRouter />
        <ScrollToTop />
      </AuthProvider>
      {ReactQueryDevtools && (
        <Suspense fallback={null}>
          <ReactQueryDevtools initialIsOpen={false} />
        </Suspense>
      )}
    </QueryClientProvider>
  );
}
