import { z } from 'zod';
import { BodyTooLargeError, readStreamWithLimit } from '../../lib/read-body';
import {
  fetchWithPinnedDns,
  OutboundUrlError,
  validateOutboundUrlWithAddresses,
} from '../../lib/url-safety';
import type { AppDependencies } from '../../types';

export type UserDataRemoteDirection = 'bidirectional' | 'push' | 'pull';
export const UserDataRemoteDirectionSchema = z.enum(['bidirectional', 'push', 'pull']);

export const REMOTE_SYNC_MAX_AUTH_BYTES = 1 * 1024 * 1024; // 1 MiB
export const REMOTE_SYNC_MAX_EXPORT_BYTES = 25 * 1024 * 1024; // 25 MiB

export class RemoteSyncError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'RemoteSyncError';
    this.status = status;
  }
}

export class RemoteSyncAlreadyRunningError extends RemoteSyncError {
  constructor() {
    super('A remote sync is already running for your account.', 409);
    this.name = 'RemoteSyncAlreadyRunningError';
  }
}

export class RemoteSyncAuthExpiredError extends RemoteSyncError {
  constructor(message = 'Remote sync session expired or was revoked. Please reconnect.') {
    super(message, 401);
    this.name = 'RemoteSyncAuthExpiredError';
  }
}

export interface ResolvedRemoteSyncTarget {
  baseUrl: string;
  resolvedAddresses: string[];
}

export async function resolveRemoteSyncTarget(
  deps: AppDependencies,
  rawUrl: string
): Promise<ResolvedRemoteSyncTarget> {
  let validated: { url: URL; resolvedAddresses: string[] };
  try {
    validated = await validateOutboundUrlWithAddresses(rawUrl, {
      allowPrivate: true,
      dnsLookupFn: deps.dnsLookupFn,
      skipDnsLookup: Boolean(deps.fetchFn && !deps.dnsLookupFn),
    });
  } catch (err) {
    if (err instanceof OutboundUrlError) {
      throw new RemoteSyncError(err.message, 400);
    }
    throw new RemoteSyncError('Remote server URL must be a valid http:// or https:// URL.', 400);
  }
  const cleanPath = validated.url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return {
    baseUrl: `${validated.url.origin}${cleanPath}`,
    resolvedAddresses: validated.resolvedAddresses,
  };
}

export function createPinnedRemoteSyncFetch(
  deps: AppDependencies,
  resolvedAddresses: readonly string[]
): NonNullable<AppDependencies['fetchFn']> {
  if (deps.fetchFn) {
    return deps.fetchFn;
  }
  return (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const body =
      typeof init?.body === 'string' || init?.body instanceof Uint8Array ? init.body : undefined;
    return fetchWithPinnedDns(url, resolvedAddresses, {
      method: init?.method,
      headers,
      body,
      signal: init?.signal ?? undefined,
    });
  };
}

export function formatRemoteSyncFetchError(err: unknown, prefix: string): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return `${prefix}: request timed out.`;
    }
    if (/redirect/i.test(err.message)) {
      return `${prefix}: remote server returned a disallowed redirect.`;
    }
  }
  return `${prefix}: connection failed.`;
}

export function assertNotRedirect(res: Response, prefix: string): void {
  if (res.status >= 300 && res.status < 400) {
    throw new RemoteSyncError(`${prefix}: remote server returned a disallowed redirect.`, 502);
  }
}

export async function readJsonSafe(
  res: Response,
  maxBytes = REMOTE_SYNC_MAX_AUTH_BYTES,
  signal?: AbortSignal
): Promise<unknown> {
  const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new RemoteSyncError('Remote server response exceeded maximum allowed size.', 502);
  }

  let bytes: Uint8Array;
  try {
    if (res.body) {
      bytes = await readStreamWithLimit(res.body, maxBytes, signal);
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > maxBytes) {
        throw new BodyTooLargeError(maxBytes);
      }
    }
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      throw new RemoteSyncError('Remote server response exceeded maximum allowed size.', 502);
    }
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  }

  if (
    bytes.byteLength >= 2 &&
    bytes[0] === 0x1f &&
    bytes[1] === 0x8b &&
    (res.headers.get('content-encoding') ?? '').toLowerCase().includes('gzip')
  ) {
    try {
      const stream = new Response(Buffer.from(bytes)).body!.pipeThrough(
        new DecompressionStream('gzip')
      );
      bytes = await readStreamWithLimit(stream, maxBytes, signal);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        throw new RemoteSyncError('Remote server response exceeded maximum allowed size.', 502);
      }
      return null;
    }
  }

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

export async function readBinarySafe(
  res: Response,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
  try {
    if (res.body) {
      return await readStreamWithLimit(res.body, maxBytes, signal);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength <= maxBytes ? buf : null;
  } catch {
    return null;
  }
}

export function extractRemoteError(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    return body.error;
  }
  return fallback;
}

export function createTimeoutSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

export function formatHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}
