import type { AuthResponse } from '../../types/api';
import { isNativeAndroid, nativeRefreshAuthDetailed } from '../native-bridge';
import { updateSavedWebAccountTokens } from '../web-accounts';

export class ApiError extends Error {
  public readonly authRefreshTransient: boolean;
  public readonly code: string | undefined;

  constructor(
    public readonly status: number,
    message: string,
    options?: { authRefreshTransient?: boolean; code?: string }
  ) {
    super(message);
    this.name = 'ApiError';
    this.authRefreshTransient = options?.authRefreshTransient ?? false;
    this.code = options?.code;
  }
}

export type AuthRefreshResult = 'ok' | 'unauthorized' | 'transient_error';

let lastAuthRefreshAt = 0;
let refreshInFlight: Promise<AuthRefreshResult> | null = null;
let onAuthExpiredCallback: (() => void) | null = null;

export function setAuthExpiredHandler(cb: (() => void) | null): void {
  onAuthExpiredCallback = cb;
}

export function markSessionFresh(): void {
  const now = Date.now();
  lastAuthRefreshAt = now;
  if (!isNativeAndroid()) {
    writeSharedAuthRefreshAt(now);
  }
}

export async function waitForInFlightAuthRefresh(): Promise<void> {
  if (refreshInFlight) {
    await refreshInFlight;
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const AUTH_REFRESH_TIMEOUT_MS = 15_000;
export const SHARED_AUTH_REFRESH_KEY = 'audiobook_last_auth_refresh_at_v1';
const WEB_AUTH_REFRESH_LOCK_NAME = 'audiobook_auth_refresh';

function readSharedAuthRefreshAt(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(SHARED_AUTH_REFRESH_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeSharedAuthRefreshAt(timestampMs: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SHARED_AUTH_REFRESH_KEY, String(timestampMs));
  } catch {
    // ignore storage errors
  }
}

async function runWithCrossTabRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    let entered = false;
    try {
      return await navigator.locks.request(WEB_AUTH_REFRESH_LOCK_NAME, async () => {
        entered = true;
        return await fn();
      });
    } catch (err) {
      if (entered) throw err;
      // Fall back without cross-tab lock in restricted/opaque origins
    }
  }
  return await fn();
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (!timeoutMs || timeoutMs <= 0) {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const callerSignal = init.signal;
  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  }
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

export async function refreshAuthCookieDetailed(options?: {
  failedRequestStartedAt?: number;
}): Promise<AuthRefreshResult> {
  if (refreshInFlight) return refreshInFlight;

  const failedRequestStartedAt = options?.failedRequestStartedAt;
  if (!isNativeAndroid() && failedRequestStartedAt !== undefined) {
    const sharedBeforeLock = readSharedAuthRefreshAt();
    if (sharedBeforeLock > failedRequestStartedAt) {
      lastAuthRefreshAt = Math.max(lastAuthRefreshAt, sharedBeforeLock);
      return 'ok';
    }
  }

  const promise = (async (): Promise<AuthRefreshResult> => {
    try {
      if (isNativeAndroid()) {
        const result = await nativeRefreshAuthDetailed();
        if (result === 'ok') {
          lastAuthRefreshAt = Date.now();
        }
        return result;
      }

      const sharedBeforeLock = readSharedAuthRefreshAt();
      return await runWithCrossTabRefreshLock(async (): Promise<AuthRefreshResult> => {
        const sharedAfterLock = readSharedAuthRefreshAt();
        if (
          sharedAfterLock > sharedBeforeLock ||
          (failedRequestStartedAt !== undefined && sharedAfterLock > failedRequestStartedAt)
        ) {
          lastAuthRefreshAt = Math.max(lastAuthRefreshAt, sharedAfterLock);
          return 'ok';
        }

        const res = await fetchWithTimeout(
          '/api/auth/refresh',
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ setCookies: true }),
          },
          AUTH_REFRESH_TIMEOUT_MS
        );
        if (res.ok) {
          const refreshedAt = Date.now();
          lastAuthRefreshAt = refreshedAt;
          writeSharedAuthRefreshAt(refreshedAt);
          const data = (await res.json().catch(() => null)) as AuthResponse | null;
          if (data?.user?.id && data?.sessionId) {
            updateSavedWebAccountTokens({
              user: data.user,
              sessionId: data.sessionId,
            });
          }
          return 'ok';
        }
        if (res.status === 401) {
          return 'unauthorized';
        }
        if (res.status === 403) {
          // Only treat 403 as permanent auth expiry when our API explicitly reports a disabled account;
          // HTML WAF/proxy/CSRF 403s must stay transient so offline tokens & downloads are never wiped.
          const ct = (res.headers.get('content-type') ?? '').toLowerCase();
          if (ct.includes('application/json')) {
            const errData = (await res.json().catch(() => null)) as {
              code?: unknown;
              error?: unknown;
            } | null;
            if (errData?.code === 'account_disabled') {
              return 'unauthorized';
            }
          }
          return 'transient_error';
        }
        return 'transient_error';
      });
    } catch {
      return 'transient_error';
    }
  })();

  refreshInFlight = promise;
  void promise.finally(() => {
    if (refreshInFlight === promise) {
      refreshInFlight = null;
    }
  });

  return promise;
}

export async function refreshAuthCookie(): Promise<boolean> {
  return (await refreshAuthCookieDetailed()) === 'ok';
}

export async function ensureFreshSessionDetailed(
  maxAgeMs = 8 * 60 * 1000
): Promise<AuthRefreshResult> {
  const effectiveLastRefreshAt = isNativeAndroid()
    ? lastAuthRefreshAt
    : Math.max(lastAuthRefreshAt, readSharedAuthRefreshAt());
  if (Date.now() - effectiveLastRefreshAt < maxAgeMs) {
    return 'ok';
  }
  const result = await refreshAuthCookieDetailed();
  if (result === 'unauthorized') {
    onAuthExpiredCallback?.();
  }
  return result;
}

export async function ensureFreshSession(maxAgeMs = 8 * 60 * 1000): Promise<boolean> {
  return (await ensureFreshSessionDetailed(maxAgeMs)) === 'ok';
}

async function parseErrorResponse(res: Response): Promise<{ message: string; code?: string }> {
  try {
    const data = (await res.json()) as { error?: string; code?: string };
    if (data?.error) {
      return {
        message: data.error,
        ...(typeof data.code === 'string' ? { code: data.code } : {}),
      };
    }
  } catch {
    // ignore non-JSON error
  }
  return { message: res.statusText || `Request failed (${res.status})` };
}

export async function parseErrorMessage(res: Response): Promise<string> {
  return (await parseErrorResponse(res)).message;
}

const GET_RETRY_DELAYS_MS = [300, 800];
const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);

function isIdempotentGet(init: RequestInit): boolean {
  const method = init.method?.toUpperCase();
  return !method || method === 'GET';
}

function isAbortFromCaller(init: RequestInit): boolean {
  return Boolean(init.signal?.aborted);
}

async function fetchWithRetry(
  path: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const canRetry = isIdempotentGet(init);
  let attempt = 0;
  while (true) {
    try {
      const res = await fetchWithTimeout(
        path,
        {
          ...init,
          credentials: 'include',
        },
        timeoutMs
      );
      if (
        canRetry &&
        RETRYABLE_HTTP_STATUSES.has(res.status) &&
        attempt < GET_RETRY_DELAYS_MS.length &&
        !isAbortFromCaller(init)
      ) {
        const baseDelay = GET_RETRY_DELAYS_MS[attempt]!;
        const jitter = Math.floor(Math.random() * 100);
        attempt += 1;
        await new Promise((r) => globalThis.setTimeout(r, baseDelay + jitter));
        continue;
      }
      return res;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'TimeoutError') {
        throw err;
      }
      if (canRetry && attempt < GET_RETRY_DELAYS_MS.length && !isAbortFromCaller(init)) {
        const baseDelay = GET_RETRY_DELAYS_MS[attempt]!;
        const jitter = Math.floor(Math.random() * 100);
        attempt += 1;
        await new Promise((r) => globalThis.setTimeout(r, baseDelay + jitter));
        continue;
      }
      throw err;
    }
  }
}

const NON_RETRYABLE_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/auth/status',
]);

function isNonRetryableAuthPath(path: string): boolean {
  const pathname = path.split('?')[0] ?? path;
  return NON_RETRYABLE_AUTH_PATHS.has(pathname) || pathname.startsWith('/api/auth/saved-accounts/');
}

const inFlightGetRequests = new Map<string, Promise<unknown>>();

export function clearInFlightGetRequests(): void {
  inFlightGetRequests.clear();
}

function canDedupeGetRequest(init: RequestInit): boolean {
  return (
    isIdempotentGet(init) &&
    !init.signal &&
    init.cache !== 'no-store' &&
    !init.headers &&
    !init.body
  );
}

async function executeApiRequest<T>(
  path: string,
  init: RequestInit,
  options: { retryAuth?: boolean; timeoutMs?: number }
): Promise<T> {
  const retryAuth = options.retryAuth ?? true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const requestStartedAt = Date.now();
  const res = await fetchWithRetry(path, init, timeoutMs);

  if (res.status === 401 && retryAuth && !isNonRetryableAuthPath(path)) {
    const refreshResult = await refreshAuthCookieDetailed({
      failedRequestStartedAt: requestStartedAt,
    });
    if (refreshResult === 'ok') {
      const retryRes = await fetchWithTimeout(
        path,
        {
          ...init,
          credentials: 'include',
        },
        timeoutMs
      );
      if (retryRes.ok) {
        if (retryRes.status === 204) return undefined as T;
        return (await retryRes.json()) as T;
      }
      const parsedRetryErr = await parseErrorResponse(retryRes);
      throw new ApiError(retryRes.status, parsedRetryErr.message, {
        code: parsedRetryErr.code,
      });
    }
    if (refreshResult === 'unauthorized') {
      onAuthExpiredCallback?.();
    } else if (refreshResult === 'transient_error') {
      const parsedErr = await parseErrorResponse(res);
      throw new ApiError(res.status, parsedErr.message, {
        authRefreshTransient: true,
        code: parsedErr.code,
      });
    }
  }

  if (!res.ok) {
    const parsedErr = await parseErrorResponse(res);
    throw new ApiError(res.status, parsedErr.message, { code: parsedErr.code });
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

/**
 * Low-level authenticated JSON fetch transport with GET deduplication, retry, timeout, and 401 refresh.
 * Prefer `typedRequest` from `./typed-client` for all OpenAPI-defined endpoints.
 */
export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { retryAuth?: boolean; timeoutMs?: number } = {}
): Promise<T> {
  if (!canDedupeGetRequest(init)) {
    return executeApiRequest<T>(path, init, options);
  }
  const existing = inFlightGetRequests.get(path);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = executeApiRequest<T>(path, init, options).finally(() => {
    if (inFlightGetRequests.get(path) === promise) {
      inFlightGetRequests.delete(path);
    }
  });
  inFlightGetRequests.set(path, promise);
  return promise;
}
