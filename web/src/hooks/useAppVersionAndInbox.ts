import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api/client';
import { scansApi } from '../lib/api/scans';
import { compareAppVersions, WEB_APP_VERSION } from '../lib/app-version';
import { getNativeAppVersion } from '../lib/native-bridge';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { AndroidApkInfo, User } from '../types/api';

interface UseAppVersionAndInboxOptions {
  user: User | null;
  isAdmin: boolean;
  startupReady: boolean;
}

const WEB_VERSION_STALE_MS = 15_000;
const ANDROID_APK_STALE_MS = 5_000;
const INBOX_COUNT_STALE_MS = 10_000;

function scheduleIdleCallback(cb: () => void, timeoutMs = 1500): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => cb(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const timer = globalThis.setTimeout(cb, timeoutMs);
  return () => globalThis.clearTimeout(timer);
}

async function fetchLatestWebVersion(): Promise<string | null> {
  const res = await fetch('/api/changelog?platform=web&page=1&limit=1', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Changelog request failed (${res.status})`);
  }
  const data = (await res.json()) as {
    latestWebVersion?: unknown;
    items?: Array<{ version?: unknown }>;
  } | null;
  const latest =
    typeof data?.latestWebVersion === 'string' ? data.latestWebVersion : data?.items?.[0]?.version;
  return typeof latest === 'string' && latest.trim() ? latest.trim() : null;
}

async function fetchInboxCount(signal?: AbortSignal): Promise<number> {
  const res = await apiRequest<{ count: number }>('/api/inbox/count', signal ? { signal } : {});
  return Math.max(0, res.count);
}

export function useAppVersionAndInbox({
  user,
  isAdmin,
  startupReady,
}: UseAppVersionAndInboxOptions) {
  const queryClient = useAppQueryClient();
  const [idleReady, setIdleReady] = useState(false);
  const refreshInboxCountRef = useRef<(options?: { force?: boolean }) => void>(() => {});

  useEffect(() => {
    if (!startupReady) {
      setIdleReady(false);
      return;
    }
    return scheduleIdleCallback(() => setIdleReady(true));
  }, [startupReady]);

  const webVersionQuery = useAppQuery({
    queryKey: queryKeys.appMeta.webVersion(),
    queryFn: fetchLatestWebVersion,
    enabled: idleReady,
    staleTime: WEB_VERSION_STALE_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const androidApkQuery = useAppQuery({
    queryKey: queryKeys.appMeta.androidApk(),
    queryFn: () => scansApi.androidApkInfo(),
    enabled: Boolean(user) && idleReady,
    staleTime: ANDROID_APK_STALE_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const inboxCountQuery = useAppQuery({
    queryKey: queryKeys.inbox.count(),
    queryFn: ({ signal }) => fetchInboxCount(signal),
    enabled: isAdmin && idleReady,
    staleTime: INBOX_COUNT_STALE_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const androidApk = user ? (androidApkQuery.data ?? null) : null;
  const latestWebVersion = webVersionQuery.data ?? null;
  const inboxCount = isAdmin ? (inboxCountQuery.data ?? 0) : 0;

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

  const refreshWebVersion = useCallback(
    (options?: { force?: boolean }) => {
      void queryClient
        .fetchQuery({
          queryKey: queryKeys.appMeta.webVersion(),
          queryFn: fetchLatestWebVersion,
          staleTime: options?.force ? 0 : WEB_VERSION_STALE_MS,
        })
        .catch(() => {
          // Keep previous known version on transient failure
        });
    },
    [queryClient]
  );

  const refreshAndroidApk = useCallback(
    (options?: { force?: boolean }) => {
      if (!user) {
        queryClient.removeQueries({ queryKey: queryKeys.appMeta.androidApk() });
        return;
      }
      void queryClient
        .fetchQuery({
          queryKey: queryKeys.appMeta.androidApk(),
          queryFn: () => scansApi.androidApkInfo(),
          staleTime: options?.force ? 0 : ANDROID_APK_STALE_MS,
        })
        .catch(() => {
          // Keep previous known APK metadata on transient failure
        });
    },
    [queryClient, user]
  );

  const applyAndroidApkUpdate = useCallback(
    (info: AndroidApkInfo) => {
      queryClient.setQueryData(queryKeys.appMeta.androidApk(), info);
    },
    [queryClient]
  );

  const forceRefreshAndroidApk = useCallback(() => {
    refreshAndroidApk({ force: true });
  }, [refreshAndroidApk]);

  const refreshInboxCount = useCallback(
    (options?: { force?: boolean }) => {
      if (!isAdmin) {
        queryClient.removeQueries({ queryKey: queryKeys.inbox.count() });
        return;
      }
      void queryClient
        .fetchQuery({
          queryKey: queryKeys.inbox.count(),
          queryFn: ({ signal }) => fetchInboxCount(signal),
          staleTime: options?.force ? 0 : INBOX_COUNT_STALE_MS,
        })
        .catch(() => {
          // Preserve last known inbox count when offline or on transient errors
        });
    },
    [isAdmin, queryClient]
  );

  refreshInboxCountRef.current = refreshInboxCount;

  const handleInboxCountChanged = useCallback(
    (nextCount?: number) => {
      if (!isAdmin) return;
      if (typeof nextCount === 'number' && Number.isFinite(nextCount)) {
        queryClient.setQueryData(queryKeys.inbox.count(), Math.max(0, Math.trunc(nextCount)));
        return;
      }
      refreshInboxCount({ force: true });
    },
    [isAdmin, queryClient, refreshInboxCount]
  );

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
