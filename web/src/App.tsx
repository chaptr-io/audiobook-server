import { FloatingTree } from '@floating-ui/react';
import { lazy, Suspense, useEffect } from 'react';
import { NativePullToRefresh } from './components/layout/NativePullToRefresh';
import { TopLoadingBar } from './components/layout/PageLoadingBar';
import { ScrollToTop } from './components/layout/ScrollToTop';
import { AuthProvider, useAuth } from './context/AuthContext';
import { hideNativeNavState, supportsNativeBottomChrome } from './lib/native-bridge';
import { createMemoizedLoader } from './lib/route-preload';

const loadAuthScreen = createMemoizedLoader(() => import('./components/auth/AuthScreen'));
const loadAuthenticatedAppShell = createMemoizedLoader(() => import('./AuthenticatedAppShell'));

const AuthScreen = lazy(() => loadAuthScreen().then((m) => ({ default: m.AuthScreen })));
const AuthenticatedAppShell = lazy(() => loadAuthenticatedAppShell());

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
      <AuthenticatedAppShell />
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <FloatingTree>
        <NativePullToRefresh />
        <RootRouter />
        <ScrollToTop />
      </FloatingTree>
    </AuthProvider>
  );
}
