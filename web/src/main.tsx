import '@fontsource-variable/inter';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { isSpeculativePreloadActive, tryRecoverFromChunkError } from './lib/chunk-recovery';
import { initLiquidGlassRefract } from './lib/liquid-glass-refract';
import { isNativeAndroid } from './lib/native-bridge';
import { installReloadDiagnosticHooks } from './lib/reload-diagnostics';
import { installTouchFocusGuards } from './lib/touch-focus';

installTouchFocusGuards();
installReloadDiagnosticHooks();

if (typeof window !== 'undefined') {
  initLiquidGlassRefract();

  window.addEventListener('vite:preloadError', (event) => {
    if (isSpeculativePreloadActive()) {
      event.preventDefault();
      return;
    }
    if (tryRecoverFromChunkError()) {
      event.preventDefault();
    }
  });
}

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  !isNativeAndroid() &&
  !import.meta.env.DEV
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore SW registration failures (e.g. insecure LAN HTTP)
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>
);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      document.documentElement.classList.remove('app-preload');
    });
  });
}
