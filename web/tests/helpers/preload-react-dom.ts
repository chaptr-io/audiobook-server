import { afterEach } from 'bun:test';
import i18n, {
  getActiveResolvedLocale,
  getActiveUiLocalePreference,
  setAppUiLocale,
} from '../../src/i18n';
import { clearAppQueryCache } from '../../src/lib/query-client';
import { resetDownloadsStore } from '../../src/stores/downloads-store';
import { resetPlayerStores } from '../../src/stores/player-store';
import { registerBeforeDomCleanup, setupDomEnvironment } from './dom-setup';

// Capture React 19's scheduler `setImmediate` callbacks so `dom.cleanup()` can flush any
// queued `performWorkUntilDeadline` passive-effect tasks before deleting `globalThis.window`.
// Without this, React's scheduled `schedulerEvent = window.event` read can fire between test
// files after `dom.cleanup()` removes `window`, causing flaky `ReferenceError: window is not defined`.
const pendingSchedulerCallbacks = new Map<ReturnType<typeof setImmediate>, () => void>();
const nativeSetImmediate = globalThis.setImmediate;
const nativeClearImmediate = globalThis.clearImmediate;

if (typeof nativeSetImmediate === 'function' && typeof nativeClearImmediate === 'function') {
  const trackedSetImmediate = ((fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    const id = nativeSetImmediate(() => {
      pendingSchedulerCallbacks.delete(id);
      fn(...args);
    });
    pendingSchedulerCallbacks.set(id, () => fn(...args));
    return id;
  }) as typeof setImmediate;

  registerBeforeDomCleanup(() => {
    let passes = 0;
    while (pendingSchedulerCallbacks.size > 0 && passes < 16) {
      passes += 1;
      const batch = Array.from(pendingSchedulerCallbacks.entries());
      pendingSchedulerCallbacks.clear();
      for (const [id, run] of batch) {
        nativeClearImmediate(id);
        run();
      }
    }
    clearAppQueryCache();
    resetDownloadsStore();
    resetPlayerStores();
  });

  globalThis.setImmediate = trackedSetImmediate;
}

// Initialize react-dom and @base-ui/react once while happy-dom globals are present so
// module-level `typeof document !== 'undefined'` checks (controlled inputs, Base UI layout
// effects) evaluate as client-side regardless of test file load order, then restore globals so
// non-DOM tests still run in a clean environment.
const initialDom = setupDomEnvironment();
try {
  await import('react-dom/client');
} finally {
  if (typeof nativeSetImmediate === 'function') {
    globalThis.setImmediate = nativeSetImmediate;
  }
}
await import('@testing-library/react');
await import('@base-ui/react');
initialDom.cleanup();

// Fail loudly in tests if a component or helper renders a missing translation key
// (without an explicit defaultValue) instead of silently falling back to the raw key.
i18n.options.parseMissingKeyHandler = (key: string, defaultValue?: string) => {
  if (defaultValue !== undefined) return defaultValue;
  throw new Error(`Missing i18n translation key in test: "${key}"`);
};

// Keep locale state deterministic across tests so switching locales in one test
// cannot leak into subsequent tests.
afterEach(async () => {
  if (
    getActiveUiLocalePreference() !== 'en' ||
    getActiveResolvedLocale() !== 'en' ||
    i18n.language !== 'en'
  ) {
    await setAppUiLocale('en');
  }
});
