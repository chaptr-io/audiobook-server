import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { authApi } from '../lib/api/auth';
import {
  ApiError,
  type AuthRefreshResult,
  clearInFlightGetRequests,
  markSessionFresh,
  refreshAuthCookieDetailed,
  setAuthExpiredHandler,
  waitForInFlightAuthRefresh,
} from '../lib/api/client';
import { SERVER_RECONNECTED_EVENT } from '../lib/events';
import { detectDeviceName } from '../lib/format';
import {
  clearNativeAuth,
  clearNativeAuthAndOfflineData,
  getNativeActiveServerId,
  getNativeActiveUsername,
  getNativeDeviceName,
  isNativeAndroid,
  NATIVE_AUTH_EXPIRED_EVENT,
  syncNativeAuthTokens,
} from '../lib/native-bridge';
import { setOfflineMeta } from '../lib/offline-db';
import { clearAppQueryCache } from '../lib/query-client';
import { recordPendingWebReload } from '../lib/reload-diagnostics';
import { dismissAllToasts } from '../lib/toast-dismiss';
import {
  getSavedWebAccount,
  listSavedWebAccounts,
  removeSavedWebAccount,
  type SavedWebAccount,
  upsertSavedWebAccount,
  WEB_ACCOUNTS_CHANGED_EVENT,
  WEB_ACCOUNTS_KEY,
} from '../lib/web-accounts';
import type { User } from '../types/api';

const CACHED_AUTH_KEY = 'audiobook_cached_auth_v1';
export const OFFLINE_OWNER_USER_ID_KEY = 'audiobook_offline_owner_user_id_v1';
const LOGGED_OUT_OWNER_SENTINEL = '__logged_out__';

interface CachedAuth {
  user: User;
  sessionId: string | null;
  nativeServerId?: string | null;
}

function readOfflineOwnerUserId(): string | null {
  try {
    const raw = localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY);
    return raw && raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

function writeOfflineOwnerUserId(userId: string): void {
  try {
    localStorage.setItem(OFFLINE_OWNER_USER_ID_KEY, userId);
  } catch {
    // ignore storage errors
  }
  void setOfflineMeta('ownerUserId', userId);
}

export async function clearCrossUserOfflineCaches(): Promise<void> {
  clearInFlightGetRequests();
  dismissAllToasts();
  clearAppQueryCache();
  const { runCrossUserOfflineCacheCleanup } = await import('../lib/cross-user-cache-cleanup');
  await runCrossUserOfflineCacheCleanup();
}

async function reconcileOfflineOwner(nextUserId: string): Promise<void> {
  const prevOwner = readOfflineOwnerUserId();
  if (prevOwner && prevOwner !== nextUserId) {
    await clearCrossUserOfflineCaches();
  }
  writeOfflineOwnerUserId(nextUserId);
  await setOfflineMeta('ownerUserId', nextUserId);
}

function readCachedAuth(): CachedAuth | null {
  try {
    const raw = localStorage.getItem(CACHED_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAuth;
    if (!parsed?.user?.id || !parsed?.user?.username) return null;
    if (isNativeAndroid()) {
      const activeServerId = getNativeActiveServerId();
      const activeUsername = getNativeActiveUsername();
      if (activeUsername === null) return null;
      if (parsed.user.username !== activeUsername) return null;
      if (activeServerId && parsed.nativeServerId && parsed.nativeServerId !== activeServerId) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedAuth(user: User, sessionId: string | null): void {
  try {
    const nativeServerId = isNativeAndroid() ? getNativeActiveServerId() : null;
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify({ user, sessionId, nativeServerId }));
  } catch {
    // ignore storage errors
  }
}

function clearCachedAuth(opts?: { preserveOwner?: boolean }): void {
  if (opts?.preserveOwner && !readOfflineOwnerUserId()) {
    const cached = readCachedAuth();
    if (cached?.user?.id) {
      writeOfflineOwnerUserId(cached.user.id);
    }
  }
  try {
    localStorage.removeItem(CACHED_AUTH_KEY);
  } catch {
    // ignore
  }
}

interface AuthContextValue {
  user: User | null;
  sessionId: string | null;
  loading: boolean;
  authVerified: boolean;
  isOfflineAuth: boolean;
  savedAccounts: SavedWebAccount[];
  login: (username: string, password: string, deviceName?: string) => Promise<void>;
  register: (username: string, password: string, deviceName?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  switchAccount: (userId: string, options?: { onBeforeReload?: () => void }) => Promise<void>;
  addAccount: (
    username: string,
    password: string,
    deviceName?: string,
    options?: { onBeforeReload?: () => void }
  ) => Promise<void>;
  removeSavedAccount: (userId: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export type RefreshUserOutcome =
  | { status: 'ok'; user: User; sessionId: string }
  | { status: 'unauthorized' }
  | { status: 'transient_error' };

export async function resolveRefreshUserSession(
  fetchMe: () => Promise<{ user: User; sessionId: string }>,
  refreshCookie: () => Promise<AuthRefreshResult>
): Promise<RefreshUserOutcome> {
  try {
    const res = await fetchMe();
    return { status: 'ok', user: res.user, sessionId: res.sessionId };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      if (err.authRefreshTransient) {
        return { status: 'transient_error' };
      }
      const refreshResult = await refreshCookie();
      if (refreshResult === 'ok') {
        try {
          const res = await fetchMe();
          return { status: 'ok', user: res.user, sessionId: res.sessionId };
        } catch (retryErr) {
          if (
            retryErr instanceof ApiError &&
            (retryErr.status === 401 ||
              (retryErr.status === 403 && retryErr.code === 'account_disabled')) &&
            !retryErr.authRefreshTransient
          ) {
            return { status: 'unauthorized' };
          }
          return { status: 'transient_error' };
        }
      }
      return refreshResult === 'unauthorized'
        ? { status: 'unauthorized' }
        : { status: 'transient_error' };
    }
    if (err instanceof ApiError && err.status === 403 && err.code === 'account_disabled') {
      return { status: 'unauthorized' };
    }
    return { status: 'transient_error' };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialAuth] = useState<CachedAuth | null>(() => readCachedAuth());
  const [user, setUser] = useState<User | null>(() => initialAuth?.user ?? null);
  const [sessionId, setSessionId] = useState<string | null>(() => initialAuth?.sessionId ?? null);
  const [loading, setLoading] = useState<boolean>(() => initialAuth === null);
  const [authVerified, setAuthVerified] = useState<boolean>(false);
  const [isOfflineAuth, setIsOfflineAuth] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedWebAccount[]>(() =>
    isNativeAndroid() ? [] : listSavedWebAccounts()
  );
  const authGenRef = useRef(0);

  useEffect(() => {
    const handleAuthExpired = () => {
      authGenRef.current += 1;
      clearInFlightGetRequests();
      dismissAllToasts();
      clearAppQueryCache();
      clearNativeAuth();
      clearCachedAuth({ preserveOwner: true });
      // Preserve offline downloads & pending progress queues across session expiry
      // (matching Android) so re-signing in can flush unsynced offline progress.
      setIsOfflineAuth(false);
      setAuthVerified(false);
      setUser(null);
      setSessionId(null);
    };
    setAuthExpiredHandler(handleAuthExpired);
    window.addEventListener(NATIVE_AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => {
      setAuthExpiredHandler(null);
      window.removeEventListener(NATIVE_AUTH_EXPIRED_EVENT, handleAuthExpired);
    };
  }, []);

  // Keep saved web accounts synchronized across tabs (storage event) and background token refreshes
  useEffect(() => {
    if (isNativeAndroid()) return;
    const syncSavedAccounts = () => {
      setSavedAccounts(listSavedWebAccounts());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === WEB_ACCOUNTS_KEY || e.key === null) {
        syncSavedAccounts();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(WEB_ACCOUNTS_CHANGED_EVENT, syncSavedAccounts);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(WEB_ACCOUNTS_CHANGED_EVENT, syncSavedAccounts);
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrate() {
      const gen = authGenRef.current;
      try {
        const outcome = await resolveRefreshUserSession(
          () => authApi.me(),
          refreshAuthCookieDetailed
        );
        if (!active || authGenRef.current !== gen) return;
        if (outcome.status === 'ok') {
          await reconcileOfflineOwner(outcome.user.id);
          if (!active || authGenRef.current !== gen) return;
          markSessionFresh();
          writeCachedAuth(outcome.user, outcome.sessionId);
          setIsOfflineAuth(false);
          setAuthVerified(true);
          setUser(outcome.user);
          setSessionId(outcome.sessionId);
          if (!isNativeAndroid()) {
            setSavedAccounts(listSavedWebAccounts());
          }
          return;
        }
        if (outcome.status === 'unauthorized') {
          dismissAllToasts();
          if (initialAuth) {
            clearAppQueryCache();
          }
          clearNativeAuth();
          clearCachedAuth({ preserveOwner: true });
          setIsOfflineAuth(false);
          setUser(null);
          setSessionId(null);
          return;
        }
        const cached = readCachedAuth();
        if (cached) {
          setUser(cached.user);
          setSessionId(cached.sessionId);
          setIsOfflineAuth(true);
          return;
        }
        setIsOfflineAuth(false);
        setUser(null);
        setSessionId(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  // Re-verify cached offline auth automatically when connectivity/server returns
  useEffect(() => {
    if (!isOfflineAuth) return;
    let active = true;
    let verifying = false;

    const verifyOnlineAuth = async () => {
      if (!active || verifying) return;
      verifying = true;
      const gen = authGenRef.current;
      try {
        const outcome = await resolveRefreshUserSession(
          () => authApi.me(),
          refreshAuthCookieDetailed
        );
        if (!active || authGenRef.current !== gen) return;
        if (outcome.status === 'ok') {
          await reconcileOfflineOwner(outcome.user.id);
          if (!active || authGenRef.current !== gen) return;
          markSessionFresh();
          writeCachedAuth(outcome.user, outcome.sessionId);
          setIsOfflineAuth(false);
          setAuthVerified(true);
          setUser(outcome.user);
          setSessionId(outcome.sessionId);
        } else if (outcome.status === 'unauthorized') {
          dismissAllToasts();
          clearAppQueryCache();
          clearNativeAuth();
          clearCachedAuth({ preserveOwner: true });
          setIsOfflineAuth(false);
          setUser(null);
          setSessionId(null);
        }
      } finally {
        verifying = false;
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void verifyOnlineAuth();
      }
    };
    const intervalId = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        void verifyOnlineAuth();
      }
    }, 20_000);

    const onOnline = () => {
      void verifyOnlineAuth();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener(SERVER_RECONNECTED_EVENT, onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnline);
      window.removeEventListener(SERVER_RECONNECTED_EVENT, onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isOfflineAuth]);

  const login = useCallback(async (username: string, password: string, deviceName?: string) => {
    const gen = ++authGenRef.current;
    const resolvedDevice = deviceName?.trim() || getNativeDeviceName() || detectDeviceName();
    const res = await authApi.login(username, password, resolvedDevice);
    if (authGenRef.current !== gen) return;
    await reconcileOfflineOwner(res.user.id);
    if (authGenRef.current !== gen) return;
    markSessionFresh();
    writeCachedAuth(res.user, res.sessionId);
    setIsOfflineAuth(false);
    setAuthVerified(true);
    if (res.accessToken && res.refreshToken) {
      syncNativeAuthTokens({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        sessionId: res.sessionId,
        user: res.user,
      });
    }
    if (!isNativeAndroid()) {
      setSavedAccounts(
        upsertSavedWebAccount({
          user: res.user,
          sessionId: res.sessionId,
        })
      );
    }
    setUser(res.user);
    setSessionId(res.sessionId);
  }, []);

  const register = useCallback(async (username: string, password: string, deviceName?: string) => {
    const gen = ++authGenRef.current;
    const resolvedDevice = deviceName?.trim() || getNativeDeviceName() || detectDeviceName();
    const res = await authApi.register(username, password, resolvedDevice);
    if (authGenRef.current !== gen) return;
    await reconcileOfflineOwner(res.user.id);
    if (authGenRef.current !== gen) return;
    markSessionFresh();
    writeCachedAuth(res.user, res.sessionId);
    setIsOfflineAuth(false);
    setAuthVerified(true);
    if (res.accessToken && res.refreshToken) {
      syncNativeAuthTokens({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        sessionId: res.sessionId,
        user: res.user,
      });
    }
    if (!isNativeAndroid()) {
      setSavedAccounts(
        upsertSavedWebAccount({
          user: res.user,
          sessionId: res.sessionId,
        })
      );
    }
    setUser(res.user);
    setSessionId(res.sessionId);
  }, []);

  const logout = useCallback(async () => {
    authGenRef.current += 1;
    const currentUserId = user?.id;
    try {
      await authApi.logout();
    } catch {
      // Clear local state regardless
    } finally {
      clearNativeAuthAndOfflineData();
      clearCachedAuth();
      writeOfflineOwnerUserId(LOGGED_OUT_OWNER_SENTINEL);
      if (!isNativeAndroid() && currentUserId) {
        setSavedAccounts(removeSavedWebAccount(currentUserId));
      }
      setIsOfflineAuth(false);
      setAuthVerified(false);
      setUser(null);
      setSessionId(null);
      await clearCrossUserOfflineCaches();
    }
  }, [user?.id]);

  const syncOutgoingAccountBeforeSwitch = useCallback(async () => {
    await waitForInFlightAuthRefresh();
    if (!user) return;
    const savedCurrent = getSavedWebAccount(user.id);
    if (!savedCurrent || (sessionId && savedCurrent.sessionId !== sessionId)) {
      await refreshAuthCookieDetailed();
    }
  }, [sessionId, user]);

  const switchAccount = useCallback(
    async (userId: string, options?: { onBeforeReload?: () => void }) => {
      if (isNativeAndroid()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new ApiError(0, 'Switching accounts requires an online connection.');
      }
      if (!getSavedWebAccount(userId)) {
        setSavedAccounts(listSavedWebAccounts());
        throw new ApiError(401, 'Saved session not found. Please sign in again.');
      }

      await syncOutgoingAccountBeforeSwitch();

      // Re-read after awaiting in-flight/outgoing refresh so we always use the freshest rotated token
      const latestTarget = getSavedWebAccount(userId);
      if (!latestTarget) {
        setSavedAccounts(listSavedWebAccounts());
        throw new ApiError(401, 'Saved session not found. Please sign in again.');
      }

      const applySwitchedSession = async (
        res: Awaited<ReturnType<typeof authApi.switchAccount>>
      ) => {
        authGenRef.current += 1;
        await clearCrossUserOfflineCaches();
        writeOfflineOwnerUserId(res.user.id);
        setSavedAccounts(
          upsertSavedWebAccount({
            user: res.user,
            sessionId: res.sessionId,
          })
        );
        writeCachedAuth(res.user, res.sessionId);
        markSessionFresh();
        options?.onBeforeReload?.();
        recordPendingWebReload('Account switch reload', 'Reloaded after switching account', 'web');
        window.location.reload();
      };

      try {
        const res = await authApi.switchAccount(userId);
        await applySwitchedSession(res);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setSavedAccounts(removeSavedWebAccount(userId));
        }
        throw err;
      }
    },
    [syncOutgoingAccountBeforeSwitch]
  );

  const addAccount = useCallback(
    async (
      username: string,
      password: string,
      deviceName?: string,
      options?: { onBeforeReload?: () => void }
    ) => {
      if (isNativeAndroid()) return;
      await syncOutgoingAccountBeforeSwitch();
      const resolvedDevice = deviceName?.trim() || detectDeviceName();
      const res = await authApi.login(username, password, resolvedDevice);
      authGenRef.current += 1;
      await clearCrossUserOfflineCaches();
      writeOfflineOwnerUserId(res.user.id);
      setSavedAccounts(
        upsertSavedWebAccount({
          user: res.user,
          sessionId: res.sessionId,
        })
      );
      writeCachedAuth(res.user, res.sessionId);
      markSessionFresh();
      options?.onBeforeReload?.();
      recordPendingWebReload(
        'Account added reload',
        'Reloaded after signing into new account',
        'web'
      );
      window.location.reload();
    },
    [syncOutgoingAccountBeforeSwitch]
  );

  const removeSavedAccount = useCallback((userId: string) => {
    if (isNativeAndroid()) return;
    setSavedAccounts(removeSavedWebAccount(userId));
    void authApi.removeSavedAccount(userId).catch(() => {});
  }, []);

  const refreshUser = useCallback(async () => {
    const gen = authGenRef.current;
    const outcome = await resolveRefreshUserSession(() => authApi.me(), refreshAuthCookieDetailed);
    if (authGenRef.current !== gen) return;
    if (outcome.status === 'ok') {
      await reconcileOfflineOwner(outcome.user.id);
      if (authGenRef.current !== gen) return;
      markSessionFresh();
      writeCachedAuth(outcome.user, outcome.sessionId);
      setIsOfflineAuth(false);
      setUser(outcome.user);
      setSessionId(outcome.sessionId);
    } else if (outcome.status === 'unauthorized') {
      dismissAllToasts();
      clearAppQueryCache();
      clearNativeAuth();
      clearCachedAuth({ preserveOwner: true });
      setIsOfflineAuth(false);
      setAuthVerified(false);
      setUser(null);
      setSessionId(null);
    }
  }, []);

  const authContextValue = useMemo<AuthContextValue>(
    () => ({
      user,
      sessionId,
      loading,
      authVerified,
      isOfflineAuth,
      savedAccounts,
      login,
      register,
      logout,
      refreshUser,
      switchAccount,
      addAccount,
      removeSavedAccount,
    }),
    [
      user,
      sessionId,
      loading,
      authVerified,
      isOfflineAuth,
      savedAccounts,
      login,
      register,
      logout,
      refreshUser,
      switchAccount,
      addAccount,
      removeSavedAccount,
    ]
  );

  return <AuthContext.Provider value={authContextValue}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
