import { useSyncExternalStore } from 'react';
import {
  consumePendingNativeReloadDiagnostic,
  ensureNativeCallbacksRegistered,
  NATIVE_RELOAD_DIAGNOSTIC_EVENT,
  type NativeReloadDiagnosticPayload,
} from './native-bridge';

export type ReloadDiagnosticSource = 'android' | 'vite' | 'web' | 'browser';

export interface ReloadDiagnosticEvent {
  id: string;
  cause: string;
  detail?: string | null;
  source: ReloadDiagnosticSource;
  timestampMs: number;
}

export const RELOAD_DIAGNOSTICS_ENABLED_KEY = 'audiobook:debugReloadToasts';
export const PENDING_WEB_RELOAD_KEY = 'audiobook:pendingReloadDiagnostic';
const RELOAD_DIAGNOSTICS_PREF_EVENT = 'audiobook:reload-diagnostics-pref-changed';

let eventSeq = 0;

function nextDiagnosticId(timestampMs: number): string {
  eventSeq += 1;
  return `reload-diag-${timestampMs}-${eventSeq}`;
}

function normalizeSource(raw: string | null | undefined): ReloadDiagnosticSource {
  if (raw === 'android' || raw === 'vite' || raw === 'web' || raw === 'browser') {
    return raw;
  }
  return 'web';
}

export function getReloadDiagnosticsEnabled(storage?: Storage | null): boolean {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!target) return false;
  try {
    return target.getItem(RELOAD_DIAGNOSTICS_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setReloadDiagnosticsEnabled(enabled: boolean, storage?: Storage | null): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (target) {
    try {
      if (enabled) {
        target.setItem(RELOAD_DIAGNOSTICS_ENABLED_KEY, '1');
      } else {
        target.removeItem(RELOAD_DIAGNOSTICS_ENABLED_KEY);
      }
    } catch {
      // Ignore storage quota / private mode errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<boolean>(RELOAD_DIAGNOSTICS_PREF_EVENT, { detail: enabled })
    );
  }
}

export function subscribeReloadDiagnosticsEnabled(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => onStoreChange();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === null || ev.key === RELOAD_DIAGNOSTICS_ENABLED_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(RELOAD_DIAGNOSTICS_PREF_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(RELOAD_DIAGNOSTICS_PREF_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function useReloadDiagnosticsEnabled(): boolean {
  return useSyncExternalStore(
    subscribeReloadDiagnosticsEnabled,
    () => getReloadDiagnosticsEnabled(),
    () => false
  );
}

interface StoredPendingWebReload {
  cause: string;
  detail?: string | null;
  source: ReloadDiagnosticSource;
  timestampMs: number;
}

export function recordPendingWebReload(
  cause: string,
  detail?: string | null,
  source: ReloadDiagnosticSource = 'web',
  deps: { storage?: Storage | null; now?: () => number } = {}
): void {
  const target =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!target) return;
  const payload: StoredPendingWebReload = {
    cause: cause.trim(),
    detail: detail?.trim() ? detail.trim() : null,
    source,
    timestampMs: (deps.now ?? Date.now)(),
  };
  try {
    target.setItem(PENDING_WEB_RELOAD_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

export function consumePendingWebReload(
  deps: { storage?: Storage | null } = {}
): ReloadDiagnosticEvent | null {
  const target =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;
  if (!target) return null;
  try {
    const raw = target.getItem(PENDING_WEB_RELOAD_KEY);
    if (!raw) return null;
    target.removeItem(PENDING_WEB_RELOAD_KEY);
    const parsed = JSON.parse(raw) as Partial<StoredPendingWebReload>;
    if (typeof parsed.cause !== 'string' || !parsed.cause.trim()) return null;
    const timestampMs =
      typeof parsed.timestampMs === 'number' && Number.isFinite(parsed.timestampMs)
        ? parsed.timestampMs
        : Date.now();
    return {
      id: nextDiagnosticId(timestampMs),
      cause: parsed.cause.trim(),
      detail:
        typeof parsed.detail === 'string' && parsed.detail.trim() ? parsed.detail.trim() : null,
      source: normalizeSource(parsed.source),
      timestampMs,
    };
  } catch {
    return null;
  }
}

export function formatViteFullReloadDetail(payload?: { path?: string } | null): string {
  const rawPath = payload?.path?.trim();
  if (!rawPath) return 'Triggered by Vite dev server';
  return `File: ${rawPath}`;
}

export function normalizeNativeDiagnostic(
  payload: NativeReloadDiagnosticPayload | null | undefined
): ReloadDiagnosticEvent | null {
  if (!payload || typeof payload.cause !== 'string' || !payload.cause.trim()) return null;
  const timestampMs =
    typeof payload.timestampMs === 'number' && Number.isFinite(payload.timestampMs)
      ? payload.timestampMs
      : Date.now();
  return {
    id: nextDiagnosticId(timestampMs),
    cause: payload.cause.trim(),
    detail:
      typeof payload.detail === 'string' && payload.detail.trim() ? payload.detail.trim() : null,
    source: normalizeSource(payload.source ?? 'android'),
    timestampMs,
  };
}

function getNavigationType(): string | null {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return null;
  }
  const entries = performance.getEntriesByType('navigation');
  const first = entries[0] as PerformanceNavigationTiming | undefined;
  return first?.type ?? null;
}

/**
 * Resolves any initial reload diagnostic on page boot in priority order:
 * 1. Native Android diagnostic (e.g. onRenderProcessGone, Activity recreated, shell cache)
 * 2. Web / Vite pending reload stored in sessionStorage
 * 3. Browser Navigation Timing fallback (`type === 'reload'`)
 */
export function consumeInitialReloadDiagnostic(
  deps: {
    consumeNative?: () => NativeReloadDiagnosticPayload | null;
    storage?: Storage | null;
    navigationType?: string | null;
    now?: () => number;
  } = {}
): ReloadDiagnosticEvent | null {
  const nativeDiag = normalizeNativeDiagnostic(
    (deps.consumeNative ?? consumePendingNativeReloadDiagnostic)()
  );
  const webDiag = consumePendingWebReload({ storage: deps.storage });
  if (nativeDiag) return nativeDiag;
  if (webDiag) return webDiag;

  const navType = deps.navigationType !== undefined ? deps.navigationType : getNavigationType();
  if (navType === 'reload') {
    const timestampMs = (deps.now ?? Date.now)();
    return {
      id: nextDiagnosticId(timestampMs),
      cause: 'Browser / WebView reload',
      detail: 'Page reloaded without a recorded app/Vite trigger',
      source: 'browser',
      timestampMs,
    };
  }
  return null;
}

let viteHookInstalled = false;

export function installReloadDiagnosticHooks(): void {
  ensureNativeCallbacksRegistered();
  if (viteHookInstalled) return;
  viteHookInstalled = true;

  if (import.meta.hot) {
    import.meta.hot.on('vite:beforeFullReload', (payload?: { path?: string }) => {
      recordPendingWebReload('Vite full-reload', formatViteFullReloadDetail(payload), 'vite');
    });
  }
}

export function subscribeLiveNativeReloadDiagnostics(
  onDiagnostic: (event: ReloadDiagnosticEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureNativeCallbacksRegistered();
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<NativeReloadDiagnosticPayload>;
    const normalized = normalizeNativeDiagnostic(custom.detail);
    if (normalized) {
      onDiagnostic(normalized);
    }
  };
  window.addEventListener(NATIVE_RELOAD_DIAGNOSTIC_EVENT, handler);
  return () => {
    window.removeEventListener(NATIVE_RELOAD_DIAGNOSTIC_EVENT, handler);
  };
}
