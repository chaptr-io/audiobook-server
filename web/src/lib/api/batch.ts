import type {
  AudibleRegion,
  BatchDeleteMode,
  BatchMetadataFieldsInput,
  QuickMatchOverwriteField,
  QuickMatchProvider,
} from '../../types/api';
import { ensureFreshSession } from './client';
import { type ApiRequestBody, typedRequest } from './typed-client';

export const batchApi = {
  batchProgress: (bookIds: string[], isFinished: boolean, finishedAt?: string) =>
    typedRequest('post', '/api/books/batch/progress', {
      body: { bookIds, isFinished, ...(finishedAt ? { finishedAt } : {}) },
    }),
  batchUpdateMetadata: (bookIds: string[], fields: BatchMetadataFieldsInput, writeSidecar = true) =>
    typedRequest('patch', '/api/books/batch/metadata', {
      body: { bookIds, fields, writeSidecar },
    }),
  batchManualMatch: (
    bookIds: string[],
    options: {
      action: 'mark' | 'clear';
      includeProviderMatched?: boolean;
      writeSidecar?: boolean;
    }
  ) =>
    typedRequest('post', '/api/books/batch/manual-match', {
      body: { bookIds, ...options },
    }),
  batchDelete: (
    bookIds: string[],
    options?: { mode?: BatchDeleteMode; deleteFiles?: boolean; batchLabel?: string }
  ) =>
    typedRequest('post', '/api/books/batch/delete', {
      body: {
        bookIds,
        mode: options?.mode,
        deleteFiles: options?.deleteFiles ?? options?.mode === 'permanent',
        ...(options?.batchLabel ? { batchLabel: options.batchLabel } : {}),
      },
    }),
  startBatchDelete: (
    bookIds: string[],
    options?: { mode?: BatchDeleteMode; deleteFiles?: boolean; batchLabel?: string }
  ) =>
    typedRequest('post', '/api/books/batch/delete/start', {
      body: {
        bookIds,
        mode:
          options?.mode === 'permanent'
            ? 'delete_files'
            : (options?.mode ?? (options?.deleteFiles ? 'delete_files' : 'recycle_bin')),
        deleteFiles: options?.deleteFiles ?? options?.mode === 'permanent',
        ...(options?.batchLabel ? { batchLabel: options.batchLabel } : {}),
      },
    }),
  batchEmbed: (bookIds: string[], embedCover = true) =>
    typedRequest('post', '/api/books/batch/embed', {
      body: { bookIds, embedCover },
    }),
  batchQuickMatch: (
    bookIds: string[],
    options: {
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
      overwriteFields?: boolean;
      overwriteFieldList?: QuickMatchOverwriteField[];
      overwriteCover?: boolean;
      skipMatched?: boolean;
      skipIfAsin?: boolean;
      writeSidecar?: boolean;
      excludeTranslators?: boolean;
    } = {}
  ) =>
    typedRequest('post', '/api/books/batch/quick-match', {
      body: { bookIds, ...options },
    }),
  batchRescan: (bookIds: string[], rescanMetadata = true) =>
    typedRequest('post', '/api/books/batch/rescan', {
      body: { bookIds, rescanMetadata },
    }),
  batchImportFileMetadata: (payload: {
    bookIds?: string[];
    libraryId?: string;
    writeSidecar?: boolean;
    importCover?: boolean;
  }) => typedRequest('post', '/api/books/batch/import-file-metadata', { body: payload }),
  batchCheckFileMetadata: (payload: {
    bookIds?: string[];
    libraryId?: string;
    onlyUnchecked?: boolean;
  }) => typedRequest('post', '/api/books/batch/check-file-metadata', { body: payload }),
  batchSyncSidecars: (
    payload: {
      bookIds?: string[];
      libraryId?: string;
      scope?: 'matched_or_analyzed' | 'matched' | 'all';
      onlyMatched?: boolean;
      skipUpToDate?: boolean;
    } = {}
  ) => typedRequest('post', '/api/books/batch/sync-sidecars', { body: payload }),
  batchAnalyzeLoudness: (
    payload: { bookIds?: string[]; libraryId?: string; force?: boolean } = {}
  ) => typedRequest('post', '/api/books/batch/analyze-loudness', { body: payload }),
  batchRefreshRatings: (
    payload: {
      bookIds?: string[];
      seriesIds?: string[];
      libraryId?: string;
      onlyMissing?: boolean;
      region?: AudibleRegion;
      scopeLabel?: string;
    } = {}
  ) => typedRequest('post', '/api/books/batch/refresh-ratings', { body: payload }),
  getBatchConvertInfo: (bookIds: string[], signal?: AbortSignal) =>
    typedRequest('post', '/api/books/batch/convert-info', {
      body: { bookIds },
      ...(signal ? { signal } : {}),
    }),
  startBatchConvert: (payload: ApiRequestBody<'/api/books/batch/convert', 'post'>) =>
    typedRequest('post', '/api/books/batch/convert', { body: payload }),
  listBatchJobs: () => typedRequest('get', '/api/books/batch/jobs'),
  getBatchJob: (jobId: string) =>
    typedRequest('get', '/api/books/batch/jobs/{jobId}', { params: { jobId } }),
  getAudioIdentifyJobResult: (jobId: string) =>
    typedRequest('get', '/api/books/batch/jobs/{jobId}/audio-identify-result', {
      params: { jobId },
    }),
  cancelBatchJob: (jobId: string) =>
    typedRequest('post', '/api/books/batch/jobs/{jobId}/cancel', { params: { jobId } }),
  pauseBatchJob: (jobId: string) =>
    typedRequest('post', '/api/books/batch/jobs/{jobId}/pause', { params: { jobId } }),
  resumeBatchJob: (jobId: string) =>
    typedRequest('post', '/api/books/batch/jobs/{jobId}/resume', { params: { jobId } }),
  retryBatchJob: (jobId: string) =>
    typedRequest('post', '/api/books/batch/jobs/{jobId}/retry', { params: { jobId } }),
  dismissBatchJob: (jobId: string) =>
    typedRequest('post', '/api/books/batch/jobs/{jobId}/dismiss', { params: { jobId } }),
  dismissFinishedBatchJobs: (jobIds?: string[]) =>
    typedRequest('post', '/api/books/batch/jobs/dismiss-finished', {
      body: jobIds ? { jobIds } : {},
    }),
  downloadBatchZip: async (bookIds: string[]): Promise<void> => {
    await ensureFreshSession();
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/api/books/batch/download';
    form.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'bookIds';
    input.value = JSON.stringify(bookIds);
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
    window.setTimeout(() => {
      form.remove();
    }, 1000);
  },
};
