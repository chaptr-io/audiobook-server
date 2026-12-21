import type { AuthResponse } from '../../types/api';
import { isNativeAndroid, nativeRefreshAuthDetailed } from '../native-bridge';
import { updateSavedWebAccountTokens } from '../web-accounts';

export class ApiError extends Error {
  public readonly authRefreshTransient: boolean;

  constructor(
    public readonly status: number,
    message: string,
    options?: { authRefreshTransient?: boolean }
  ) {
    super(message);
    this.name = 'ApiError';
    this.authRefreshTransient = options?.authRefreshTransient ?? false;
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
  lastAuthRefreshAt = Date.now();
}

export async function waitForInFlightAuthRefresh(): Promise<void> {
  if (refreshInFlight) {
    await refreshInFlight;
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const AUTH_REFRESH_TIMEOUT_MS = 10_000;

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

export async function refreshAuthCookieDetailed(): Promise<AuthRefreshResult> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async (): Promise<AuthRefreshResult> => {
    try {
      if (isNativeAndroid()) {
        const result = await nativeRefreshAuthDetailed();
        if (result === 'ok') {
          lastAuthRefreshAt = Date.now();
        }
        return result;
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
        lastAuthRefreshAt = Date.now();
        const data = (await res.json().catch(() => null)) as AuthResponse | null;
        if (data?.user?.id && data?.sessionId) {
          updateSavedWebAccountTokens({
            user: data.user,
            sessionId: data.sessionId,
          });
        }
        return 'ok';
      }
      if (res.status === 401 || res.status === 403) {
        return 'unauthorized';
      }
      return 'transient_error';
    } catch {
      return 'transient_error';
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function refreshAuthCookie(): Promise<boolean> {
  return (await refreshAuthCookieDetailed()) === 'ok';
}

export async function ensureFreshSessionDetailed(
  maxAgeMs = 8 * 60 * 1000
): Promise<AuthRefreshResult> {
  if (Date.now() - lastAuthRefreshAt < maxAgeMs) {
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

export async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore non-JSON error
  }
  return res.statusText || `Request failed (${res.status})`;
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
  const res = await fetchWithRetry(path, init, timeoutMs);

  if (res.status === 401 && retryAuth && !isNonRetryableAuthPath(path)) {
    const refreshResult = await refreshAuthCookieDetailed();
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
      throw new ApiError(retryRes.status, await parseErrorMessage(retryRes));
    }
    if (refreshResult === 'unauthorized') {
      onAuthExpiredCallback?.();
    } else if (refreshResult === 'transient_error') {
      throw new ApiError(res.status, await parseErrorMessage(res), {
        authRefreshTransient: true,
      });
    }
  }

  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorMessage(res));
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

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
