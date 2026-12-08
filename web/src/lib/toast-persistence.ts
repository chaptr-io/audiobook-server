import type { DownloadEntry } from '../context/DownloadsContext';
import type { BatchJob, EmbedJob, ScanProgress } from '../types/api';
import type { DownloadToastSummary } from './download-toast';
import { isActiveDownloadStatus } from './series-downloads';
import { isBatchJobRunning, isEmbedRunning, isScanRunning } from './toast-stack';
import {
  type InboxUploadFileEntry,
  type InboxUploadToastSummary,
  isActiveUploadStatus,
} from './upload-toast';

export const PERSISTED_TOASTS_KEY_PREFIX = 'audiobook_persisted_toasts_v1:';
export const TOASTS_DOCKED_KEY_PREFIX = 'audiobook_toasts_docked_v1:';
export const TOASTS_DOCKED_IDS_KEY_PREFIX = 'audiobook_toasts_docked_ids_v1:';
const PERSISTED_TOASTS_VERSION = 1 as const;
const MAX_PERSISTED_BATCH_JOBS = 20;
const MAX_PERSISTED_SCANS = 10;
const MAX_PERSISTED_EMBEDS = 20;
const MAX_PERSISTED_SCAN_CHANGED_BOOKS = 50;

export type ToastStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PersistedUploadToastState {
  items: InboxUploadFileEntry[];
  startedAtMs: number;
}

export interface PersistedDownloadToastState {
  trackedIds: string[];
  items: DownloadEntry[];
  startedAtMs?: number;
}

export interface PersistedToastState {
  version: typeof PERSISTED_TOASTS_VERSION;
  batchJobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  downloads: PersistedDownloadToastState | null;
  upload: PersistedUploadToastState | null;
}

export function createEmptyPersistedToastState(): PersistedToastState {
  return {
    version: PERSISTED_TOASTS_VERSION,
    batchJobs: [],
    scans: [],
    embeds: [],
    downloads: null,
    upload: null,
  };
}

export function getPersistedToastsStorageKey(userId: string): string {
  return `${PERSISTED_TOASTS_KEY_PREFIX}${userId}`;
}

export function getToastsDockedStorageKey(userId: string): string {
  return `${TOASTS_DOCKED_KEY_PREFIX}${userId}`;
}

export function getToastsDockedIdsStorageKey(userId: string): string {
  return `${TOASTS_DOCKED_IDS_KEY_PREFIX}${userId}`;
}

export function loadDockedToastIds(
  userId: string | null | undefined,
  storage: ToastStorageLike | null = getDefaultStorage()
): Set<string> {
  if (!userId || !storage) return new Set();
  try {
    const raw = storage.getItem(getToastsDockedIdsStorageKey(userId));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    );
  } catch {
    return new Set();
  }
}

export function saveDockedToastIds(
  userId: string | null | undefined,
  dockedIds: ReadonlySet<string>,
  storage: ToastStorageLike | null = getDefaultStorage()
): void {
  if (!userId || !storage) return;
  const key = getToastsDockedIdsStorageKey(userId);
  try {
    if (dockedIds.size > 0) {
      storage.setItem(key, JSON.stringify(Array.from(dockedIds)));
    } else {
      storage.removeItem(key);
    }
    storage.removeItem(getToastsDockedStorageKey(userId));
  } catch {
    // ignore storage errors
  }
}

export function loadToastsDockedState(
  userId: string | null | undefined,
  storage: ToastStorageLike | null = getDefaultStorage()
): boolean {
  if (!userId || !storage) return false;
  try {
    return storage.getItem(getToastsDockedStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function saveToastsDockedState(
  userId: string | null | undefined,
  docked: boolean,
  storage: ToastStorageLike | null = getDefaultStorage()
): void {
  if (!userId || !storage) return;
  const key = getToastsDockedStorageKey(userId);
  try {
    if (docked) {
      storage.setItem(key, '1');
    } else {
      storage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function getDefaultStorage(): ToastStorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeScanForPersistence(scan: ScanProgress): ScanProgress {
  if (!scan.changedBooks || scan.changedBooks.length <= MAX_PERSISTED_SCAN_CHANGED_BOOKS) {
    return scan;
  }
  return {
    ...scan,
    changedBooks: scan.changedBooks.slice(0, MAX_PERSISTED_SCAN_CHANGED_BOOKS),
    changedBooksTruncated: true,
  };
}

function sanitizeDownloadEntryForPersistence(entry: DownloadEntry): DownloadEntry {
  return {
    ...entry,
    bytesPerSec: null,
    localCoverObjectUrl: null,
  };
}

function sanitizeUploadEntryForPersistence(entry: InboxUploadFileEntry): InboxUploadFileEntry {
  return {
    ...entry,
    bytesPerSec: null,
  };
}

export function isPersistedToastStateEmpty(state: PersistedToastState): boolean {
  return (
    state.batchJobs.length === 0 &&
    state.scans.length === 0 &&
    state.embeds.length === 0 &&
    state.downloads === null &&
    state.upload === null
  );
}

export function extractPersistedToastState(params: {
  batchJobs: BatchJob[];
  scans: ScanProgress[];
  embeds: EmbedJob[];
  trackedDownloadIds: string[];
  downloadSummary: DownloadToastSummary | null;
  uploadSummary: InboxUploadToastSummary | null;
}): PersistedToastState {
  const batchJobs = params.batchJobs
    .filter((job) => !isBatchJobRunning(job.status))
    .slice(0, MAX_PERSISTED_BATCH_JOBS);

  const scans = params.scans
    .filter((scan) => !isScanRunning(scan.phase))
    .slice(0, MAX_PERSISTED_SCANS)
    .map(sanitizeScanForPersistence);

  const embeds = params.embeds
    .filter((embed) => !embed.batchJobId && !isEmbedRunning(embed.status))
    .slice(0, MAX_PERSISTED_EMBEDS);

  let downloads: PersistedDownloadToastState | null = null;
  if (
    params.downloadSummary &&
    !params.downloadSummary.isRunning &&
    params.downloadSummary.items.length > 0
  ) {
    const finishedItems = params.downloadSummary.items
      .filter((item) => !isActiveDownloadStatus(item.status))
      .map(sanitizeDownloadEntryForPersistence);
    if (finishedItems.length > 0) {
      const finishedIdSet = new Set(finishedItems.map((item) => item.bookId));
      const trackedIds = params.trackedDownloadIds.filter((id) => finishedIdSet.has(id));
      downloads = {
        trackedIds: trackedIds.length > 0 ? trackedIds : finishedItems.map((item) => item.bookId),
        items: finishedItems,
        ...(typeof params.downloadSummary.startedAtMs === 'number' &&
        Number.isFinite(params.downloadSummary.startedAtMs) &&
        params.downloadSummary.startedAtMs > 0
          ? { startedAtMs: params.downloadSummary.startedAtMs }
          : {}),
      };
    }
  }

  let upload: PersistedUploadToastState | null = null;
  if (
    params.uploadSummary &&
    !params.uploadSummary.isRunning &&
    params.uploadSummary.items.length > 0
  ) {
    const finishedItems = params.uploadSummary.items
      .filter((item) => !isActiveUploadStatus(item.status))
      .map(sanitizeUploadEntryForPersistence);
    if (finishedItems.length > 0) {
      upload = {
        items: finishedItems,
        startedAtMs: params.uploadSummary.startedAtMs,
      };
    }
  }

  return {
    version: PERSISTED_TOASTS_VERSION,
    batchJobs,
    scans,
    embeds,
    downloads,
    upload,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isValidFinishedBatchJob(value: unknown): value is BatchJob {
  if (!isRecord(value)) return false;
  return (
    typeof value.jobId === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.status === 'string' &&
    !isBatchJobRunning(value.status as BatchJob['status']) &&
    Array.isArray(value.results)
  );
}

function isValidFinishedScan(value: unknown): value is ScanProgress {
  if (!isRecord(value)) return false;
  return (
    typeof value.runId === 'string' &&
    typeof value.phase === 'string' &&
    !isScanRunning(value.phase as ScanProgress['phase'])
  );
}

function isValidFinishedEmbed(value: unknown): value is EmbedJob {
  if (!isRecord(value)) return false;
  return (
    typeof value.jobId === 'string' &&
    typeof value.bookId === 'string' &&
    typeof value.status === 'string' &&
    !value.batchJobId &&
    !isEmbedRunning(value.status as EmbedJob['status'])
  );
}

function isValidFinishedDownloadEntry(value: unknown): value is DownloadEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.bookId === 'string' &&
    typeof value.title === 'string' &&
    typeof value.status === 'string' &&
    !isActiveDownloadStatus(value.status as DownloadEntry['status'])
  );
}

function isValidFinishedUploadEntry(value: unknown): value is InboxUploadFileEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.filename === 'string' &&
    typeof value.status === 'string' &&
    !isActiveUploadStatus(value.status as InboxUploadFileEntry['status'])
  );
}

export function loadPersistedToastState(
  userId: string | null | undefined,
  storage: ToastStorageLike | null = getDefaultStorage()
): PersistedToastState {
  if (!userId || !storage) return createEmptyPersistedToastState();
  let raw: string | null = null;
  try {
    raw = storage.getItem(getPersistedToastsStorageKey(userId));
  } catch {
    return createEmptyPersistedToastState();
  }
  if (!raw) return createEmptyPersistedToastState();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createEmptyPersistedToastState();
  }

  if (!isRecord(parsed) || parsed.version !== PERSISTED_TOASTS_VERSION) {
    return createEmptyPersistedToastState();
  }

  const batchJobs = Array.isArray(parsed.batchJobs)
    ? parsed.batchJobs.filter(isValidFinishedBatchJob).slice(0, MAX_PERSISTED_BATCH_JOBS)
    : [];

  const scans = Array.isArray(parsed.scans)
    ? parsed.scans.filter(isValidFinishedScan).slice(0, MAX_PERSISTED_SCANS)
    : [];

  const embeds = Array.isArray(parsed.embeds)
    ? parsed.embeds.filter(isValidFinishedEmbed).slice(0, MAX_PERSISTED_EMBEDS)
    : [];

  let downloads: PersistedDownloadToastState | null = null;
  if (isRecord(parsed.downloads) && Array.isArray(parsed.downloads.items)) {
    const items = parsed.downloads.items
      .filter(isValidFinishedDownloadEntry)
      .map(sanitizeDownloadEntryForPersistence);
    if (items.length > 0) {
      const validIds = new Set(items.map((item) => item.bookId));
      const trackedIds = Array.isArray(parsed.downloads.trackedIds)
        ? parsed.downloads.trackedIds.filter(
            (id): id is string => typeof id === 'string' && validIds.has(id)
          )
        : [];
      const startedAtMs =
        typeof parsed.downloads.startedAtMs === 'number' &&
        Number.isFinite(parsed.downloads.startedAtMs) &&
        parsed.downloads.startedAtMs > 0
          ? parsed.downloads.startedAtMs
          : undefined;
      downloads = {
        trackedIds: trackedIds.length > 0 ? trackedIds : items.map((item) => item.bookId),
        items,
        ...(startedAtMs !== undefined ? { startedAtMs } : {}),
      };
    }
  }

  let upload: PersistedUploadToastState | null = null;
  if (isRecord(parsed.upload) && Array.isArray(parsed.upload.items)) {
    const items = parsed.upload.items
      .filter(isValidFinishedUploadEntry)
      .map(sanitizeUploadEntryForPersistence);
    const startedAtMs =
      typeof parsed.upload.startedAtMs === 'number' && Number.isFinite(parsed.upload.startedAtMs)
        ? parsed.upload.startedAtMs
        : 0;
    if (items.length > 0) {
      upload = { items, startedAtMs };
    }
  }

  return {
    version: PERSISTED_TOASTS_VERSION,
    batchJobs,
    scans,
    embeds,
    downloads,
    upload,
  };
}

function compactPersistedToastState(state: PersistedToastState): PersistedToastState {
  return {
    ...state,
    batchJobs: state.batchJobs.map((job) => ({ ...job, results: [] })),
    scans: state.scans.map((scan) => ({
      ...scan,
      changedBooks: undefined,
      changedBooksTruncated:
        scan.booksAdded + scan.booksUpdated + scan.booksMissing > 0
          ? true
          : scan.changedBooksTruncated,
    })),
  };
}

export function savePersistedToastState(
  userId: string | null | undefined,
  state: PersistedToastState,
  storage: ToastStorageLike | null = getDefaultStorage()
): void {
  if (!userId || !storage) return;
  const key = getPersistedToastsStorageKey(userId);
  if (isPersistedToastStateEmpty(state)) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore storage errors
    }
    return;
  }

  try {
    storage.setItem(key, JSON.stringify(state));
  } catch {
    try {
      storage.setItem(key, JSON.stringify(compactPersistedToastState(state)));
    } catch {
      // ignore storage quota errors
    }
  }
}
