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

const ASSET_TRANSFER_CONCURRENCY = 4;

export function reconcileAssetStats(
  result: UserDataImportResult,
  outcome: AssetTransferOutcome
): void {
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

export async function pullRemoteAssets(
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

export async function pushLocalAssets(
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
