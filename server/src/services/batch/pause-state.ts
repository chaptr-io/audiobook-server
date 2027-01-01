import type { AudibleRegion } from '../../lib/audible';
import type { BatchJobKind } from '../events';
import { stripQuickMatchSecrets, stripRefreshRatingsSecrets } from './retry-payload';
import type { BatchConvertJobOptions } from './runners/convert-jobs';
import type { BatchAlignEbooksOptions } from './runners/ebook-align-jobs';
import type { BatchQueueItem } from './runners/host';
import type {
  BatchCheckFileMetadataOptions,
  BatchEmbedOptions,
  BatchImportFileMetadataOptions,
  BatchMatchAuthorsOptions,
  BatchQuickMatchOptions,
  BatchRefreshRatingsOptions,
  BatchRescanOptions,
} from './types';

export const PAUSABLE_BATCH_JOB_KINDS: ReadonlySet<BatchJobKind> = new Set<BatchJobKind>([
  'embed',
  'align_ebook',
  'rescan',
  'import_file_metadata',
  'quick_match',
  'refresh_ratings',
  'analyze_loudness',
  'check_file_metadata',
  'check_series_audible',
  'check_authors_audible',
  'check_narrators_audible',
  'match_authors',
  'convert',
]);

export function isBatchJobKindPausable(kind: BatchJobKind): boolean {
  return PAUSABLE_BATCH_JOB_KINDS.has(kind);
}

export type BatchJobPauseState =
  | { kind: 'embed'; queue: BatchQueueItem<BatchEmbedOptions>[] }
  | { kind: 'align_ebook'; queue: BatchQueueItem<BatchAlignEbooksOptions>[] }
  | { kind: 'rescan'; queue: BatchQueueItem<BatchRescanOptions>[] }
  | { kind: 'import_file_metadata'; queue: BatchQueueItem<BatchImportFileMetadataOptions>[] }
  | {
      kind: 'quick_match';
      queue: BatchQueueItem<Omit<BatchQuickMatchOptions, 'hardcoverToken'>>[];
    }
  | {
      kind: 'refresh_ratings';
      queue: BatchQueueItem<
        Omit<BatchRefreshRatingsOptions, 'hardcoverToken' | 'googleBooksApiKey'>
      >[];
    }
  | { kind: 'analyze_loudness'; queue: BatchQueueItem<{ force?: boolean }>[] }
  | { kind: 'check_file_metadata'; queue: BatchQueueItem<BatchCheckFileMetadataOptions>[] }
  | { kind: 'check_series_audible'; queue: BatchQueueItem<{ region?: AudibleRegion }>[] }
  | { kind: 'check_authors_audible'; queue: BatchQueueItem<{ region?: AudibleRegion }>[] }
  | { kind: 'check_narrators_audible'; queue: BatchQueueItem<{ region?: AudibleRegion }>[] }
  | { kind: 'match_authors'; queue: BatchQueueItem<BatchMatchAuthorsOptions>[] }
  | { kind: 'convert'; bookIds: string[]; options: BatchConvertJobOptions };

export function sanitizePauseState(state: BatchJobPauseState): BatchJobPauseState {
  if (state.kind === 'quick_match') {
    return {
      kind: 'quick_match',
      queue: state.queue.map((item) => ({
        id: item.id,
        options: stripQuickMatchSecrets(item.options),
      })),
    };
  }
  if (state.kind === 'refresh_ratings') {
    return {
      kind: 'refresh_ratings',
      queue: state.queue.map((item) => ({
        id: item.id,
        options: stripRefreshRatingsSecrets(item.options),
      })),
    };
  }
  if (state.kind === 'check_series_audible') {
    return {
      kind: 'check_series_audible',
      queue: state.queue.map((item) => {
        const {
          updatedRatingBookIds: _dropIds,
          hardcoverToken: _dropToken,
          ...safeOptions
        } = item.options as Record<string, unknown>;
        return {
          id: item.id,
          options: safeOptions as { region?: AudibleRegion },
        };
      }),
    };
  }
  return state;
}

export function serializePauseState(state: BatchJobPauseState): string {
  return JSON.stringify(sanitizePauseState(state));
}

export function parsePauseStateJson(raw: string | null | undefined): BatchJobPauseState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.kind !== 'string' || !isBatchJobKindPausable(obj.kind as BatchJobKind)) {
      return null;
    }
    if (obj.kind === 'convert') {
      if (!Array.isArray(obj.bookIds) || typeof obj.options !== 'object' || obj.options === null) {
        return null;
      }
      return parsed as BatchJobPauseState;
    }
    if (!Array.isArray(obj.queue)) return null;
    return parsed as BatchJobPauseState;
  } catch {
    return null;
  }
}
