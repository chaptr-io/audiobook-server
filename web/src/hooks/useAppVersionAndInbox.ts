import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api/client';
import { scansApi } from '../lib/api/scans';
import { compareAppVersions, WEB_APP_VERSION } from '../lib/app-version';
import { getNativeAppVersion } from '../lib/native-bridge';
import type { AndroidApkInfo, User } from '../types/api';

interface UseAppVersionAndInboxOptions {
  user: User | null;
  isAdmin: boolean;
  startupReady: boolean;
}

function scheduleIdleCallback(cb: () => void, timeoutMs = 1500): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => cb(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const timer = globalThis.setTimeout(cb, timeoutMs);
  return () => globalThis.clearTimeout(timer);
}

export function useAppVersionAndInbox({
  user,
  isAdmin,
  startupReady,
}: UseAppVersionAndInboxOptions) {
  const [androidApk, setAndroidApk] = useState<AndroidApkInfo | null>(null);
  const androidApkRequestIdRef = useRef(0);
  const lastAndroidApkFetchAtRef = useRef(0);
  const [latestWebVersion, setLatestWebVersion] = useState<string | null>(null);
  const webVersionRequestIdRef = useRef(0);
  const lastWebVersionFetchAtRef = useRef(0);
  const [inboxCount, setInboxCount] = useState(0);
  const inboxCountRequestIdRef = useRef(0);
  const inboxCountAbortRef = useRef<AbortController | null>(null);
  const inboxCountLastFetchAtRef = useRef(0);
  const refreshInboxCountRef = useRef<(options?: { force?: boolean }) => void>(() => {});

  const nativeAppVersion = getNativeAppVersion();
  const hasAndroidUpdate = Boolean(
    nativeAppVersion &&
    androidApk?.available &&
    androidApk.version &&
    compareAppVersions(androidApk.version, nativeAppVersion) > 0
  );
  const hasWebUpdate = Boolean(
    latestWebVersion && compareAppVersions(latestWebVersion, WEB_APP_VERSION) > 0
  );
  const hasAnyAppUpdate = hasAndroidUpdate || hasWebUpdate;

  const refreshWebVersion = useCallback((options?: { force?: boolean }) => {
    const now = Date.now();
    if (!options?.force && now - lastWebVersionFetchAtRef.current < 15_000) {
      return;
    }
    lastWebVersionFetchAtRef.current = now;
    const requestId = ++webVersionRequestIdRef.current;
    fetch('/api/changelog?platform=web&page=1&limit=1', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            latestWebVersion?: unknown;
            items?: Array<{ version?: unknown }>;
          } | null
        ) => {
          if (webVersionRequestIdRef.current !== requestId) return;
          const latest =
            typeof data?.latestWebVersion === 'string'
              ? data.latestWebVersion
              : data?.items?.[0]?.version;
          if (typeof latest === 'string' && latest.trim()) {
            setLatestWebVersion(latest.trim());
          }
        }
      )
      .catch(() => {
        if (webVersionRequestIdRef.current === requestId) {
          lastWebVersionFetchAtRef.current = 0;
        }
      });
  }, []);

  const refreshAndroidApk = useCallback(
    (options?: { force?: boolean }) => {
      if (!user) {
        androidApkRequestIdRef.current += 1;
        lastAndroidApkFetchAtRef.current = 0;
        setAndroidApk(null);
        return;
      }
      const now = Date.now();
      if (!options?.force && now - lastAndroidApkFetchAtRef.current < 5000) {
        return;
      }
      lastAndroidApkFetchAtRef.current = now;
      const requestId = ++androidApkRequestIdRef.current;
      scansApi
        .androidApkInfo()
        .then((info) => {
          if (androidApkRequestIdRef.current === requestId) {
            setAndroidApk(info);
          }
        })
        .catch(() => {
          // Keep the previous known APK metadata on transient failures and allow retry.
          if (androidApkRequestIdRef.current === requestId) {
            lastAndroidApkFetchAtRef.current = 0;
          }
        });
    },
    [user]
  );

  const applyAndroidApkUpdate = useCallback((info: AndroidApkInfo) => {
    androidApkRequestIdRef.current += 1;
    lastAndroidApkFetchAtRef.current = Date.now();
    setAndroidApk(info);
  }, []);

  const forceRefreshAndroidApk = useCallback(() => {
    refreshAndroidApk({ force: true });
  }, [refreshAndroidApk]);

  const refreshInboxCount = useCallback(
    (options?: { force?: boolean }) => {
      if (!isAdmin) {
        inboxCountRequestIdRef.current += 1;
        inboxCountAbortRef.current?.abort();
        inboxCountAbortRef.current = null;
        inboxCountLastFetchAtRef.current = 0;
        setInboxCount(0);
        return;
      }
      const now = Date.now();
      if (!options?.force && now - inboxCountLastFetchAtRef.current < 10_000) {
        return;
      }
      inboxCountLastFetchAtRef.current = now;
      inboxCountAbortRef.current?.abort();
      const controller = new AbortController();
      inboxCountAbortRef.current = controller;
      const requestId = ++inboxCountRequestIdRef.current;

      apiRequest<{ count: number }>('/api/admin/inbox/count', { signal: controller.signal })
        .then((res) => {
          if (inboxCountRequestIdRef.current === requestId && !controller.signal.aborted) {
            setInboxCount(Math.max(0, res.count));
          }
        })
        .catch(() => {
          // Preserve last known inbox count when offline or on transient errors, and allow retry.
          if (inboxCountRequestIdRef.current === requestId && !controller.signal.aborted) {
            inboxCountLastFetchAtRef.current = 0;
          }
        })
        .finally(() => {
          if (inboxCountAbortRef.current === controller) {
            inboxCountAbortRef.current = null;
          }
        });
    },
    [isAdmin]
  );

  refreshInboxCountRef.current = refreshInboxCount;

  const handleInboxCountChanged = useCallback(
    (nextCount?: number) => {
      if (!isAdmin) return;
      if (typeof nextCount === 'number' && Number.isFinite(nextCount)) {
        inboxCountRequestIdRef.current += 1;
        inboxCountAbortRef.current?.abort();
        inboxCountAbortRef.current = null;
        inboxCountLastFetchAtRef.current = Date.now();
        setInboxCount(Math.max(0, Math.trunc(nextCount)));
        return;
      }
      refreshInboxCount({ force: true });
    },
    [isAdmin, refreshInboxCount]
  );

  useEffect(() => {
    if (!isAdmin) {
      refreshInboxCount({ force: true });
      return;
    }
    let cancelIdle: (() => void) | undefined;
    if (startupReady) {
      cancelIdle = scheduleIdleCallback(() => refreshInboxCount());
    }
    return () => {
      cancelIdle?.();
      inboxCountAbortRef.current?.abort();
    };
  }, [isAdmin, refreshInboxCount, startupReady]);

  useEffect(() => {
    if (!isAdmin || !startupReady) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshInboxCount();
      }
    };
    const handleOnline = () => {
      refreshInboxCount();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [isAdmin, refreshInboxCount, startupReady]);

  useEffect(() => {
    if (!startupReady) return;
    return scheduleIdleCallback(() => refreshWebVersion());
  }, [refreshWebVersion, startupReady]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshWebVersion();
      }
    };
    const handleOnline = () => {
      refreshWebVersion();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshWebVersion]);

  useEffect(() => {
    if (!user) {
      refreshAndroidApk({ force: true });
      return;
    }
    if (!startupReady) return;
    return scheduleIdleCallback(() => refreshAndroidApk());
  }, [refreshAndroidApk, startupReady, user]);

  useEffect(() => {
    if (!user) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshAndroidApk();
      }
    };
    const handleOnline = () => {
      refreshAndroidApk();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshAndroidApk, user]);

  return {
    androidApk,
    latestWebVersion,
    nativeAppVersion,
    hasAndroidUpdate,
    hasWebUpdate,
    hasAnyAppUpdate,
    inboxCount,
    refreshWebVersion,
    refreshAndroidApk,
    applyAndroidApkUpdate,
    forceRefreshAndroidApk,
    refreshInboxCount,
    refreshInboxCountRef,
    handleInboxCountChanged,
  };
}
