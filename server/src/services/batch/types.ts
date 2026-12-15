import type { AudibleRegion } from '../../lib/audible';
import type { BatchJobState } from '../events';

export class BatchJobConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'BatchJobConflictError';
  }
}

export type CancelBatchJobOutcome =
  | { outcome: 'cancelled'; job: BatchJobState }
  | { outcome: 'cancelling'; job: BatchJobState }
  | { outcome: 'not_running'; job: BatchJobState }
  | { outcome: 'not_found' };

export function isBatchJobActive(status: BatchJobState['status']): boolean {
  return status === 'running' || status === 'cancelling';
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface BatchEmbedOptions {
  embedCover?: boolean;
}

export const QUICK_MATCH_OVERWRITE_FIELDS = [
  'title',
  'subtitle',
  'authors',
  'narrators',
  'series',
  'publisher',
  'published',
  'genres',
  'tags',
  'language',
  'asin',
  'isbn',
  'explicit',
  'abridged',
  'description',
] as const;

export type QuickMatchOverwriteField = (typeof QUICK_MATCH_OVERWRITE_FIELDS)[number];

export type QuickMatchProvider =
  | 'auto'
  | 'audible'
  | 'itunes'
  | 'google_books'
  | 'open_library'
  | 'hardcover'
  | 'librivox'
  | 'internet_archive';

export interface BatchQuickMatchOptions {
  region?: AudibleRegion;
  provider?: QuickMatchProvider;
  overwriteFields?: boolean;
  overwriteFieldList?: QuickMatchOverwriteField[];
  overwriteCover?: boolean;
  skipMatched?: boolean;
  skipIfAsin?: boolean;
  writeSidecar?: boolean;
  excludeTranslators?: boolean;
  hardcoverToken?: string;
}

export interface BatchRescanOptions {
  rescanMetadata?: boolean;
}

export interface BatchImportFileMetadataOptions {
  writeSidecar?: boolean;
  importCover?: boolean;
}

export interface BatchCheckFileMetadataOptions {
  onlyUnchecked?: boolean;
}

export type SyncSidecarsScope = 'matched_or_analyzed' | 'matched' | 'all';

export interface BatchSyncSidecarsOptions {
  scope?: SyncSidecarsScope;
  onlyMatched?: boolean;
  skipUpToDate?: boolean;
}

export interface BatchMatchAuthorsOptions {
  region?: AudibleRegion;
  overwriteImage?: boolean;
  overwriteBio?: boolean;
}

export interface BatchRefreshRatingsOptions {
  region?: AudibleRegion;
  onlyMissing?: boolean;
  hardcoverToken?: string | null;
  googleBooksApiKey?: string | null;
  scopeLabel?: string;
}
