import { runWithConcurrency } from '../../lib/concurrency';
import type { AppDependencies } from '../../types';
import type {
  NeededAuthorImageTransfer,
  NeededBookCoverTransfer,
  UserDataImportResult,
} from '../user-data-sync';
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
} from '../user-data-sync-assets';
import type {
  NeededBookEbookAlignmentTransfer,
  NeededBookEbookTransfer,
} from '../user-data-sync-schemas';
import { createTimeoutSignal, readBinarySafe } from './http';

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

export interface AssetProgressPayload {
  completed: number;
  total: number;
  transferredBytes: number;
  transferBytesPerSec: number | null;
}

interface StatBucket {
  created: number;
  updated: number;
  skipped: number;
}

type AssetOutcomePair =
  | ['bookCoversTransferred', 'bookCoversFailed']
  | ['authorImagesTransferred', 'authorImagesFailed']
  | ['bookEbooksTransferred', 'bookEbooksFailed']
  | ['bookEbookAlignmentsTransferred', 'bookEbookAlignmentsFailed'];

const ASSET_TRANSFER_CONCURRENCY = 4;

function reconcileStatBucket(bucket: StatBucket | undefined, failedCount: number): void {
  if (!bucket || failedCount <= 0) return;
  let remaining = failedCount;
  const decUpdated = Math.min(bucket.updated, remaining);
  bucket.updated -= decUpdated;
  remaining -= decUpdated;
  const decCreated = Math.min(bucket.created, remaining);
  bucket.created -= decCreated;
  bucket.skipped += failedCount;
}

export function reconcileAssetStats(
  result: UserDataImportResult,
  outcome: AssetTransferOutcome
): void {
  const stats = result.stats as Record<string, StatBucket | undefined>;
  reconcileStatBucket(result.stats.bookCovers, outcome.bookCoversFailed);
  reconcileStatBucket(result.stats.authorSeriesProfiles, outcome.authorImagesFailed);
  reconcileStatBucket(stats.bookEbooks, outcome.bookEbooksFailed ?? 0);
  reconcileStatBucket(stats.bookEbookAlignments, outcome.bookEbookAlignmentsFailed ?? 0);
}

function createAssetTransferOutcome(): AssetTransferOutcome {
  return {
    bookCoversTransferred: 0,
    bookCoversFailed: 0,
    authorImagesTransferred: 0,
    authorImagesFailed: 0,
    bookEbooksTransferred: 0,
    bookEbooksFailed: 0,
    bookEbookAlignmentsTransferred: 0,
    bookEbookAlignmentsFailed: 0,
  };
}

function createAssetProgressReporter(
  totalAssets: number,
  onAssetProgress?: (progress: AssetProgressPayload) => void
): (addedBytes?: number) => void {
  let completedAssets = 0;
  let transferredBytes = 0;
  const startedAtMs = Date.now();
  return (addedBytes = 0) => {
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
}

function recordOutcome(
  outcome: AssetTransferOutcome,
  pair: AssetOutcomePair,
  succeeded: boolean
): void {
  const key = succeeded ? pair[0] : pair[1];
  outcome[key] = (outcome[key] ?? 0) + 1;
}

interface PullBatchConfig<TItem> {
  items: ReadonlyArray<TItem>;
  concurrency: number;
  timeoutMs: number;
  maxBytes: number;
  label: string;
  outcomePair: AssetOutcomePair;
  getPath: (item: TItem) => string;
  getItemId: (item: TItem) => string;
  writeAsset: (item: TItem, bytes: Uint8Array, res: Response) => unknown;
}

async function runAssetPullBatch<TItem>(
  cfg: PullBatchConfig<TItem>,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  outcome: AssetTransferOutcome,
  reportAssetProgress: (addedBytes?: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (cfg.items.length === 0) return;
  if (signal?.aborted) {
    const [, failKey] = cfg.outcomePair;
    outcome[failKey] = (outcome[failKey] ?? 0) + cfg.items.length;
    return;
  }
  await runWithConcurrency(cfg.items, cfg.concurrency, async (item) => {
    if (signal?.aborted) {
      recordOutcome(outcome, cfg.outcomePair, false);
      reportAssetProgress();
      return;
    }
    try {
      const assetSignal = createTimeoutSignal(signal, cfg.timeoutMs);
      const res = await fetchImpl(`${baseUrl}${cfg.getPath(item)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: assetSignal,
      });
      if (!res.ok || (res.status >= 300 && res.status < 400)) {
        recordOutcome(outcome, cfg.outcomePair, false);
        reportAssetProgress();
        return;
      }
      const bytes = await readBinarySafe(res, cfg.maxBytes, assetSignal);
      if (!bytes || bytes.byteLength === 0) {
        recordOutcome(outcome, cfg.outcomePair, false);
        reportAssetProgress();
        return;
      }
      const written = await cfg.writeAsset(item, bytes, res);
      if (written) {
        recordOutcome(outcome, cfg.outcomePair, true);
        reportAssetProgress(bytes.byteLength);
      } else {
        recordOutcome(outcome, cfg.outcomePair, false);
        reportAssetProgress();
      }
    } catch (err) {
      recordOutcome(outcome, cfg.outcomePair, false);
      reportAssetProgress();
      if (signal?.aborted) return;
      console.warn(
        `[remote-sync] Failed to pull ${cfg.label} ${cfg.getItemId(item)}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });
}

interface PreparedPushPayload {
  bytes: Uint8Array;
  headers: Record<string, string>;
}

interface PushBatchConfig<TItem> {
  items: ReadonlyArray<TItem>;
  concurrency: number;
  timeoutMs: number;
  label: string;
  outcomePair: AssetOutcomePair;
  getPath: (item: TItem) => string;
  getItemId: (item: TItem) => string;
  readAsset: (item: TItem) => PreparedPushPayload | null | Promise<PreparedPushPayload | null>;
}

async function runAssetPushBatch<TItem>(
  cfg: PushBatchConfig<TItem>,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  outcome: AssetTransferOutcome,
  reportAssetProgress: (addedBytes?: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (cfg.items.length === 0) return;
  if (signal?.aborted) {
    const [, failKey] = cfg.outcomePair;
    outcome[failKey] = (outcome[failKey] ?? 0) + cfg.items.length;
    return;
  }
  await runWithConcurrency(cfg.items, cfg.concurrency, async (item) => {
    if (signal?.aborted) {
      recordOutcome(outcome, cfg.outcomePair, false);
      reportAssetProgress();
      return;
    }
    const asset = await cfg.readAsset(item);
    if (!asset) {
      recordOutcome(outcome, cfg.outcomePair, false);
      reportAssetProgress();
      return;
    }
    try {
      const pushRes = await fetchImpl(`${baseUrl}${cfg.getPath(item)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...asset.headers,
        },
        body: new Uint8Array(asset.bytes),
        redirect: 'error',
        signal: createTimeoutSignal(signal, cfg.timeoutMs),
      });
      if (pushRes.ok) {
        recordOutcome(outcome, cfg.outcomePair, true);
        reportAssetProgress(asset.bytes.byteLength);
      } else {
        recordOutcome(outcome, cfg.outcomePair, false);
        reportAssetProgress();
        console.warn(
          `[remote-sync] Failed to push ${cfg.label} ${cfg.getItemId(item)}: HTTP ${pushRes.status}`
        );
      }
    } catch (err) {
      recordOutcome(outcome, cfg.outcomePair, false);
      reportAssetProgress();
      if (signal?.aborted) return;
      console.warn(
        `[remote-sync] Failed to push ${cfg.label} ${cfg.getItemId(item)}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });
}

export async function pullRemoteAssets(
  deps: AppDependencies,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  neededBookCovers: ReadonlyArray<NeededBookCoverTransfer>,
  neededAuthorImages: ReadonlyArray<NeededAuthorImageTransfer>,
  signal?: AbortSignal,
  onAssetProgress?: (progress: AssetProgressPayload) => void,
  neededBookEbooks: ReadonlyArray<NeededBookEbookTransfer> = [],
  neededBookEbookAlignments: ReadonlyArray<NeededBookEbookAlignmentTransfer> = []
): Promise<AssetTransferOutcome> {
  const outcome = createAssetTransferOutcome();
  const totalAssets =
    neededBookCovers.length +
    neededAuthorImages.length +
    neededBookEbooks.length +
    neededBookEbookAlignments.length;
  const reportAssetProgress = createAssetProgressReporter(totalAssets, onAssetProgress);

  await runAssetPullBatch(
    {
      items: neededBookCovers,
      concurrency: ASSET_TRANSFER_CONCURRENCY,
      timeoutMs: 30_000,
      maxBytes: SYNC_MAX_IMAGE_BYTES,
      label: 'book cover',
      outcomePair: ['bookCoversTransferred', 'bookCoversFailed'],
      getPath: (item) =>
        `/api/user-data/assets/book-cover/${encodeURIComponent(item.sourceBookKey)}`,
      getItemId: (item) => item.targetBookId,
      writeAsset: (item, bytes, res) => {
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
        return writeSyncBookCoverBytes(deps, item.targetBookId, bytes, {
          mtimeMs,
          mime: res.headers.get('content-type') ?? item.expectedMime,
          coverUpdatedAt,
        });
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPullBatch(
    {
      items: neededAuthorImages,
      concurrency: ASSET_TRANSFER_CONCURRENCY,
      timeoutMs: 30_000,
      maxBytes: SYNC_MAX_IMAGE_BYTES,
      label: 'author image',
      outcomePair: ['authorImagesTransferred', 'authorImagesFailed'],
      getPath: (item) =>
        `/api/user-data/assets/author-image/${encodeURIComponent(item.sourceAuthorId)}`,
      getItemId: (item) => item.targetAuthorId,
      writeAsset: (item, bytes, res) => {
        const headerMtime = Number(res.headers.get('x-asset-mtime-ms') ?? '');
        const mtimeMs =
          Number.isFinite(headerMtime) && headerMtime > 0 ? headerMtime : item.expectedMtimeMs;
        return writeSyncAuthorImageBytes(deps, item.targetAuthorId, bytes, { mtimeMs });
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPullBatch(
    {
      items: neededBookEbooks,
      concurrency: 2,
      timeoutMs: 120_000,
      maxBytes: SYNC_MAX_EBOOK_BYTES,
      label: 'book ebook',
      outcomePair: ['bookEbooksTransferred', 'bookEbooksFailed'],
      getPath: (item) => {
        const query = new URLSearchParams();
        if (item.sourceEbookId) query.set('ebookId', item.sourceEbookId);
        if (item.expectedSha256) query.set('sha256', item.expectedSha256);
        const qs = query.toString();
        return `/api/user-data/assets/book-ebook/${encodeURIComponent(item.sourceBookKey)}${qs ? `?${qs}` : ''}`;
      },
      getItemId: (item) => item.targetBookId,
      writeAsset: (item, bytes) =>
        writeSyncBookEbookBytes(deps, item.targetBookId, bytes, {
          filename: item.expectedFilename,
          label: item.expectedLabel,
          isPrimary: item.expectedIsPrimary,
        }),
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPullBatch(
    {
      items: neededBookEbookAlignments,
      concurrency: 2,
      timeoutMs: 60_000,
      maxBytes: SYNC_MAX_ALIGNMENT_BYTES,
      label: 'ebook alignment',
      outcomePair: ['bookEbookAlignmentsTransferred', 'bookEbookAlignmentsFailed'],
      getPath: (item) => {
        const query = new URLSearchParams();
        if (item.expectedEbookSha256) query.set('ebookSha256', item.expectedEbookSha256);
        if (item.expectedVersionId) query.set('versionId', item.expectedVersionId);
        const qs = query.toString();
        return `/api/user-data/assets/book-ebook-alignment/${encodeURIComponent(item.sourceBookKey)}${qs ? `?${qs}` : ''}`;
      },
      getItemId: (item) => item.targetBookId,
      writeAsset: (item, bytes) =>
        writeSyncBookAlignmentBytes(deps, item.targetBookId, bytes, {
          ebookSha256: item.expectedEbookSha256,
          versionId: item.expectedVersionId,
          whisperModel: item.expectedWhisperModel,
          durationMs: item.expectedDurationMs,
          updatedAt: item.expectedUpdatedAt,
        }),
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  return outcome;
}

export async function pushLocalAssets(
  deps: AppDependencies,
  fetchImpl: NonNullable<AppDependencies['fetchFn']>,
  baseUrl: string,
  accessToken: string,
  neededBookCovers: ReadonlyArray<NeededBookCoverTransfer>,
  neededAuthorImages: ReadonlyArray<NeededAuthorImageTransfer>,
  signal?: AbortSignal,
  onAssetProgress?: (progress: AssetProgressPayload) => void,
  neededBookEbooks: ReadonlyArray<NeededBookEbookTransfer> = [],
  neededBookEbookAlignments: ReadonlyArray<NeededBookEbookAlignmentTransfer> = []
): Promise<AssetTransferOutcome> {
  const outcome = createAssetTransferOutcome();
  const totalAssets =
    neededBookCovers.length +
    neededAuthorImages.length +
    neededBookEbooks.length +
    neededBookEbookAlignments.length;
  const reportAssetProgress = createAssetProgressReporter(totalAssets, onAssetProgress);

  await runAssetPushBatch(
    {
      items: neededBookCovers,
      concurrency: ASSET_TRANSFER_CONCURRENCY,
      timeoutMs: 30_000,
      label: 'book cover',
      outcomePair: ['bookCoversTransferred', 'bookCoversFailed'],
      getPath: (item) =>
        `/api/user-data/assets/book-cover/${encodeURIComponent(item.targetBookId)}`,
      getItemId: (item) => item.targetBookId,
      readAsset: (item) => {
        const asset = readSyncBookCoverBytes(deps, item.sourceBookKey);
        if (!asset) return null;
        return {
          bytes: asset.bytes,
          headers: {
            'Content-Type': asset.mime,
            'X-Asset-Mtime-Ms': String(asset.mtimeMs),
            'X-Asset-Cover-Updated-At': asset.coverUpdatedAt ?? '',
          },
        };
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPushBatch(
    {
      items: neededAuthorImages,
      concurrency: ASSET_TRANSFER_CONCURRENCY,
      timeoutMs: 30_000,
      label: 'author image',
      outcomePair: ['authorImagesTransferred', 'authorImagesFailed'],
      getPath: (item) =>
        `/api/user-data/assets/author-image/${encodeURIComponent(item.targetAuthorId)}`,
      getItemId: (item) => item.targetAuthorId,
      readAsset: (item) => {
        const asset = readSyncAuthorImageBytes(deps, item.sourceAuthorId);
        if (!asset) return null;
        return {
          bytes: asset.bytes,
          headers: {
            'Content-Type': asset.mime,
            'X-Asset-Mtime-Ms': String(asset.mtimeMs),
          },
        };
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPushBatch(
    {
      items: neededBookEbooks,
      concurrency: 2,
      timeoutMs: 120_000,
      label: 'book ebook',
      outcomePair: ['bookEbooksTransferred', 'bookEbooksFailed'],
      getPath: (item) =>
        `/api/user-data/assets/book-ebook/${encodeURIComponent(item.targetBookId)}`,
      getItemId: (item) => item.targetBookId,
      readAsset: async (item) => {
        const asset = await readSyncBookEbookBytes(deps, item.sourceBookKey, {
          ebookId: item.sourceEbookId,
          sha256: item.expectedSha256,
        });
        if (!asset) return null;
        const headers: Record<string, string> = {
          'Content-Type': asset.mime,
          'X-Asset-Filename': encodeURIComponent(asset.filename),
          'X-Asset-Is-Primary': asset.isPrimary ? '1' : '0',
          'X-Asset-Updated-At': asset.updatedAt,
        };
        if (asset.label) headers['X-Asset-Label'] = encodeURIComponent(asset.label);
        return { bytes: asset.bytes, headers };
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  await runAssetPushBatch(
    {
      items: neededBookEbookAlignments,
      concurrency: 2,
      timeoutMs: 60_000,
      label: 'ebook alignment',
      outcomePair: ['bookEbookAlignmentsTransferred', 'bookEbookAlignmentsFailed'],
      getPath: (item) =>
        `/api/user-data/assets/book-ebook-alignment/${encodeURIComponent(item.targetBookId)}`,
      getItemId: (item) => item.targetBookId,
      readAsset: async (item) => {
        const asset = await readSyncBookAlignmentBytes(deps, item.sourceBookKey, {
          ebookSha256: item.expectedEbookSha256,
          versionId: item.expectedVersionId,
        });
        if (!asset) return null;
        const headers: Record<string, string> = {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Asset-Ebook-Sha256': asset.ebookSha256,
          'X-Asset-Version-Id': asset.versionId,
          'X-Asset-Updated-At': asset.updatedAt,
        };
        if (asset.whisperModel) headers['X-Asset-Whisper-Model'] = asset.whisperModel;
        if (asset.durationMs != null) headers['X-Asset-Duration-Ms'] = String(asset.durationMs);
        return { bytes: asset.bytes, headers };
      },
    },
    fetchImpl,
    baseUrl,
    accessToken,
    outcome,
    reportAssetProgress,
    signal
  );

  return outcome;
}
