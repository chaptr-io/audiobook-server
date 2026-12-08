import type { ScanRun } from '../../db/schema';
import type { ScanBookAction, ScanLibrarySummary, ScanProgressState } from '../events';

export interface ScanOptions {
  libraryId?: string;
  triggeredBy?: string | null;
  triggerSource?: 'manual' | 'scheduled';
  force?: boolean;
}

export interface BookScanCache {
  dirMtimeMs?: number | null;
  sidecarPath?: string | null;
  sidecarMtimeMs?: number | null;
}

export function parseBookScanCache(raw: string | null | undefined): BookScanCache | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as BookScanCache) : null;
  } catch {
    return null;
  }
}

export interface ScanOutcome {
  alreadyRunning: boolean;
  run: ScanRun;
}

export interface StartScanResult {
  alreadyRunning: boolean;
  run: ScanRun;
  promise: Promise<ScanRun>;
}

export interface RescanBookProgressUpdate {
  stage: string;
  currentFile?: string | null;
  bookFraction?: number;
}

export interface RescanBookResult {
  ok: boolean;
  status: 'updated' | 'unchanged' | 'missing' | 'not_found' | 'error';
  tracksScanned: number;
  coverRefreshed: boolean;
  error?: string;
}

export interface IndexBookFolderResult {
  ok: boolean;
  bookId: string | null;
  tracksScanned: number;
  error?: string;
}

export interface LibraryScanCounts {
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
}

export type CancelScanOutcome =
  | { outcome: 'cancelled'; run: ScanRun }
  | { outcome: 'cancelling'; run: ScanRun }
  | { outcome: 'not_running'; run: ScanRun }
  | { outcome: 'not_found' };

export type LibraryScanResult =
  | {
      ok: true;
      counts: LibraryScanCounts;
      movedFromLibraryIds: string[];
      summary: ScanLibrarySummary;
    }
  | {
      ok: false;
      status: 'cancelled';
      counts: LibraryScanCounts;
      movedFromLibraryIds: string[];
      summary: ScanLibrarySummary;
    }
  | { ok: false; status: 'aborted' | 'failed'; error: string };

export interface ActiveScanEntry {
  runId: string;
  libraryId: string | null;
  promise: Promise<ScanRun>;
  progress: ScanProgressState;
  abortController: AbortController;
  cancelRequested: boolean;
}

export const ALL_LIBRARIES_LOCK = '__all__';
export const SCAN_BOOKS_BATCH_SIZE = 6;
export const SCAN_BOOKS_FLUSH_INTERVAL_MS = 350;
export const SCAN_PROGRESS_THROTTLE_MS = 250;
export const SCAN_RECENT_BOOKS_LIMIT = 8;
export const MAX_INLINE_SCAN_ITEMS = 200;
export const MAX_RETAINED_SCAN_ITEM_RUNS = 25;

export const SCAN_ACTION_SORT_ORDER: Record<ScanBookAction, number> = {
  updated: 0,
  missing: 1,
  added: 2,
};

export function formatMetadataChangeReason(fields: string[]): string {
  if (fields.length <= 3) {
    return `Metadata (${fields.join(', ')})`;
  }
  return `Metadata (${fields.slice(0, 3).join(', ')} +${fields.length - 3})`;
}
