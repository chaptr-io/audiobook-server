import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { type UserRemoteSyncSettingsRow, userRemoteSyncSettings, users } from '../db/schema';
import { runWithConcurrency } from '../lib/concurrency';
import { decryptSecret, encryptSecret } from '../lib/crypto';
import { BodyTooLargeError, readStreamWithLimit } from '../lib/read-body';
import {
  fetchWithPinnedDns,
  OutboundUrlError,
  validateOutboundUrlWithAddresses,
} from '../lib/url-safety';
import type { AppDependencies } from '../types';
import { recordActivity } from './activity-log';
import {
  exportUserData,
  importUserData,
  LEGACY_USER_DATA_SYNC_CATEGORIES,
  type NeededAuthorImageTransfer,
  type NeededBookCoverTransfer,
  USER_DATA_SYNC_CATEGORIES,
  UserDataExportV1Schema,
  type UserDataImportResult,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  type UserDataSyncMode,
} from './user-data-sync';
import {
  readSyncAuthorImageBytes,
  readSyncBookAlignmentBytes,
  readSyncBookCoverBytes,
  readSyncBookEbookBytes,
  SYNC_MAX_ALIGNMENT_BYTES,
  SYNC_MAX_EBOOK_BYTES,
  SYNC_MAX_IMAGE_BYTES,
  writeSyncAuthorImageBytes,
  writeSyncBookAlignmentBytes,
  writeSyncBookCoverBytes,
  writeSyncBookEbookBytes,
} from './user-data-sync-assets';
import type {
  NeededBookEbookAlignmentTransfer,
  NeededBookEbookTransfer,
} from './user-data-sync-schemas';

export type UserDataRemoteDirection = 'bidirectional' | 'push' | 'pull';
export const UserDataRemoteDirectionSchema = z.enum(['bidirectional', 'push', 'pull']);

const REMOTE_SYNC_TOKEN_PURPOSE = 'user-remote-sync-refresh-token';
const SCHEDULER_TICK_MS = 60_000;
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

function assertNotRedirect(res: Response, prefix: string): void {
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

export function extractRemoteError(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    return body.error;
  }
  return fallback;
}

function parseCategoriesJson(raw: string | null | undefined): UserDataSyncCategory[] {
  if (!raw) return [...USER_DATA_SYNC_CATEGORIES];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...USER_DATA_SYNC_CATEGORIES];
    const valid: UserDataSyncCategory[] = [];
    for (const item of parsed) {
      const res = UserDataSyncCategorySchema.safeParse(item);
      if (res.success && !valid.includes(res.data)) {
        valid.push(res.data);
      }
    }
    return valid.length > 0 ? valid : [...USER_DATA_SYNC_CATEGORIES];
  } catch {
    return [...USER_DATA_SYNC_CATEGORIES];
  }
}

function countChanges(result: UserDataImportResult | undefined): number {
  if (!result) return 0;
  return Object.values(result.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
}

function createTimeoutSignal(parent: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

export interface AssetTransferOutcome {
  bookCoversTransferred: number;
  bookCoversFailed: number;
  authorImagesTransferred: number;
  authorImagesFailed: number;
  bookEbooksTransferred?: number;
  bookEbooksFailed?: number;
  bookEbookAlignmentsTransferred?: number;
  bookEbookAlignmentsFailed?: number;
}

export interface RemoteSyncPhaseProgressResult {
  phase: 'pull' | 'push';
  remoteUrl: string;
  remoteUsername: string;
  result: UserDataImportResult;
  assetOutcome?: AssetTransferOutcome;
}

export interface RemoteSyncProgressUpdate {
  stage: string;
  percent: number;
  completedItems?: number;
  totalItems?: number;
  currentLabel?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  phaseResult?: RemoteSyncPhaseProgressResult;
}

export interface ExecuteRemoteSyncParams {
  baseUrl: string;
  accessToken: string;
  remoteUsername: string;
  direction: UserDataRemoteDirection;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  dryRun: boolean;
  sessionId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: RemoteSyncProgressUpdate) => void;
}

export interface ExecuteRemoteSyncOutput {
  direction: UserDataRemoteDirection;
  remoteUrl: string;
  remoteUser: { username: string };
  /** Populated for 'pull' and 'bidirectional' */
  pullResult?: UserDataImportResult;
  /** Populated for 'push' and 'bidirectional' */
  pushResult?: UserDataImportResult;
  /** Backwards-compatible primary result (pullResult for pull/bidirectional, pushResult for push) */
  result: UserDataImportResult;
}

const ASSET_TRANSFER_CONCURRENCY = 4;

function formatHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

async function readBinarySafe(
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

function reconcileAssetStats(result: UserDataImportResult, outcome: AssetTransferOutcome): void {
  if (outcome.bookCoversFailed > 0 && result.stats.bookCovers) {
    let remaining = outcome.bookCoversFailed;
    const decUpdated = Math.min(result.stats.bookCovers.updated, remaining);
    result.stats.bookCovers.updated -= decUpdated;
    remaining -= decUpdated;
    const decCreated = Math.min(result.stats.bookCovers.created, remaining);
    result.stats.bookCovers.created -= decCreated;
    result.stats.bookCovers.skipped += outcome.bookCoversFailed;
  }
  if (outcome.authorImagesFailed > 0 && result.stats.authorSeriesProfiles) {
    let remaining = outcome.authorImagesFailed;
    const decUpdated = Math.min(result.stats.authorSeriesProfiles.updated, remaining);
    result.stats.authorSeriesProfiles.updated -= decUpdated;
    remaining -= decUpdated;
    const decCreated = Math.min(result.stats.authorSeriesProfiles.created, remaining);
    result.stats.authorSeriesProfiles.created -= decCreated;
    result.stats.authorSeriesProfiles.skipped += outcome.authorImagesFailed;
  }
}

async function pullRemoteAssets(
  deps: AppDependencies,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  neededBookCovers: ReadonlyArray<NeededBookCoverTransfer>,
  neededAuthorImages: ReadonlyArray<NeededAuthorImageTransfer>,
  signal?: AbortSignal,
  onAssetProgress?: (progress: {
    completed: number;
    total: number;
    transferredBytes: number;
    transferBytesPerSec: number | null;
  }) => void,
  neededBookEbooks: ReadonlyArray<NeededBookEbookTransfer> = [],
  neededBookEbookAlignments: ReadonlyArray<NeededBookEbookAlignmentTransfer> = []
): Promise<AssetTransferOutcome> {
  const outcome: AssetTransferOutcome = {
    bookCoversTransferred: 0,
    bookCoversFailed: 0,
    authorImagesTransferred: 0,
    authorImagesFailed: 0,
    bookEbooksTransferred: 0,
    bookEbooksFailed: 0,
    bookEbookAlignmentsTransferred: 0,
    bookEbookAlignmentsFailed: 0,
  };
  const totalAssets =
    neededBookCovers.length +
    neededAuthorImages.length +
    neededBookEbooks.length +
    neededBookEbookAlignments.length;
  let completedAssets = 0;
  let transferredBytes = 0;
  const startedAtMs = Date.now();
  const reportAssetProgress = (addedBytes = 0) => {
    completedAssets++;
    transferredBytes += addedBytes;
    const elapsedSec = (Date.now() - startedAtMs) / 1000;
    const rate =
      elapsedSec >= 0.1 && transferredBytes > 0 ? Math.round(transferredBytes / elapsedSec) : null;
    onAssetProgress?.({
      completed: completedAssets,
      total: totalAssets,
      transferredBytes,
      transferBytesPerSec: rate,
    });
  };

  await runWithConcurrency(neededBookCovers, ASSET_TRANSFER_CONCURRENCY, async (item) => {
    if (signal?.aborted) {
      outcome.bookCoversFailed++;
      reportAssetProgress();
      return;
    }
    try {
      const assetSignal = createTimeoutSignal(signal, 30_000);
      const res = await fetchImpl(
        `${baseUrl}/api/user-data/assets/book-cover/${encodeURIComponent(item.sourceBookKey)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'error',
          signal: assetSignal,
        }
      );
      if (!res.ok || (res.status >= 300 && res.status < 400)) {
        outcome.bookCoversFailed++;
        reportAssetProgress();
        return;
      }
      const bytes = await readBinarySafe(res, SYNC_MAX_IMAGE_BYTES, assetSignal);
      if (!bytes || bytes.byteLength === 0) {
        outcome.bookCoversFailed++;
        reportAssetProgress();
        return;
      }
      const headerMtime = Number(res.headers.get('x-asset-mtime-ms') ?? '');
      const mtimeMs =
        Number.isFinite(headerMtime) && headerMtime > 0 ? headerMtime : item.expectedMtimeMs;
      const headerCoverUpdatedAt = res.headers.get('x-asset-cover-updated-at');
      const coverUpdatedAt =
        headerCoverUpdatedAt !== null
          ? headerCoverUpdatedAt || null
          : item.expectedCoverUpdatedAt !== undefined
            ? item.expectedCoverUpdatedAt
            : null;
      const written = await writeSyncBookCoverBytes(deps, item.targetBookId, bytes, {
        mtimeMs,
        mime: res.headers.get('content-type') ?? item.expectedMime,
        coverUpdatedAt,
      });
      if (written) {
        outcome.bookCoversTransferred++;
        reportAssetProgress(bytes.byteLength);
      } else {
        outcome.bookCoversFailed++;
        reportAssetProgress();
      }
    } catch (err) {
      outcome.bookCoversFailed++;
      reportAssetProgress();
      if (signal?.aborted) return;
      console.warn(
        `[remote-sync] Failed to pull book cover ${item.targetBookId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  if (signal?.aborted) {
    outcome.authorImagesFailed += neededAuthorImages.length;
    return outcome;
  }
  await runWithConcurrency(neededAuthorImages, ASSET_TRANSFER_CONCURRENCY, async (item) => {
    if (signal?.aborted) {
      outcome.authorImagesFailed++;
      reportAssetProgress();
      return;
    }
    try {
      const assetSignal = createTimeoutSignal(signal, 30_000);
      const res = await fetchImpl(
        `${baseUrl}/api/user-data/assets/author-image/${encodeURIComponent(item.sourceAuthorId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'error',
          signal: assetSignal,
        }
      );
      if (!res.ok || (res.status >= 300 && res.status < 400)) {
        outcome.authorImagesFailed++;
        reportAssetProgress();
        return;
      }
      const bytes = await readBinarySafe(res, SYNC_MAX_IMAGE_BYTES, assetSignal);
      if (!bytes || bytes.byteLength === 0) {
        outcome.authorImagesFailed++;
        reportAssetProgress();
        return;
      }
      const headerMtime = Number(res.headers.get('x-asset-mtime-ms') ?? '');
      const mtimeMs =
        Number.isFinite(headerMtime) && headerMtime > 0 ? headerMtime : item.expectedMtimeMs;
      const written = writeSyncAuthorImageBytes(deps, item.targetAuthorId, bytes, { mtimeMs });
      if (written) {
        outcome.authorImagesTransferred++;
        reportAssetProgress(bytes.byteLength);
      } else {
        outcome.authorImagesFailed++;
        reportAssetProgress();
      }
    } catch (err) {
      outcome.authorImagesFailed++;
      reportAssetProgress();
      if (signal?.aborted) return;
      console.warn(
        `[remote-sync] Failed to pull author image ${item.targetAuthorId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  if (!signal?.aborted && neededBookEbooks.length > 0) {
    await runWithConcurrency(neededBookEbooks, 2, async (item) => {
      if (signal?.aborted) {
        outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      try {
        const assetSignal = createTimeoutSignal(signal, 120_000);
        const query = new URLSearchParams();
        if (item.sourceEbookId) query.set('ebookId', item.sourceEbookId);
        if (item.expectedSha256) query.set('sha256', item.expectedSha256);
        const qs = query.toString();
        const res = await fetchImpl(
          `${baseUrl}/api/user-data/assets/book-ebook/${encodeURIComponent(item.sourceBookKey)}${qs ? `?${qs}` : ''}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${accessToken}` },
            redirect: 'error',
            signal: assetSignal,
          }
        );
        if (!res.ok) {
          outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
          reportAssetProgress();
          return;
        }
        const bytes = await readBinarySafe(res, SYNC_MAX_EBOOK_BYTES, assetSignal);
        if (!bytes || bytes.byteLength === 0) {
          outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
          reportAssetProgress();
          return;
        }
        const written = await writeSyncBookEbookBytes(deps, item.targetBookId, bytes, {
          filename: item.expectedFilename,
          label: item.expectedLabel,
          isPrimary: item.expectedIsPrimary,
        });
        if (written) {
          outcome.bookEbooksTransferred = (outcome.bookEbooksTransferred ?? 0) + 1;
          reportAssetProgress(bytes.byteLength);
        } else {
          outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
          reportAssetProgress();
        }
      } catch {
        outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
        reportAssetProgress();
      }
    });
  }

  if (!signal?.aborted && neededBookEbookAlignments.length > 0) {
    await runWithConcurrency(neededBookEbookAlignments, 2, async (item) => {
      if (signal?.aborted) {
        outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      try {
        const assetSignal = createTimeoutSignal(signal, 60_000);
        const query = new URLSearchParams();
        if (item.expectedEbookSha256) query.set('ebookSha256', item.expectedEbookSha256);
        if (item.expectedVersionId) query.set('versionId', item.expectedVersionId);
        const qs = query.toString();
        const res = await fetchImpl(
          `${baseUrl}/api/user-data/assets/book-ebook-alignment/${encodeURIComponent(item.sourceBookKey)}${qs ? `?${qs}` : ''}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${accessToken}` },
            redirect: 'error',
            signal: assetSignal,
          }
        );
        if (!res.ok) {
          outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
          reportAssetProgress();
          return;
        }
        const bytes = await readBinarySafe(res, SYNC_MAX_ALIGNMENT_BYTES, assetSignal);
        if (!bytes || bytes.byteLength === 0) {
          outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
          reportAssetProgress();
          return;
        }
        const written = await writeSyncBookAlignmentBytes(deps, item.targetBookId, bytes, {
          ebookSha256: item.expectedEbookSha256,
          versionId: item.expectedVersionId,
          whisperModel: item.expectedWhisperModel,
          durationMs: item.expectedDurationMs,
          updatedAt: item.expectedUpdatedAt,
        });
        if (written) {
          outcome.bookEbookAlignmentsTransferred =
            (outcome.bookEbookAlignmentsTransferred ?? 0) + 1;
          reportAssetProgress(bytes.byteLength);
        } else {
          outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
          reportAssetProgress();
        }
      } catch {
        outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
        reportAssetProgress();
      }
    });
  }
  return outcome;
}

async function pushLocalAssets(
  deps: AppDependencies,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  neededBookCovers: ReadonlyArray<NeededBookCoverTransfer>,
  neededAuthorImages: ReadonlyArray<NeededAuthorImageTransfer>,
  signal?: AbortSignal,
  onAssetProgress?: (progress: {
    completed: number;
    total: number;
    transferredBytes: number;
    transferBytesPerSec: number | null;
  }) => void,
  neededBookEbooks: ReadonlyArray<NeededBookEbookTransfer> = [],
  neededBookEbookAlignments: ReadonlyArray<NeededBookEbookAlignmentTransfer> = []
): Promise<AssetTransferOutcome> {
  const outcome: AssetTransferOutcome = {
    bookCoversTransferred: 0,
    bookCoversFailed: 0,
    authorImagesTransferred: 0,
    authorImagesFailed: 0,
    bookEbooksTransferred: 0,
    bookEbooksFailed: 0,
    bookEbookAlignmentsTransferred: 0,
    bookEbookAlignmentsFailed: 0,
  };
  const totalAssets =
    neededBookCovers.length +
    neededAuthorImages.length +
    neededBookEbooks.length +
    neededBookEbookAlignments.length;
  let completedAssets = 0;
  let transferredBytes = 0;
  const startedAtMs = Date.now();
  const reportAssetProgress = (addedBytes = 0) => {
    completedAssets++;
    transferredBytes += addedBytes;
    const elapsedSec = (Date.now() - startedAtMs) / 1000;
    const rate =
      elapsedSec >= 0.1 && transferredBytes > 0 ? Math.round(transferredBytes / elapsedSec) : null;
    onAssetProgress?.({
      completed: completedAssets,
      total: totalAssets,
      transferredBytes,
      transferBytesPerSec: rate,
    });
  };

  await runWithConcurrency(neededBookCovers, ASSET_TRANSFER_CONCURRENCY, async (item) => {
    if (signal?.aborted) {
      outcome.bookCoversFailed++;
      reportAssetProgress();
      return;
    }
    const asset = readSyncBookCoverBytes(deps, item.sourceBookKey);
    if (!asset) {
      outcome.bookCoversFailed++;
      reportAssetProgress();
      return;
    }
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': asset.mime,
        'X-Asset-Mtime-Ms': String(asset.mtimeMs),
        'X-Asset-Cover-Updated-At': asset.coverUpdatedAt ?? '',
      };
      const pushRes = await fetchImpl(
        `${baseUrl}/api/user-data/assets/book-cover/${encodeURIComponent(item.targetBookId)}`,
        {
          method: 'POST',
          headers,
          body: new Uint8Array(asset.bytes),
          redirect: 'error',
          signal: createTimeoutSignal(signal, 30_000),
        }
      );
      if (pushRes.ok) {
        outcome.bookCoversTransferred++;
        reportAssetProgress(asset.bytes.byteLength);
      } else {
        outcome.bookCoversFailed++;
        reportAssetProgress();
        console.warn(
          `[remote-sync] Failed to push book cover ${item.targetBookId}: HTTP ${pushRes.status}`
        );
      }
    } catch (err) {
      outcome.bookCoversFailed++;
      reportAssetProgress();
      if (signal?.aborted) return;
      console.warn(
        `[remote-sync] Failed to push book cover ${item.targetBookId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  if (signal?.aborted) {
    outcome.authorImagesFailed += neededAuthorImages.length;
    return outcome;
  }
  await runWithConcurrency(neededAuthorImages, ASSET_TRANSFER_CONCURRENCY, async (item) => {
    if (signal?.aborted) {
      outcome.authorImagesFailed++;
      reportAssetProgress();
      return;
    }
    const asset = readSyncAuthorImageBytes(deps, item.sourceAuthorId);
    if (!asset) {
      outcome.authorImagesFailed++;
      reportAssetProgress();
      return;
    }
    try {
      const pushRes = await fetchImpl(
        `${baseUrl}/api/user-data/assets/author-image/${encodeURIComponent(item.targetAuthorId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': asset.mime,
            'X-Asset-Mtime-Ms': String(asset.mtimeMs),
          },
          body: new Uint8Array(asset.bytes),
          redirect: 'error',
          signal: createTimeoutSignal(signal, 30_000),
        }
      );
      if (pushRes.ok) {
        outcome.authorImagesTransferred++;
        reportAssetProgress(asset.bytes.byteLength);
      } else {
        outcome.authorImagesFailed++;
        reportAssetProgress();
        console.warn(
          `[remote-sync] Failed to push author image ${item.targetAuthorId}: HTTP ${pushRes.status}`
        );
      }
    } catch (err) {
      outcome.authorImagesFailed++;
      reportAssetProgress();
      console.warn(
        `[remote-sync] Failed to push author image ${item.targetAuthorId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  if (!signal?.aborted && neededBookEbooks.length > 0) {
    await runWithConcurrency(neededBookEbooks, 2, async (item) => {
      if (signal?.aborted) {
        outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      const asset = await readSyncBookEbookBytes(deps, item.sourceBookKey, {
        ebookId: item.sourceEbookId,
        sha256: item.expectedSha256,
      });
      if (!asset) {
        outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      try {
        const pushHeaders: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': asset.mime,
          'X-Asset-Filename': encodeURIComponent(asset.filename),
          'X-Asset-Is-Primary': asset.isPrimary ? '1' : '0',
          'X-Asset-Updated-At': asset.updatedAt,
        };
        if (asset.label) pushHeaders['X-Asset-Label'] = encodeURIComponent(asset.label);
        const pushRes = await fetchImpl(
          `${baseUrl}/api/user-data/assets/book-ebook/${encodeURIComponent(item.targetBookId)}`,
          {
            method: 'POST',
            headers: pushHeaders,
            body: new Uint8Array(asset.bytes),
            redirect: 'error',
            signal: createTimeoutSignal(signal, 120_000),
          }
        );
        if (pushRes.ok) {
          outcome.bookEbooksTransferred = (outcome.bookEbooksTransferred ?? 0) + 1;
          reportAssetProgress(asset.bytes.byteLength);
        } else {
          outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
          reportAssetProgress();
        }
      } catch {
        outcome.bookEbooksFailed = (outcome.bookEbooksFailed ?? 0) + 1;
        reportAssetProgress();
      }
    });
  }

  if (!signal?.aborted && neededBookEbookAlignments.length > 0) {
    await runWithConcurrency(neededBookEbookAlignments, 2, async (item) => {
      if (signal?.aborted) {
        outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      const asset = await readSyncBookAlignmentBytes(deps, item.sourceBookKey, {
        ebookSha256: item.expectedEbookSha256,
        versionId: item.expectedVersionId,
      });
      if (!asset) {
        outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
        reportAssetProgress();
        return;
      }
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=utf-8',
          'X-Asset-Ebook-Sha256': asset.ebookSha256,
          'X-Asset-Version-Id': asset.versionId,
          'X-Asset-Updated-At': asset.updatedAt,
        };
        if (asset.whisperModel) headers['X-Asset-Whisper-Model'] = asset.whisperModel;
        if (asset.durationMs != null) headers['X-Asset-Duration-Ms'] = String(asset.durationMs);
        const pushRes = await fetchImpl(
          `${baseUrl}/api/user-data/assets/book-ebook-alignment/${encodeURIComponent(item.targetBookId)}`,
          {
            method: 'POST',
            headers,
            body: new Uint8Array(asset.bytes),
            redirect: 'error',
            signal: createTimeoutSignal(signal, 60_000),
          }
        );
        if (pushRes.ok) {
          outcome.bookEbookAlignmentsTransferred =
            (outcome.bookEbookAlignmentsTransferred ?? 0) + 1;
          reportAssetProgress(asset.bytes.byteLength);
        } else {
          outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
          reportAssetProgress();
        }
      } catch {
        outcome.bookEbookAlignmentsFailed = (outcome.bookEbookAlignmentsFailed ?? 0) + 1;
        reportAssetProgress();
      }
    });
  }
  return outcome;
}

export async function executeRemoteSyncWithToken(
  deps: AppDependencies,
  userId: string,
  params: ExecuteRemoteSyncParams
): Promise<ExecuteRemoteSyncOutput> {
  const target = await resolveRemoteSyncTarget(deps, params.baseUrl);
  const baseUrl = target.baseUrl;
  const hostLabel = formatHostLabel(baseUrl);
  const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);
  const { accessToken, remoteUsername, direction, mode, categories, dryRun, onProgress } = params;
  const isBidirectional = direction === 'bidirectional';

  let pullResult: UserDataImportResult | undefined;
  let pushResult: UserDataImportResult | undefined;
  let remoteSupportedCategories: Set<string> | null = null;
  let remoteSupportsGzipImport = false;

  if (direction === 'pull' || direction === 'bidirectional') {
    onProgress?.({
      stage: `Downloading snapshot from ${hostLabel}…`,
      percent: 10,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
    });
    const qs = new URLSearchParams({ categories: categories.join(',') });
    let exportRes: Response;
    try {
      exportRes = await fetchImpl(`${baseUrl}/api/user-data/export?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
        },
        redirect: 'error',
        signal: createTimeoutSignal(params.signal, 60_000),
      });
    } catch (err) {
      throw new RemoteSyncError(
        formatRemoteSyncFetchError(err, 'Failed to download data from remote server'),
        502
      );
    }

    assertNotRedirect(exportRes, 'Failed to download data from remote server');
    if (exportRes.headers.get('x-sync-gzip-import') === '1') {
      remoteSupportsGzipImport = true;
    }
    const exportJson = await readJsonSafe(exportRes, REMOTE_SYNC_MAX_EXPORT_BYTES, params.signal);
    if (!exportRes.ok) {
      const msg = extractRemoteError(
        exportJson,
        exportRes.status === 404
          ? 'Remote server does not support User Data Sync yet (update remote server first).'
          : `Remote export failed with HTTP ${exportRes.status}`
      );
      throw new RemoteSyncError(msg, exportRes.status === 401 ? 401 : 502);
    }

    const parsedSnapshot = UserDataExportV1Schema.safeParse(exportJson);
    if (!parsedSnapshot.success) {
      throw new RemoteSyncError(
        'Remote server returned an invalid user data export snapshot.',
        502
      );
    }

    remoteSupportedCategories = new Set(
      parsedSnapshot.data.supportedCategories && parsedSnapshot.data.supportedCategories.length > 0
        ? parsedSnapshot.data.supportedCategories
        : LEGACY_USER_DATA_SYNC_CATEGORIES
    );

    const sourceBookCount = Object.keys(parsedSnapshot.data.books ?? {}).length;
    onProgress?.({
      stage:
        sourceBookCount > 0
          ? `Matching & importing ${sourceBookCount.toLocaleString()} books from ${hostLabel}…`
          : `Importing pulled changes from ${hostLabel}…`,
      percent: isBidirectional ? 22 : 35,
    });

    pullResult = await importUserData(deps, userId, parsedSnapshot.data, {
      mode,
      categories,
      dryRun,
      skipActivityLog: true,
      expectAssetTransfers: true,
      sessionId: params.sessionId,
      actorUsername: params.actorUsername,
      sourceLabel: `${baseUrl} (@${remoteUsername})`,
    });

    let pullAssetOutcome: AssetTransferOutcome | undefined;
    const neededPullAssets =
      (pullResult.neededBookCovers?.length ?? 0) +
      (pullResult.neededAuthorImages?.length ?? 0) +
      (pullResult.neededBookEbooks?.length ?? 0) +
      (pullResult.neededBookEbookAlignments?.length ?? 0);
    if (!dryRun && neededPullAssets > 0) {
      const assetStartPct = isBidirectional ? 32 : 55;
      const assetEndPct = isBidirectional ? 49 : 94;
      onProgress?.({
        stage: `Downloading covers & portraits (0/${neededPullAssets})…`,
        percent: assetStartPct,
        completedItems: 0,
        totalItems: neededPullAssets,
        transferredBytes: 0,
        totalBytes: null,
        transferBytesPerSec: null,
      });
      pullAssetOutcome = await pullRemoteAssets(
        deps,
        fetchImpl,
        baseUrl,
        accessToken,
        pullResult.neededBookCovers ?? [],
        pullResult.neededAuthorImages ?? [],
        params.signal,
        (assetProg) => {
          const frac = assetProg.total > 0 ? assetProg.completed / assetProg.total : 1;
          onProgress?.({
            stage: `Downloading covers & portraits (${assetProg.completed}/${assetProg.total})…`,
            percent: Math.round(assetStartPct + frac * (assetEndPct - assetStartPct)),
            completedItems: assetProg.completed,
            totalItems: assetProg.total,
            transferredBytes: assetProg.transferredBytes,
            totalBytes: null,
            transferBytesPerSec: assetProg.transferBytesPerSec,
          });
        },
        pullResult.neededBookEbooks ?? [],
        pullResult.neededBookEbookAlignments ?? []
      );
      reconcileAssetStats(pullResult, pullAssetOutcome);
    }

    onProgress?.({
      stage: isBidirectional ? 'Pull complete — preparing push…' : 'Finalizing pull…',
      percent: isBidirectional ? 50 : 95,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      phaseResult: {
        phase: 'pull',
        remoteUrl: baseUrl,
        remoteUsername,
        result: pullResult,
        assetOutcome: pullAssetOutcome,
      },
    });
  }

  if (direction === 'push' || direction === 'bidirectional') {
    const legacySet = new Set<string>(LEGACY_USER_DATA_SYNC_CATEGORIES);
    const pushCategories = remoteSupportedCategories
      ? categories.filter((c) => remoteSupportedCategories!.has(c))
      : categories;
    const skipPushForUnsupportedPeer =
      Boolean(remoteSupportedCategories) && pushCategories.length === 0;
    if (skipPushForUnsupportedPeer && direction === 'push') {
      throw new RemoteSyncError(
        'Remote server is running an older version that does not support the selected sync categories yet. Update the remote server first.',
        502
      );
    }
    const effectivePushCategories = pushCategories;

    if (!skipPushForUnsupportedPeer) {
      const sendPush = async (
        catsToSend: UserDataSyncCategory[]
      ): Promise<{ res: Response; json: unknown }> => {
        onProgress?.({
          stage: 'Exporting local snapshot…',
          percent: isBidirectional ? 55 : 15,
          transferredBytes: null,
          totalBytes: null,
          transferBytesPerSec: null,
        });
        const localSnapshot = await exportUserData(deps, userId, { categories: catsToSend });
        const rawJson = JSON.stringify({
          snapshot: localSnapshot,
          mode,
          categories: catsToSend,
          dryRun,
          expectAssetTransfers: true,
        });
        const useGzip = remoteSupportsGzipImport && rawJson.length > 1024;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'Accept-Encoding': 'gzip',
        };
        let bodyPayload: BodyInit = rawJson;
        let payloadBytes = Buffer.byteLength(rawJson);
        if (useGzip) {
          headers['Content-Encoding'] = 'gzip';
          const compressed = Buffer.from(Bun.gzipSync(new TextEncoder().encode(rawJson)));
          payloadBytes = compressed.byteLength;
          bodyPayload = compressed as unknown as BodyInit;
        }
        onProgress?.({
          stage: `Uploading changes to ${hostLabel}…`,
          percent: isBidirectional ? 65 : 40,
          transferredBytes: 0,
          totalBytes: payloadBytes,
          transferBytesPerSec: null,
        });
        let importRes: Response;
        try {
          importRes = await fetchImpl(`${baseUrl}/api/user-data/import`, {
            method: 'POST',
            headers,
            body: bodyPayload,
            redirect: 'error',
            signal: createTimeoutSignal(params.signal, 60_000),
          });
        } catch (err) {
          throw new RemoteSyncError(
            formatRemoteSyncFetchError(err, 'Failed to push data to remote server'),
            502
          );
        }

        assertNotRedirect(importRes, 'Failed to push data to remote server');
        const importJson = await readJsonSafe(
          importRes,
          REMOTE_SYNC_MAX_EXPORT_BYTES,
          params.signal
        );
        return { res: importRes, json: importJson };
      };

      let { res: importRes, json: importJson } = await sendPush(effectivePushCategories);

      // Graceful fallback when one-way pushing new categories to an older remote server
      const hasExtendedCategory = effectivePushCategories.some((c) => !legacySet.has(c));
      if (importRes.status === 400 && !remoteSupportedCategories && hasExtendedCategory) {
        const legacySubset = effectivePushCategories.filter((c) => legacySet.has(c));
        if (legacySubset.length === 0) {
          throw new RemoteSyncError(
            'Remote server is running an older version that does not support the selected sync categories yet. Update the remote server first.',
            502
          );
        }
        ({ res: importRes, json: importJson } = await sendPush(legacySubset));
      }

      if (!importRes.ok) {
        const msg = extractRemoteError(
          importJson,
          importRes.status === 404
            ? 'Remote server does not support User Data Sync yet (update remote server first).'
            : `Remote import failed with HTTP ${importRes.status}`
        );
        throw new RemoteSyncError(msg, importRes.status === 401 ? 401 : 502);
      }

      pushResult = importJson as UserDataImportResult;

      let pushAssetOutcome: AssetTransferOutcome | undefined;
      const neededPushAssets =
        (pushResult.neededBookCovers?.length ?? 0) +
        (pushResult.neededAuthorImages?.length ?? 0) +
        (pushResult.neededBookEbooks?.length ?? 0) +
        (pushResult.neededBookEbookAlignments?.length ?? 0);
      if (!dryRun && neededPushAssets > 0) {
        const assetStartPct = isBidirectional ? 76 : 60;
        const assetEndPct = 95;
        onProgress?.({
          stage: `Uploading covers & portraits (0/${neededPushAssets})…`,
          percent: assetStartPct,
          completedItems: 0,
          totalItems: neededPushAssets,
          transferredBytes: 0,
          totalBytes: null,
          transferBytesPerSec: null,
        });
        pushAssetOutcome = await pushLocalAssets(
          deps,
          fetchImpl,
          baseUrl,
          accessToken,
          pushResult.neededBookCovers ?? [],
          pushResult.neededAuthorImages ?? [],
          params.signal,
          (assetProg) => {
            const frac = assetProg.total > 0 ? assetProg.completed / assetProg.total : 1;
            onProgress?.({
              stage: `Uploading covers & portraits (${assetProg.completed}/${assetProg.total})…`,
              percent: Math.round(assetStartPct + frac * (assetEndPct - assetStartPct)),
              completedItems: assetProg.completed,
              totalItems: assetProg.total,
              transferredBytes: assetProg.transferredBytes,
              totalBytes: null,
              transferBytesPerSec: assetProg.transferBytesPerSec,
            });
          },
          pushResult.neededBookEbooks ?? [],
          pushResult.neededBookEbookAlignments ?? []
        );
        reconcileAssetStats(pushResult, pushAssetOutcome);
      }

      onProgress?.({
        stage: 'Finalizing sync…',
        percent: 96,
        transferredBytes: null,
        totalBytes: null,
        transferBytesPerSec: null,
        phaseResult: {
          phase: 'push',
          remoteUrl: baseUrl,
          remoteUsername,
          result: pushResult,
          assetOutcome: pushAssetOutcome,
        },
      });
    }
  }

  const primaryResult = pullResult ?? pushResult!;
  return {
    direction,
    remoteUrl: baseUrl,
    remoteUser: { username: remoteUsername },
    ...(pullResult ? { pullResult } : {}),
    ...(pushResult ? { pushResult } : {}),
    result: primaryResult,
  };
}

export interface SerializedUserRemoteSyncSettings {
  connected: boolean;
  remoteUrl: string | null;
  remoteUsername: string | null;
  direction: UserDataRemoteDirection;
  categories: UserDataSyncCategory[];
  autoSyncEnabled: boolean;
  intervalMinutes: number;
  nextSyncAt: string | null;
  lastSyncedAt: string | null;
  lastStatus: 'completed' | 'up_to_date' | 'failed' | null;
  lastSummary: string | null;
  lastError: string | null;
  isRunning: boolean;
}

export interface ConnectAutoSyncInput {
  remoteUrl: string;
  username: string;
  password: string;
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

export interface UpdateAutoSyncInput {
  direction?: UserDataRemoteDirection;
  categories?: UserDataSyncCategory[];
  autoSyncEnabled?: boolean;
  intervalMinutes?: number;
}

export class UserRemoteSyncService {
  private readonly deps: AppDependencies;
  private readonly inFlightUsers = new Map<string, AbortController>();
  private readonly inFlightPromises = new Set<Promise<unknown>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickRunning = false;
  private stopped = false;

  constructor(deps: AppDependencies) {
    this.deps = deps;
  }

  start(): void {
    this.stopped = false;
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runDueAutoSyncs().catch((err) => {
        console.error('[user-remote-sync] Unhandled error in auto-sync tick:', err);
      });
    }, SCHEDULER_TICK_MS);
    this.timer.unref?.();
  }

  async stop(timeoutMs = 8_000): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const controller of this.inFlightUsers.values()) {
      controller.abort();
    }
    const active = Array.from(this.inFlightPromises);
    if (active.length > 0) {
      await Promise.race([
        Promise.allSettled(active),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, timeoutMs);
          t.unref?.();
        }),
      ]);
    }
  }

  private serialize(
    row: UserRemoteSyncSettingsRow | undefined,
    userId: string
  ): SerializedUserRemoteSyncSettings {
    if (!row?.encryptedRefreshToken) {
      return {
        connected: false,
        remoteUrl: row?.remoteUrl ?? null,
        remoteUsername: row?.remoteUsername ?? null,
        direction: (row?.direction as UserDataRemoteDirection) ?? 'bidirectional',
        categories: parseCategoriesJson(row?.categoriesJson),
        autoSyncEnabled: false,
        intervalMinutes: row?.intervalMinutes ?? 60,
        nextSyncAt: null,
        lastSyncedAt: row?.lastSyncedAt ?? null,
        lastStatus: (row?.lastStatus as SerializedUserRemoteSyncSettings['lastStatus']) ?? null,
        lastSummary: row?.lastSummary ?? null,
        lastError: row?.lastError ?? null,
        isRunning: this.inFlightUsers.has(userId),
      };
    }

    return {
      connected: true,
      remoteUrl: row.remoteUrl,
      remoteUsername: row.remoteUsername,
      direction: row.direction as UserDataRemoteDirection,
      categories: parseCategoriesJson(row.categoriesJson),
      autoSyncEnabled: Boolean(row.autoSyncEnabled),
      intervalMinutes: row.intervalMinutes,
      nextSyncAt: row.nextSyncAt ?? null,
      lastSyncedAt: row.lastSyncedAt ?? null,
      lastStatus: (row.lastStatus as SerializedUserRemoteSyncSettings['lastStatus']) ?? null,
      lastSummary: row.lastSummary ?? null,
      lastError: row.lastError ?? null,
      isRunning: this.inFlightUsers.has(userId),
    };
  }

  getSettings(userId: string): SerializedUserRemoteSyncSettings {
    const row = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    return this.serialize(row, userId);
  }

  private async bestEffortRevokeRemoteToken(baseUrl: string, encryptedToken: string | null) {
    if (!encryptedToken) return;
    let refreshToken: string;
    try {
      refreshToken = decryptSecret(
        encryptedToken,
        this.deps.config.JWT_SECRET,
        REMOTE_SYNC_TOKEN_PURPOSE
      );
    } catch {
      return;
    }
    try {
      const target = await resolveRemoteSyncTarget(this.deps, baseUrl);
      const fetchImpl = createPinnedRemoteSyncFetch(this.deps, target.resolvedAddresses);
      await fetchImpl(`${target.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // Ignore cleanup errors
    }
  }

  async connect(
    userId: string,
    input: ConnectAutoSyncInput
  ): Promise<SerializedUserRemoteSyncSettings> {
    const target = await resolveRemoteSyncTarget(this.deps, input.remoteUrl);
    const baseUrl = target.baseUrl;

    const fetchImpl = createPinnedRemoteSyncFetch(this.deps, target.resolvedAddresses);
    let loginRes: Response;
    try {
      loginRes = await fetchImpl(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: input.username.trim(),
          password: input.password,
          deviceName: 'Advanced Audiobook Server Auto-Sync',
          setCookies: false,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new RemoteSyncError(
        formatRemoteSyncFetchError(err, 'Could not reach remote server'),
        502
      );
    }

    assertNotRedirect(loginRes, 'Could not reach remote server');
    const loginJson = await readJsonSafe(loginRes, REMOTE_SYNC_MAX_AUTH_BYTES);
    if (!loginRes.ok) {
      const msg = extractRemoteError(loginJson, `Remote login failed with HTTP ${loginRes.status}`);
      throw new RemoteSyncError(`Remote server authentication failed: ${msg}`, 401);
    }

    const loginParsed = z
      .object({
        accessToken: z.string().min(1),
        refreshToken: z.string().min(1),
        user: z.object({ username: z.string() }).optional(),
      })
      .safeParse(loginJson);

    if (!loginParsed.success) {
      throw new RemoteSyncError(
        'Remote server did not return a refreshable session token. Verify the server URL.',
        502
      );
    }

    const remoteUsername = loginParsed.data.user?.username ?? input.username.trim();
    const encryptedRefreshToken = encryptSecret(
      loginParsed.data.refreshToken,
      this.deps.config.JWT_SECRET,
      REMOTE_SYNC_TOKEN_PURPOSE
    );

    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();

    this.inFlightUsers.get(userId)?.abort();

    if (existing?.encryptedRefreshToken) {
      await this.bestEffortRevokeRemoteToken(existing.remoteUrl, existing.encryptedRefreshToken);
    }

    const nowIso = new Date().toISOString();
    const direction: UserDataRemoteDirection = input.direction ?? 'bidirectional';
    const categories =
      input.categories && input.categories.length > 0
        ? Array.from(new Set(input.categories))
        : [...USER_DATA_SYNC_CATEGORIES];
    const autoSyncEnabled = input.autoSyncEnabled ?? true;
    const intervalMinutes = Math.max(5, Math.min(10080, Math.round(input.intervalMinutes ?? 60)));
    const nextSyncAt = autoSyncEnabled
      ? new Date(Date.now() + intervalMinutes * 60_000).toISOString()
      : null;

    this.deps.db
      .insert(userRemoteSyncSettings)
      .values({
        userId,
        remoteUrl: baseUrl,
        remoteUsername,
        encryptedRefreshToken,
        direction,
        categoriesJson: JSON.stringify(categories),
        autoSyncEnabled,
        intervalMinutes,
        nextSyncAt,
        lastSyncedAt: null,
        lastStatus: null,
        lastSummary: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: userRemoteSyncSettings.userId,
        set: {
          remoteUrl: baseUrl,
          remoteUsername,
          encryptedRefreshToken,
          direction,
          categoriesJson: JSON.stringify(categories),
          autoSyncEnabled,
          intervalMinutes,
          nextSyncAt,
          lastError: null,
          updatedAt: nowIso,
        },
      })
      .run();

    return this.getSettings(userId);
  }

  updateSettings(userId: string, patch: UpdateAutoSyncInput): SerializedUserRemoteSyncSettings {
    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    if (!existing?.encryptedRefreshToken) {
      throw new RemoteSyncError('No saved remote sync connection found. Connect first.', 404);
    }

    const nowIso = new Date().toISOString();
    const nextDirection = patch.direction ?? (existing.direction as UserDataRemoteDirection);
    const nextCategories =
      patch.categories && patch.categories.length > 0
        ? Array.from(new Set(patch.categories))
        : parseCategoriesJson(existing.categoriesJson);
    const nextAutoSync =
      patch.autoSyncEnabled !== undefined
        ? patch.autoSyncEnabled
        : Boolean(existing.autoSyncEnabled);
    const nextInterval =
      patch.intervalMinutes !== undefined
        ? Math.max(5, Math.min(10080, Math.round(patch.intervalMinutes)))
        : existing.intervalMinutes;

    let nextSyncAt = existing.nextSyncAt;
    if (!nextAutoSync) {
      nextSyncAt = null;
    } else if (
      !existing.autoSyncEnabled ||
      patch.intervalMinutes !== undefined ||
      !existing.nextSyncAt
    ) {
      nextSyncAt = new Date(Date.now() + nextInterval * 60_000).toISOString();
    }

    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        direction: nextDirection,
        categoriesJson: JSON.stringify(nextCategories),
        autoSyncEnabled: nextAutoSync,
        intervalMinutes: nextInterval,
        nextSyncAt,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, userId))
      .run();

    return this.getSettings(userId);
  }

  async disconnect(userId: string): Promise<SerializedUserRemoteSyncSettings> {
    this.inFlightUsers.get(userId)?.abort();

    const existing = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();

    if (existing) {
      await this.bestEffortRevokeRemoteToken(existing.remoteUrl, existing.encryptedRefreshToken);
      this.deps.db
        .delete(userRemoteSyncSettings)
        .where(eq(userRemoteSyncSettings.userId, userId))
        .run();
    }

    return this.getSettings(userId);
  }

  async runSavedSync(
    userId: string,
    options?: {
      dryRun?: boolean;
      trigger?: 'manual' | 'scheduled';
      directionOverride?: UserDataRemoteDirection;
      categoriesOverride?: UserDataSyncCategory[];
      sessionId?: string | null;
      actorUsername?: string | null;
      signal?: AbortSignal;
      onProgress?: (update: RemoteSyncProgressUpdate) => void;
    }
  ): Promise<ExecuteRemoteSyncOutput & { settings: SerializedUserRemoteSyncSettings }> {
    if (this.stopped || this.deps.isShuttingDown?.()) {
      throw new RemoteSyncError('Server is shutting down.', 503);
    }
    if (this.inFlightUsers.has(userId)) {
      throw new RemoteSyncAlreadyRunningError();
    }

    const row = this.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, userId))
      .get();
    if (!row?.encryptedRefreshToken) {
      throw new RemoteSyncError('No saved remote sync connection found. Connect first.', 404);
    }

    const trigger = options?.trigger ?? 'manual';
    const dryRun = Boolean(options?.dryRun);
    const direction = options?.directionOverride ?? (row.direction as UserDataRemoteDirection);
    const categories =
      options?.categoriesOverride && options.categoriesOverride.length > 0
        ? Array.from(new Set(options.categoriesOverride))
        : parseCategoriesJson(row.categoriesJson);

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const syncSignal = controller.signal;
    this.inFlightUsers.set(userId, controller);
    let resolveTracked!: () => void;
    const trackedPromise = new Promise<void>((resolve) => {
      resolveTracked = resolve;
    });
    this.inFlightPromises.add(trackedPromise);
    const startedAtMs = Date.now();

    try {
      let refreshToken: string;
      try {
        refreshToken = decryptSecret(
          row.encryptedRefreshToken,
          this.deps.config.JWT_SECRET,
          REMOTE_SYNC_TOKEN_PURPOSE
        );
      } catch {
        const msg =
          'Could not decrypt saved remote sync token (server secret may have changed). Please reconnect.';
        this.markAuthExpired(userId, msg, trigger, options?.actorUsername ?? null);
        throw new RemoteSyncAuthExpiredError(msg);
      }

      const hostLabel = formatHostLabel(row.remoteUrl);
      options?.onProgress?.({
        stage: `Connecting to ${hostLabel}…`,
        percent: 2,
      });

      // Re-validate saved remote URL before outbound connection (guards against DNS rebinding / policy changes)
      let safeTarget: ResolvedRemoteSyncTarget;
      try {
        safeTarget = await resolveRemoteSyncTarget(this.deps, row.remoteUrl);
      } catch (err) {
        const msg =
          err instanceof RemoteSyncError ? err.message : 'Remote server URL is no longer allowed.';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw err instanceof RemoteSyncError ? err : new RemoteSyncError(msg, 400);
      }
      const safeRemoteUrl = safeTarget.baseUrl;
      const fetchImpl = createPinnedRemoteSyncFetch(this.deps, safeTarget.resolvedAddresses);

      options?.onProgress?.({
        stage: `Refreshing session on ${hostLabel}…`,
        percent: 5,
      });

      // Refresh accessToken + rotate stored refreshToken
      let refreshRes: Response;
      try {
        refreshRes = await fetchImpl(`${safeRemoteUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
          redirect: 'error',
          signal: createTimeoutSignal(syncSignal, 15_000),
        });
      } catch (err) {
        if (syncSignal.aborted) {
          throw new RemoteSyncError('Remote sync cancelled.', 499);
        }
        const msg = formatRemoteSyncFetchError(err, 'Could not reach remote server');
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      assertNotRedirect(refreshRes, 'Could not reach remote server');
      const refreshJson = await readJsonSafe(refreshRes, REMOTE_SYNC_MAX_AUTH_BYTES);
      if (refreshRes.status === 401 || refreshRes.status === 403) {
        const msg = 'Remote sync session expired or was revoked. Please reconnect.';
        this.markAuthExpired(userId, msg, trigger, options?.actorUsername ?? null);
        throw new RemoteSyncAuthExpiredError(msg);
      }
      if (!refreshRes.ok) {
        const msg = extractRemoteError(
          refreshJson,
          `Remote session refresh failed with HTTP ${refreshRes.status}`
        );
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      const refreshParsed = z
        .object({
          accessToken: z.string().min(1),
          refreshToken: z.string().min(1),
        })
        .safeParse(refreshJson);
      if (!refreshParsed.success) {
        const msg = 'Remote server returned an unexpected refresh response.';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw new RemoteSyncError(msg, 502);
      }

      if (syncSignal.aborted) {
        throw new RemoteSyncError('Remote sync cancelled.', 499);
      }

      // Immediately persist the rotated refresh token so it is never lost
      const rotatedEncrypted = encryptSecret(
        refreshParsed.data.refreshToken,
        this.deps.config.JWT_SECRET,
        REMOTE_SYNC_TOKEN_PURPOSE
      );
      this.deps.db
        .update(userRemoteSyncSettings)
        .set({
          encryptedRefreshToken: rotatedEncrypted,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(userRemoteSyncSettings.userId, userId))
        .run();

      // Execute Smart Merge sync
      let syncOutput: ExecuteRemoteSyncOutput;
      try {
        syncOutput = await executeRemoteSyncWithToken(this.deps, userId, {
          baseUrl: row.remoteUrl,
          accessToken: refreshParsed.data.accessToken,
          remoteUsername: row.remoteUsername,
          direction,
          mode: 'merge',
          categories,
          dryRun,
          sessionId: options?.sessionId ?? null,
          actorUsername: options?.actorUsername ?? null,
          signal: syncSignal,
          onProgress: options?.onProgress,
        });
      } catch (err) {
        if (syncSignal.aborted) {
          throw new RemoteSyncError('Remote sync cancelled.', 499);
        }
        const msg = err instanceof Error ? err.message : 'Remote sync failed';
        if (!dryRun) {
          this.markTransientFailure(row, msg, trigger, options?.actorUsername ?? null);
        }
        throw err;
      }

      if (syncSignal.aborted) {
        throw new RemoteSyncError('Remote sync cancelled.', 499);
      }

      if (!dryRun) {
        const pulledChanges = countChanges(syncOutput.pullResult);
        const pushedChanges = countChanges(syncOutput.pushResult);
        const totalChanges = pulledChanges + pushedChanges;
        const status: 'completed' | 'up_to_date' = totalChanges > 0 ? 'completed' : 'up_to_date';

        let summary: string;
        if (totalChanges === 0) {
          summary = 'Already up to date';
        } else if (direction === 'bidirectional') {
          summary = `Pulled ${pulledChanges} change${pulledChanges === 1 ? '' : 's'}, pushed ${pushedChanges} change${pushedChanges === 1 ? '' : 's'}`;
        } else if (direction === 'pull') {
          summary = `Pulled ${pulledChanges} change${pulledChanges === 1 ? '' : 's'}`;
        } else {
          summary = `Pushed ${pushedChanges} change${pushedChanges === 1 ? '' : 's'}`;
        }

        const nowIso = new Date().toISOString();
        const latestSchedule = this.deps.db
          .select({
            autoSyncEnabled: userRemoteSyncSettings.autoSyncEnabled,
            intervalMinutes: userRemoteSyncSettings.intervalMinutes,
          })
          .from(userRemoteSyncSettings)
          .where(eq(userRemoteSyncSettings.userId, userId))
          .get();
        const nextSyncAt = latestSchedule?.autoSyncEnabled
          ? new Date(Date.now() + latestSchedule.intervalMinutes * 60_000).toISOString()
          : null;

        this.deps.db
          .update(userRemoteSyncSettings)
          .set({
            lastSyncedAt: nowIso,
            lastStatus: status,
            lastSummary: summary,
            lastError: null,
            nextSyncAt,
            updatedAt: nowIso,
          })
          .where(eq(userRemoteSyncSettings.userId, userId))
          .run();

        const durationMs = Date.now() - startedAtMs;
        recordActivity(this.deps.db, {
          category: 'sync',
          action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
          status: totalChanges > 0 ? 'completed' : 'info',
          summary: `${trigger === 'scheduled' ? 'Auto-sync' : 'Remote sync'} (${direction}) with ${row.remoteUrl}: ${summary}`,
          actorUserId: userId,
          actorUsername: options?.actorUsername ?? null,
          details: {
            trigger,
            direction,
            mode: 'merge',
            categories,
            remoteUrl: row.remoteUrl,
            remoteUsername: row.remoteUsername,
            durationMs,
            pulledChanges,
            pushedChanges,
            ...(syncOutput.pullResult
              ? {
                  pull: {
                    bookMatching: syncOutput.pullResult.bookMatching,
                    stats: syncOutput.pullResult.stats,
                    changes: syncOutput.pullResult.changes ?? [],
                    totalChangeItems: syncOutput.pullResult.totalChangeItems ?? 0,
                  },
                }
              : {}),
            ...(syncOutput.pushResult
              ? {
                  push: {
                    bookMatching: syncOutput.pushResult.bookMatching,
                    stats: syncOutput.pushResult.stats,
                    changes: syncOutput.pushResult.changes ?? [],
                    totalChangeItems: syncOutput.pushResult.totalChangeItems ?? 0,
                  },
                }
              : {}),
          },
        });
      }

      if (this.inFlightUsers.get(userId) === controller) {
        this.inFlightUsers.delete(userId);
      }

      return {
        ...syncOutput,
        settings: this.getSettings(userId),
      };
    } finally {
      options?.signal?.removeEventListener('abort', onExternalAbort);
      if (this.inFlightUsers.get(userId) === controller) {
        this.inFlightUsers.delete(userId);
      }
      this.inFlightPromises.delete(trackedPromise);
      resolveTracked();
    }
  }

  private markAuthExpired(
    userId: string,
    message: string,
    trigger: 'manual' | 'scheduled',
    actorUsername: string | null
  ) {
    const nowIso = new Date().toISOString();
    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        autoSyncEnabled: false,
        nextSyncAt: null,
        lastStatus: 'failed',
        lastError: message,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, userId))
      .run();

    recordActivity(this.deps.db, {
      category: 'sync',
      action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
      status: 'failed',
      summary: `Remote sync paused: ${message}`,
      actorUserId: userId,
      actorUsername,
      details: {
        trigger,
        error: message,
      },
    });
  }

  private markTransientFailure(
    row: UserRemoteSyncSettingsRow,
    message: string,
    trigger: 'manual' | 'scheduled',
    actorUsername: string | null
  ) {
    const nowIso = new Date().toISOString();
    const latestSchedule = this.deps.db
      .select({
        autoSyncEnabled: userRemoteSyncSettings.autoSyncEnabled,
        intervalMinutes: userRemoteSyncSettings.intervalMinutes,
      })
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, row.userId))
      .get();
    const nextSyncAt = latestSchedule?.autoSyncEnabled
      ? new Date(Date.now() + latestSchedule.intervalMinutes * 60_000).toISOString()
      : null;

    this.deps.db
      .update(userRemoteSyncSettings)
      .set({
        lastStatus: 'failed',
        lastError: message,
        nextSyncAt,
        updatedAt: nowIso,
      })
      .where(eq(userRemoteSyncSettings.userId, row.userId))
      .run();

    recordActivity(this.deps.db, {
      category: 'sync',
      action: trigger === 'scheduled' ? 'user_data_auto_sync' : 'user_data_saved_sync',
      status: 'failed',
      summary: `${trigger === 'scheduled' ? 'Auto-sync' : 'Remote sync'} with ${row.remoteUrl} failed: ${message}`,
      actorUserId: row.userId,
      actorUsername,
      details: {
        trigger,
        direction: row.direction,
        remoteUrl: row.remoteUrl,
        remoteUsername: row.remoteUsername,
        error: message,
      },
    });
  }

  async runDueAutoSyncs(nowMs = Date.now()): Promise<number> {
    if (this.tickRunning) return 0;
    this.tickRunning = true;
    let processed = 0;
    try {
      const nowIso = new Date(nowMs).toISOString();
      const queue = this.deps.db
        .select({
          userId: userRemoteSyncSettings.userId,
          username: users.username,
        })
        .from(userRemoteSyncSettings)
        .innerJoin(users, eq(users.id, userRemoteSyncSettings.userId))
        .where(
          and(
            eq(users.isActive, true),
            eq(users.role, 'admin'),
            eq(userRemoteSyncSettings.autoSyncEnabled, true),
            isNotNull(userRemoteSyncSettings.encryptedRefreshToken),
            or(
              isNull(userRemoteSyncSettings.nextSyncAt),
              eq(userRemoteSyncSettings.nextSyncAt, ''),
              lte(userRemoteSyncSettings.nextSyncAt, nowIso)
            )
          )
        )
        .all();

      for (const item of queue) {
        if (this.stopped || this.deps.isShuttingDown?.()) break;
        if (this.inFlightUsers.has(item.userId)) continue;
        try {
          await this.runSavedSync(item.userId, {
            dryRun: false,
            trigger: 'scheduled',
            actorUsername: item.username,
          });
          processed++;
        } catch (err) {
          // Errors are already recorded on the row & activity log
          if (this.deps.config.NODE_ENV !== 'test') {
            console.error(
              `[user-remote-sync] Scheduled sync failed for user ${item.username}:`,
              err instanceof Error ? err.message : err
            );
          }
        }
      }
    } finally {
      this.tickRunning = false;
    }
    return processed;
  }
}
